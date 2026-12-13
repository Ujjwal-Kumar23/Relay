import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fixture } from '../test-support/fixture.js'
import { MailLimit, PendingRegistration, User } from '../src/models/index.js'
import { hashPassword } from '../src/services/auth.js'
import { createMailer } from '../src/services/mail.js'
import { day, reserveMail } from '../src/services/mail-limit.js'
import { createRegistrationVerification } from '../src/services/registration-verification.js'

test('hosted smoke-test mode rejects registration for other inboxes', async () => {
  const verification = createRegistrationVerification({
    secret: 'test-verification-secret', testRecipient: 'controlled@example.test',
    send: () => assert.fail('must reject before sending'),
  })
  await assert.rejects(verification.start({ email: 'other@example.test' }), { status: 403 })
})

test('registration requires one valid unexpired code; legacy sign-in still works', async (context) => {
  let now = Date.now()
  const mail = new Map()
  const verification = createRegistrationVerification({
    secret: 'test-verification-secret', clock: () => now, send: (email, code) => mail.set(email, code),
  })
  const { call } = await fixture(context, { verification })
  const post = (path, body) => call('/auth/' + path, { method: 'POST', body })
  const password = 'a-valid-password'
  const register = (email, name) => post('register', { email, name, password })
  await User.create({ email: 'legacy@example.test', name: 'Legacy', nameKey: 'legacy', password: await hashPassword(password) })
  assert.equal((await post('login', { email: 'legacy@example.test', password })).status, 200)
  const email = 'new.user@gmail.com'
  const started = await register(email, 'First New User')
  assert.equal(started.status, 202)
  const challenge = await started.json()
  const { verificationId } = challenge
  assert.deepEqual(Object.keys(challenge).sort(), ['email', 'expiresAt', 'resendAt', 'verificationId'])
  assert.equal(Date.parse(challenge.expiresAt) - now, 300_000)
  assert.equal(Date.parse(challenge.resendAt) - now, 60_000)
  const firstCode = mail.get(email)
  assert.match(firstCode, /^\d{6}$/)
  const stored = await PendingRegistration.findOne({ email })
  assert.notEqual(stored.tokenHash, verificationId)
  assert.match(stored.codeHash, /^[\da-f]{64}$/)
  assert.notEqual(stored.password, password)
  assert.equal(await User.exists({ email }), null)
  assert.equal((await post('login', { email, password })).status, 401)
  assert.equal((await register('other@example.test', '  LEGACY  ')).status, 409)
  assert.equal((await register('newuser+noise@googlemail.com', 'Alias')).status, 429)
  assert.equal((await post('register/resend', { verificationId })).status, 429)
  const wrongCode = firstCode === '123456' ? '123457' : '123456'
  const verify = (code) => post('register/verify', { verificationId, code })
  const guesses = await Promise.all(Array.from({ length: 7 }, () => verify(wrongCode)))
  assert.ok(guesses.every((response) => response.status === 400))
  assert.equal((await PendingRegistration.findOne({ email })).attempts, 5)
  assert.equal((await verify(firstCode)).status, 400)
  now += 60_000
  const resends = await Promise.all([post('register/resend', { verificationId }), post('register/resend', { verificationId })])
  assert.deepEqual(resends.map((result) => result.status).sort(), [200, 429])
  assert.equal((await verify(firstCode)).status, 400)
  now += 300_000
  assert.equal((await verify(mail.get(email))).status, 400)
  assert.equal((await post('register/resend', { verificationId })).status, 200)
  const newCode = mail.get(email)
  const replays = await Promise.all([verify(newCode), verify(newCode)])
  assert.deepEqual(replays.map((result) => result.status).sort(), [201, 400])
  assert.ok((await User.findOne({ email })).emailVerifiedAt)
  assert.equal((await post('login', { email, password })).status, 200)

  const typo = await (await register('typo@example.test', 'Correction')).json()
  assert.ok(typo.verificationId)
  assert.equal((await post('register/cancel', { verificationId: typo.verificationId })).status, 204)
  assert.equal((await post('register/verify', {
    verificationId: typo.verificationId, code: mail.get('typo@example.test'),
  })).status, 400)
})

test('rolling budget is atomic and reserves password reset capacity', async (context) => {
  await fixture(context)
  const now = Date.now()
  const requests = await Promise.allSettled(Array.from({ length: 8 }, () => reserveMail('concurrent-test', 3, day, now)))
  assert.equal(requests.filter((result) => result.status === 'fulfilled').length, 3)
  await assert.rejects(reserveMail('concurrent-test', 3, day, now + day - 1), { status: 429 })
  await reserveMail('concurrent-test', 3, day, now + day)
  const calls = []
  const mail = createMailer({
    brevoKey: 'fake-key', brevoFrom: 'relay@example.test', clientOrigin: 'https://relay.example.test',
    fetcher: async (url, options) => {
      calls.push({ url, options })
      return new Response(null, { status: 201 })
    },
  })
  await mail.verification('person@example.test', '012345')
  assert.equal(calls[0].url, 'https://api.brevo.com/v3/smtp/email')
  assert.equal(calls[0].options.headers['api-key'], 'fake-key')
  const otpRequest = JSON.parse(calls[0].options.body)
  assert.deepEqual(otpRequest.to, [{ email: 'person@example.test' }])
  assert.match(otpRequest.textContent, /012345/)
  assert.doesNotMatch(otpRequest.subject, /012345/)
  await MailLimit.updateOne({ _id: 'brevo-general' }, { events: Array(250).fill(new Date()) })
  await assert.rejects(mail.verification('person@example.test', '012345'), { status: 429 })
  await assert.rejects(mail.notification('person@example.test', 'New message', '/chat'), { status: 429 })
  await mail.reset('person@example.test', 'reset-secret')
  assert.equal(calls.length, 2)
  assert.match(JSON.parse(calls[1].options.body).textContent, /reset-secret/)
  assert.equal((await MailLimit.findById('brevo-reset')).events.length, 1)
})

test('Brevo caps concurrent mixed traffic at 250 general and 50 reset reservations', async (context) => {
  await fixture(context)
  let calls = 0
  const mail = createMailer({
    brevoKey: 'mock', brevoFrom: 'relay@example.test', clientOrigin: 'https://relay.example.test',
    fetcher: async () => { calls++; return new Response(null, { status: 201 }) },
  })
  const to = 'person@example.test'
  const batch = async (count, send, expected) => {
    const results = await Promise.allSettled(Array.from({ length: count }, (_, i) => send(i)))
    assert.equal(results.filter(r => r.status === 'fulfilled').length, expected)
    for (const r of results) if (r.status === 'rejected') assert.equal(r.reason.status, 429)
  }
  await batch(255, i => i % 2 ? mail.verification(to, '123456') : mail.notification(to, 'Update', '/chat'), 250)
  await batch(55, () => mail.reset(to, 'token'), 50)
  assert.equal(calls, 300)
})

test('existing mail provider retains resets and notifications when OTP is enabled', async (context) => {
  await fixture(context)
  const destinations = []
  const mail = createMailer({
    resendKey: 'mock', from: 'existing@example.test', brevoKey: 'mock', brevoFrom: 'otp@example.test',
    clientOrigin: 'https://relay.example.test', fetcher: async (url, options) => {
      const payload = JSON.parse(options.body)
      destinations.push([new URL(url).hostname, payload.from ?? payload.sender.email])
      return new Response(null, { status: 201 })
    },
  })
  await mail.reset('person@example.test', 'token')
  await mail.notification('person@example.test', 'Update', '/chat')
  await mail.verification('person@example.test', '123456')
  assert.deepEqual(destinations, [
    ['api.resend.com', 'existing@example.test'], ['api.resend.com', 'existing@example.test'],
    ['api.brevo.com', 'otp@example.test'],
  ])
})

test('provider rejection and timeout fail closed, retain quota and allow later recovery', async (context) => {
  let now = Date.now()
  let code
  let attempt = 0
  const mail = createMailer({
    brevoKey: 'mock', brevoFrom: 'relay@example.test', clientOrigin: 'https://relay.example.test',
    fetcher: async () => {
      attempt++
      if (attempt === 3) throw new Error('mock timeout')
      return new Response(null, { status: attempt === 2 ? 429 : 201 })
    },
  })
  const verification = createRegistrationVerification({
    secret: 'local-test', clock: () => now, send: (to, value) => {
      code = value
      return mail.verification(to, value)
    },
  })
  await fixture(context, { verification })
  const email = 'person@example.test'
  const { verificationId } = await verification.start({ email, name: 'Local', password: 'test-only' }, 'local', hashPassword)
  for (let i = 0; i < 2; i++) {
    now += 60_000
    await assert.rejects(verification.resend(verificationId, 'local'), { status: 503 })
    await assert.rejects(verification.claim(verificationId, code), { status: 400 })
    await assert.rejects(verification.resend(verificationId, 'local'), { status: 429 })
    assert.equal(await User.exists({ email }), null)
  }
  now += 60_000
  await verification.resend(verificationId, 'local')
  now += 60_000
  await assert.rejects(verification.resend(verificationId, 'local'), { status: 429 })
  assert.equal((await MailLimit.findById('brevo-general')).events.length, 4)
  assert.equal((await verification.claim(verificationId, code)).email, email)
})
