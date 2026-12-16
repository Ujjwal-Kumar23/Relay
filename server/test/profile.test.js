import { test } from 'node:test'
import { equal, deepEqual } from 'node:assert/strict'
import { once } from 'node:events'
import { io } from 'socket.io-client'
import { fixture } from '../test-support/fixture.js'
import { User } from '../src/models/index.js'

test('profile durations, privacy, ownership and multi-session expiry', { timeout: 30000 }, async t => {
  const { base, call, events } = await fixture(t)
  const credentials = { name: 'Maya Chen', email: 'maya@example.test', password: 'AuroraLocal-8246' }
  const register = async body => (await call('/auth/register', { method: 'POST', body })).json()
  const { token, user } = await register(credentials)
  const peer = await register({ ...credentials, name: 'Alex Morgan', email: 'alex@example.test' })
  const patch = body => call('/auth/me', { token, method: 'PATCH', body })
  for (const body of [{ id: peer.user.id, status: 'Busy' }, { statusDuration: 'week' },
    { workLocation: 'Home' }, { workLocation: 'Office', workLocationDuration: 'hour' },
    { statusMessage: 'x'.repeat(121) }, { status: 'Unknown' }, { statusMessageDuration: 'forever' }]) {
    equal((await patch(body)).status, 400)
  }
  equal((await call('/auth/me', { method: 'PATCH', body: { status: 'Busy' } })).status, 401)
  const connect = async token => {
    const socket = io(base, { auth: { token }, forceNew: true })
    t.after(() => socket.disconnect())
    const [snapshot] = await once(socket, 'presence:snapshot')
    return { socket, snapshot }
  }
  const owner = await connect(token)
  const changed = once(owner.socket, 'profile:changed')
  const result = await (await patch({ workLocation: 'Remote', workLocationDuration: 'week',
    status: 'Appear offline', statusDuration: 'hour', statusMessage: 'Design review', statusMessageDuration: 'today' })).json()
  equal((await changed)[0], user.id)
  equal(events.online(user.id), false)
  equal((await connect(peer.token)).snapshot.includes(user.id), false)
  const login = await (await call('/auth/login', { method: 'POST', body: { email: credentials.email, password: credentials.password } })).json()
  equal(login.user.workLocation, 'Remote')
  equal(login.user.workLocationUntil, result.workLocationUntil)
  equal((await connect(login.token)).snapshot.includes(user.id), false)
  equal((await (await call('/auth/me', { token: peer.token })).json()).status, 'Available')
  const past = new Date(1)
  await User.updateOne({ _id: user.id }, { statusUntil: past, statusMessageUntil: past })
  await events.expire()
  equal(events.online(user.id), true)
  const read = async () => (await call('/auth/me', { token: login.token })).json()
  const saved = await read()
  deepEqual([saved.status, saved.statusMessage, saved.workLocation], ['Available', '', 'Remote'])
  await User.updateOne({ _id: user.id }, { workLocationUntil: past })
  await events.expire()
  equal((await read()).workLocation, '')
})
