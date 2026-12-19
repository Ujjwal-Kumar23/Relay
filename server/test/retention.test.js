import { test } from 'node:test'
import { deepEqual, equal, ok } from 'node:assert/strict'
import { once } from 'node:events'
import { io as connect } from 'socket.io-client'
import { Attachment, ActivityLog, Conversation, Meeting, Message, Notification, Team, User } from '../src/models/index.js'
import { cleanupRetention, configureRetentionIndexes, retentionReport, startRetention } from '../src/services/retention.js'
import { fixture } from '../test-support/fixture.js'

test('retention hides expired content, reports impact and removes only eligible data', { timeout: 35_000 }, async (context) => {
  const { base, call, events } = await fixture(context)
  const disabled = { enabled: false, hours: 1 }
  const active = { enabled: true, hours: 1 }
  context.after(() => {
    delete process.env.DATA_RETENTION_ENABLED
    delete process.env.DATA_RETENTION_HOURS
  })
  process.env.DATA_RETENTION_HOURS = '1'
  const register = async (name) => (await call('/auth/register', { method: 'POST',
    body: { name, email: name + '@example.test', password: 'test-isolated-password' } })).json()
  const [a, b, outside] = await Promise.all(['first', 'second', 'outside'].map(register))
  const portrait = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j1cQAAAAASUVORK5CYII=', 'base64')
  const profile = await (await call('/auth/me/avatar', {
    method: 'PUT', token: a.token, body: new Blob([portrait], { type: 'image/png' }),
  })).json()
  const conversation = await Conversation.create({ kind: 'direct', creator: a.user.id, members: [a.user.id, b.user.id] })
  const old = new Date(Date.now() - 7_200_000)
  const fresh = new Date()
  await Conversation.collection.updateOne({ _id: conversation._id }, { $set: { reads: { [a.user.id]: old, [b.user.id]: fresh } } })
  const team = await Team.create({ name: 'Permanent', owner: a.user.id, members: [{ user: a.user.id, role: 'owner' }] })
  const audit = await ActivityLog.create({ actor: a.user.id, action: 'report', target: 'permanent', createdAt: old })
  const file = (key, fields = {}) => Attachment.create({
    owner: a.user.id, conversation: conversation.id, name: key, mime: 'text/plain', size: 3,
    key, storage: 'local', data: Buffer.from('abc'), createdAt: old, ...fields,
  })
  const [local, retained, cloud] = await Promise.all([
    file('expired.txt'), file('referenced.txt'), file('cloud.txt', { storage: 'cloudinary', data: undefined }),
  ])
  const expired = await Message.create({
    author: a.user.id, conversation: conversation.id, createdAt: old,
    body: 'expired content', attachments: [local.id, cloud.id], pinned: true, forwarded: true,
    reactions: { 0: [b.user.id] }, editedAt: fresh,
  })
  await Message.create({ author: a.user.id, conversation: conversation.id, body: 'valid reply', replyTo: expired.id, attachments: [retained.id] })
  const meeting = (title, instant, endsAt = old) => Meeting.create({
    title, instant, owner: a.user.id, participants: [a.user.id], createdAt: old, startsAt: old, endsAt,
  })
  const [completed, upcoming, scheduled, legacy] = await Promise.all([
    meeting('Completed call', true), meeting('Future meeting', true, new Date(Date.now() + 86_400_000)),
    meeting('Scheduled meeting', false), meeting('Legacy ambiguous call'),
  ])
  await Notification.create([
    { user: a.user.id, kind: 'message', text: 'expired notice', createdAt: old },
    { user: a.user.id, kind: 'team', text: 'permanent notice', createdAt: old },
  ])

  await configureRetentionIndexes(disabled)
  ok(!(await Message.collection.indexes()).some(({ name }) => name.startsWith('retention_')))
  const report = await retentionReport(active)
  equal(report.messages.count, 1)
  equal(report.attachments.count, 2)
  equal(report.attachments.localPayloadBytes, 3)
  equal(report.notifications.count, 1)
  equal(report.calls.count, 1)
  equal(report.receiptConversations, 1)
  ok(report.ttlIndexes.every(({ present }) => !present))
  equal(await Attachment.countDocuments(), 3)

  const path = '/conversations/' + conversation.id
  const get = (path, token = a.token) => call(path, { token })
  equal((await (await get(path + '/messages')).json()).messages.length, 2)
  process.env.DATA_RETENTION_ENABLED = 'true'
  const visible = await (await get(path + '/messages')).json()
  deepEqual(visible.messages.map(({ body }) => body), ['valid reply'])
  equal(visible.messages[0].attachments.length, 0)
  equal((await get('/files/' + local.id + '/content')).status, 404)
  equal((await get('/files/' + retained.id + '/content', outside.token)).status, 404)
  equal((await (await get('/activity/unread')).json()).unread, 1)
  equal((await (await get('/conversations/unread', b.token)).json()).total, 1)
  equal((await call(path + '/read', { token: b.token, method: 'PUT', body: { message: visible.messages[0]._id } })).status, 204)
  equal((await (await get('/conversations/unread', b.token)).json()).total, 0)
  equal((await (await get('/search?q=expired')).json()).messages.length, 0)
  equal((await get('/meetings/' + completed.id)).status, 404)

  const removed = []
  const storage = { remove: async ({ key }) => removed.push(key) }
  const socket = connect(base, { auth: { token: a.token } })
  context.after(() => socket.close())
  await once(socket, 'connect')
  const reconcile = once(socket, 'retention')
  const stop = startRetention(active, storage, events)
  context.after(stop)
  await reconcile
  // Let startup cleanup finish before checking the remaining metadata.
  for (let attempt = 0; attempt < 40 && (await Conversation.findById(conversation.id)).reads.has(a.user.id); attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  equal(await Attachment.countDocuments({ _id: { $in: [local.id, cloud.id] } }), 0)
  ok(await Attachment.exists({ _id: retained.id }))
  deepEqual(removed, ['cloud.txt'])
  const result = await cleanupRetention(active, storage)
  deepEqual(result, { attachments: 0, calls: 0, receiptConversations: 0 })
  equal((await Conversation.findById(conversation.id)).reads.has(a.user.id), false)
  ok((await Conversation.findById(conversation.id)).reads.has(b.user.id))
  equal(await Meeting.countDocuments({ _id: { $in: [upcoming.id, scheduled.id, legacy.id] } }), 3)
  equal(await Meeting.countDocuments({ _id: completed.id }), 0)
  equal(await User.countDocuments(), 3)
  const account = await (await call('/auth/me', { token: a.token })).json()
  equal(account.name, a.user.name)
  equal(account.avatar, profile.avatar)
  deepEqual(Buffer.from(await (await call(account.avatar, { token: a.token })).arrayBuffer()), portrait)
  ok(await Team.exists({ _id: team.id }))
  ok(await ActivityLog.exists({ _id: audit.id }))
  equal((await Message.collection.indexes()).find(({ name }) => name === 'retention_message_created').expireAfterSeconds, 3600)
  const after = await retentionReport(active)
  equal(after.attachments.count, 0)
  equal(after.calls.count, 0)
  deepEqual(after.ttlIndexes.map(({ key, expireAfterSeconds }) => ({ key, expireAfterSeconds })),
    [{ key: { createdAt: 1 }, expireAfterSeconds: 3600 }, { key: { createdAt: 1 }, expireAfterSeconds: 3600 }])
  deepEqual(after.ttlIndexes[1].filter, { kind: { $in: ['message', 'mention'] } })
  await configureRetentionIndexes({ ...active, hours: 2 })
  equal((await Message.collection.indexes()).find(({ name }) => name === 'retention_message_created').expireAfterSeconds, 7200)
})
