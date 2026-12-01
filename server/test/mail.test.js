import { test } from 'node:test'
import { deepEqual, equal, rejects } from 'node:assert/strict'
import { createMailer } from '../src/services/mail.js'

test('HTTPS mail transport sends reset and notification messages without exposing reset tokens in request URLs', async () => {
  const sent = []
  const mail = createMailer({
    resendKey: 'test-key', from: 'Relay <relay@example.test>', clientOrigin: 'https://relay.example.test',
    production: true, fetcher: async (url, options) => {
      sent.push({ url, authorization: options.headers.Authorization, body: JSON.parse(options.body) })
      return new Response(null, { status: 200 })
    },
  })
  await mail.reset('person@example.test', 'one-time-token')
  await mail.notification('person@example.test', 'A meeting starts soon', '/meetings/example')
  equal(sent[0].url, 'https://api.resend.com/emails')
  equal(sent[0].authorization, 'Bearer test-key')
  deepEqual(sent[0].body.to, ['person@example.test'])
  equal(sent[0].body.from, 'Relay <relay@example.test>')
  equal(sent[0].body.text.split('\n').at(-1), 'https://relay.example.test/reset#token=one-time-token')
  equal(sent[1].body.text, 'A meeting starts soon\n\nhttps://relay.example.test/meetings/example')
})

test('HTTPS transport reports only the provider status on failure', async () => {
  const mail = createMailer({
    resendKey: 'test-key', from: 'relay@example.test', clientOrigin: 'https://relay.example.test',
    fetcher: async () => new Response('provider response may contain private information', { status: 429 }),
  })
  await rejects(mail.reset('person@example.test', 'token'), { code: 'MAIL_HTTP_429' })
})
