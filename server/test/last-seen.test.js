import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test } from 'node:test'
import { io } from 'socket.io-client'
import { formatLastSeen } from '../../client/src/utils/lastSeen.js'
import { Session, User } from '../src/models/index.js'
import { fixture } from '../test-support/fixture.js'

test('last seen formats dates in the viewer calendar and handles missing data', () => {
  const now = new Date(2026, 11, 12, 23, 30)
  assert.equal(formatLastSeen(new Date(2026, 11, 12, 22, 47).toISOString(), now), 'Last seen today at 10:47 PM')
  assert.equal(formatLastSeen(new Date(2026, 11, 11, 20, 30).toISOString(), now), 'Last seen yesterday at 8:30 PM')
  assert.equal(formatLastSeen(new Date(2026, 11, 10, 18, 15).toISOString(), now), 'Last seen 10 Dec at 6:15 PM')
  assert.equal(formatLastSeen(new Date(2026, 11, 31, 23, 59), new Date(2027, 0, 1, 0, 1)), 'Last seen yesterday at 11:59 PM')
  assert.equal(formatLastSeen(undefined, now), '')
  assert.equal(formatLastSeen('invalid', now), '')
})

test('last seen records the final socket departure and only appears in direct conversation details', { timeout: 45_000 }, async (context) => {
  const { base, call, events, io: server } = await fixture(context)
  const password = 'last-seen-test-password'
  async function register(name) {
    const email = name.toLowerCase() + '@example.test'
    const response = await call('/auth/register', { method: 'POST', body: { name, email, password } })
    assert.equal(response.status, 201)
    return { ...await response.json(), email }
  }
  const [host, partner, third] = await Promise.all(['Alex', 'Blake', 'Casey'].map(register))
  const direct = await (await call('/conversations', {
    token: host.token, method: 'POST', body: { members: [partner.user.id] },
  })).json()
  const group = await (await call('/conversations', {
    token: host.token, method: 'POST', body: { title: 'Group', members: [partner.user.id, third.user.id] },
  })).json()
  const details = (conversation, token = host.token) => call('/conversations/' + conversation._id, { token })
  const partnerCard = async () => (await (await details(direct)).json()).members.find((member) => member._id === partner.user.id)
  assert.equal((await partnerCard()).lastSeenAt, undefined)

  async function connect(token) {
    const socket = io(base, { auth: { token }, autoConnect: false, reconnection: false })
    context.after(() => socket.close())
    const ready = once(socket, 'connect')
    socket.connect()
    await ready
    return socket
  }
  const watcher = await connect(host.token)
  async function nextOffline() {
    for (;;) {
      const [event] = await once(watcher, 'presence')
      if (event.user === partner.user.id && !event.online) return event
    }
  }
  const secondSession = await (await call('/auth/login', { method: 'POST', body: { email: partner.email, password } })).json()
  const first = await connect(partner.token)
  const second = await connect(secondSession.token)
  const firstClosed = once(server.sockets.sockets.get(first.id), 'disconnect')
  first.close()
  await firstClosed
  assert.equal(events.online(partner.user.id), true)
  assert.equal((await partnerCard()).lastSeenAt, undefined)
  const before = Date.now()
  const logoutOffline = nextOffline()
  assert.equal((await call('/auth/logout', { token: secondSession.token, method: 'POST' })).status, 204)
  const event = await logoutOffline
  assert.equal(second.connected, false)
  assert.deepEqual(event, { user: partner.user.id, online: false })
  const recorded = (await partnerCard()).lastSeenAt
  assert.ok(Date.parse(recorded) >= before && Date.parse(recorded) <= Date.now())
  assert.equal((await User.findById(partner.user.id).select('+lastSeenAt')).lastSeenAt.toISOString(), recorded)
  assert.equal((await details(direct, third.token)).status, 404)
  assert.equal((await (await details(group)).json()).members.find((member) => member._id === partner.user.id).lastSeenAt, undefined)

  const session = await Session.findOne({ user: partner.user.id })
  await Session.updateOne({ _id: session.id }, { expiresAt: new Date(Date.now() + 3000) })
  const reconnected = await connect(partner.token)
  assert.equal(events.online(partner.user.id), true)
  assert.equal((await partnerCard()).lastSeenAt, recorded)
  const expiredOffline = nextOffline()
  const [reason] = await once(reconnected, 'disconnect')
  assert.equal(reason, 'io server disconnect')
  await expiredOffline
  assert.ok(Date.parse((await partnerCard()).lastSeenAt) > Date.parse(recorded))
})
