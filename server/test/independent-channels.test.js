import { deepEqual, equal, ok } from 'node:assert/strict'
import { once } from 'node:events'
import { test } from 'node:test'
import { io } from 'socket.io-client'
import { Attachment, Conversation, Message } from '../src/models/index.js'
import { createStorage } from '../src/services/storage.js'
import { purgeDeletedTeams } from '../src/services/team-deletion.js'
import { fixture } from '../test-support/fixture.js'

const picture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j1cQAAAAASUVORK5CYII=', 'base64')

test('Independent channels isolate membership, messaging, calls and deletion from teams', { timeout: 30_000 }, async (context) => {
  const { call, base } = await fixture(context)
  async function register(name) {
    const response = await call('/auth/register', { method: 'POST', body: {
      name, email: name.toLowerCase() + '@example.test', password: 'independent-channels-test',
    } })
    equal(response.status, 201)
    const { user, token } = await response.json()
    return { id: user.id, token, request: (path, method, body) => call(path, { token, method, body }) }
  }
  const [alex, blake, casey, outsider] = await Promise.all(['Alex', 'Blake', 'Casey', 'Drew'].map(register))
  const team = await alex.request('/teams', 'POST', { name: 'Engineering' }).then((response) => response.json())
  const otherTeam = await blake.request('/teams', 'POST', { name: 'Support' }).then((response) => response.json())
  const teamPath = '/teams/' + team._id
  equal((await alex.request(teamPath + '/channels', 'POST', { name: 'Team only', private: true })).status, 201)
  const { channels } = await alex.request(teamPath).then((response) => response.json())
  const privateChat = '/conversations/' + channels.find((channel) => channel.private).conversation
  const direct = await alex.request('/conversations', 'POST', { members: [casey.id] }).then((response) => response.json())

  const form = new FormData()
  form.set('channel', JSON.stringify({ title: 'Project Help', description: 'Cross-team collaboration', members: [blake.id, blake.id] }))
  form.set('avatar', new Blob([picture], { type: 'image/png' }), 'channel.png')
  const created = await alex.request('/channels', 'POST', form)
  equal(created.status, 201)
  const channel = await created.json()
  equal(channel.role, 'owner')
  equal(channel.memberCount, 2)
  equal(channel.avatarData, undefined)
  const path = '/channels/' + channel._id
  const chat = '/conversations/' + channel._id
  equal((await outsider.request(chat)).status, 404)
  equal((await outsider.request(channel.avatar)).status, 404)
  deepEqual(Buffer.from(await (await blake.request(channel.avatar)).arrayBuffer()), picture)
  equal((await blake.request(path, 'PATCH', { title: 'Forbidden' })).status, 403)
  equal((await blake.request(path + '/members', 'POST', { members: [outsider.id] })).status, 403)
  equal((await blake.request(path, 'DELETE')).status, 403)
  equal((await alex.request(path + '/membership', 'DELETE')).status, 403)
  equal((await alex.request(path, 'PATCH', { title: 'Project Sync' })).status, 200)
  equal((await alex.request(path + '/members', 'POST', { members: [casey.id] }).then((response) => response.json())).memberCount, 3)
  deepEqual((await blake.request('/teams').then((response) => response.json())).map(({ _id }) => _id), [otherTeam._id])
  deepEqual(await casey.request('/teams').then((response) => response.json()), [])
  equal((await blake.request(teamPath)).status, 404)
  equal((await casey.request(privateChat)).status, 404)
  equal((await casey.request(path).then((response) => response.json())).members.length, 3)

  const viewer = io(base, { auth: { token: blake.token }, reconnection: false, autoConnect: false })
  context.after(() => viewer.disconnect())
  const ready = once(viewer, 'connect')
  viewer.connect()
  await ready
  const file = new FormData()
  file.set('file', new Blob([picture], { type: 'image/png' }), 'shared.png')
  const asset = await alex.request('/files/' + channel._id, 'POST', file).then((response) => response.json())
  const delivered = once(viewer, 'message')
  const alert = once(viewer, 'new-message')
  const sent = await alex.request(chat + '/messages', 'POST', { body: 'Hello @{' + blake.id + '}', attachments: [asset._id] })
  equal(sent.status, 201)
  const message = await sent.json()
  equal((await delivered)[0].id, channel._id)
  equal((await alert)[0].kind, 'channel')
  deepEqual(Buffer.from(await (await blake.request('/files/' + asset._id + '/content')).arrayBuffer()), picture)
  equal((await outsider.request('/files/' + asset._id + '/content')).status, 404)
  equal((await blake.request('/channels').then((response) => response.json()))[0].unread, 1)
  ok((await blake.request('/activity').then((response) => response.json())).items.some((notice) => notice.kind === 'mention' && notice.target === '/chat/' + channel._id))
  equal((await blake.request(chat + '/read', 'PUT', { message: message._id })).status, 204)
  equal((await blake.request('/channels').then((response) => response.json()))[0].unread, 0)
  equal((await alex.request(chat + '/messages/' + message._id + '/receipts').then((response) => response.json()))[0]._id, blake.id)
  equal((await blake.request(chat + '/messages', 'POST', { body: 'Reply', replyTo: message._id })).status, 201)
  equal((await blake.request(chat + '/messages/' + message._id, 'PATCH', { emoji: '👍' })).status, 200)

  const callStarted = await casey.request('/meetings', 'POST', { title: 'Project Sync', video: false, conversation: channel._id })
  equal(callStarted.status, 201)
  const meeting = await callStarted.json()
  equal((await blake.request('/meetings?conversation=' + channel._id).then((response) => response.json()))[0]._id, meeting._id)
  deepEqual(await viewer.timeout(4000).emitWithAck('meeting:join', meeting._id), { peers: [] })
  const ended = once(viewer, 'meeting:ended')
  equal((await alex.request(path + '/members/' + blake.id, 'DELETE')).status, 204)
  await ended
  equal((await blake.request('/meetings/' + meeting._id)).status, 404)
  equal((await blake.request(chat)).status, 404)
  equal((await casey.request(path + '/membership', 'DELETE')).status, 204)
  equal((await casey.request(chat)).status, 404)
  equal((await alex.request(path, 'DELETE')).status, 204)
  equal((await alex.request(chat)).status, 404)
  await purgeDeletedTeams(createStorage(), Date.now() + 61_000)
  equal(await Conversation.exists({ _id: channel._id }), null)
  equal(await Message.exists({ conversation: channel._id }), null)
  equal(await Attachment.exists({ _id: asset._id }), null)
  equal((await alex.request(teamPath)).status, 200)
  equal((await alex.request('/conversations/' + direct._id)).status, 200)
})
