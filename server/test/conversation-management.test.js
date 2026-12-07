import { deepEqual, equal, ok } from 'node:assert/strict'
import { test } from 'node:test'
import { Attachment, Message, User } from '../src/models/index.js'
import { fixture } from '../test-support/fixture.js'

test('chat history and receipt access are scoped to the current user', async (context) => {
  const { call } = await fixture(context)
  const account = async (name) => {
    const result = await call('/auth/register', { method: 'POST', body: { name, email: name + '@example.test', password: 'test-isolated-password' } })
    equal(result.status, 201)
    return result.json()
  }
  const [owner, reader, outsider] = await Promise.all(['owner', 'reader', 'outsider'].map(account))
  const api = (actor, path, method, body) => call(path, { token: actor.token, method, body })
  const json = async (...args) => {
    const response = await api(...args)
    ok(response.ok, args[1] + ' returned ' + response.status)
    return response.json()
  }

  const direct = await json(owner, '/conversations', 'POST', { members: [reader.user.id] })
  const path = '/conversations/' + direct._id
  const file = await Attachment.create({
    name: 'history.txt', mime: 'text/plain', key: 'history.txt', size: 3, storage: 'local',
    data: Buffer.from('old'), owner: owner.user.id, conversation: direct._id,
  })
  const old = await json(owner, path + '/messages', 'POST', { body: 'Old history marker', attachments: [file.id] })
  equal((await json(reader, '/conversations/unread')).total, 1)
  equal((await api(reader, path + '/history', 'DELETE')).status, 204)
  equal((await json(reader, '/conversations/unread')).total, 0)
  equal((await json(reader, '/activity/unread')).unread, 0)
  equal((await json(reader, '/conversations')).length, 0)
  deepEqual((await json(reader, path + '/messages')).messages, [])
  deepEqual((await json(reader, '/search?q=history')).messages, [])
  deepEqual(await json(reader, path + '/search?q=history'), [])
  equal((await api(reader, '/files/' + file.id + '/content')).status, 404)
  equal((await api(reader, path + '/read', 'PUT', { message: old._id })).status, 404)
  equal((await api(reader, path + '/forward', 'POST', { source: direct._id, message: old._id })).status, 400)
  equal((await api(outsider, path + '/history', 'DELETE')).status, 404)
  equal((await json(owner, path + '/messages')).messages[0]._id, old._id)
  equal((await api(owner, '/files/' + file.id + '/content')).status, 200)
  const fresh = await json(owner, path + '/messages', 'POST', { body: 'New chat history' })
  equal((await json(reader, '/conversations'))[0].latest._id, fresh._id)
  deepEqual((await json(reader, path + '/messages')).messages.map((message) => message._id), [fresh._id])

  const group = await json(owner, '/conversations', 'POST', { title: 'Group proof', members: [reader.user.id] })
  const groupPath = '/conversations/' + group._id
  equal((await api(reader, groupPath + '/members', 'PATCH', { action: 'add', member: outsider.user.id })).status, 403)
  equal((await api(reader, groupPath + '/group', 'DELETE')).status, 403)
  equal((await api(owner, groupPath + '/members', 'PATCH', { action: 'promote', member: reader.user.id })).status, 204)
  equal((await api(reader, groupPath + '/members', 'PATCH', { action: 'add', member: outsider.user.id })).status, 204)
  equal((await json(outsider, groupPath)).members.length, 3)
  const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j1cQAAAAASUVORK5CYII=', 'base64')
  const avatar = new Blob([bytes], { type: 'image/png' })
  equal((await api(outsider, groupPath + '/avatar', 'PUT', avatar)).status, 403)
  equal((await api(reader, groupPath + '/avatar', 'PUT', avatar)).status, 204)
  deepEqual(Buffer.from(await (await api(outsider, groupPath + '/avatar')).arrayBuffer()), bytes)
  equal((await json(reader, '/conversations')).find(({ _id }) => _id === group._id).avatarData, undefined)

  const message = await json(owner, groupPath + '/messages', 'POST', { body: 'Group receipt marker' })
  const receiptPath = groupPath + '/messages/' + message._id + '/receipts'
  const reads = await Promise.all([
    api(reader, groupPath + '/read', 'PUT', { message: message._id }),
    api(reader, groupPath + '/read', 'PUT', { message: message._id }),
    api(outsider, groupPath + '/read', 'PUT', { message: message._id }),
  ])
  ok(reads.every((response) => response.status === 204))
  const receipts = await json(owner, receiptPath)
  deepEqual(receipts.map(({ _id }) => _id).sort(), [reader.user.id, outsider.user.id].sort())
  ok(receipts.every(({ readAt }) => Date.parse(readAt) >= Date.parse(message.createdAt)))
  equal((await api(reader, receiptPath)).status, 404)
  equal((await json(reader, groupPath + '/messages')).messages[0].readBy, undefined)
  equal((await json(reader, groupPath)).reads[outsider.user.id], undefined)
  equal((await api(outsider, groupPath + '/members', 'PATCH', { action: 'leave' })).status, 204)
  equal((await api(outsider, groupPath)).status, 404)
  equal((await api(reader, groupPath + '/group', 'DELETE')).status, 204)
  equal((await api(owner, groupPath + '/messages')).status, 404)
  equal((await json(owner, '/search?q=receipt')).messages.length, 0)
  ok(await Message.exists({ _id: message._id }))
  equal(await User.countDocuments(), 3)
})
