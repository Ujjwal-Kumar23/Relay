import { deepEqual, equal, ok } from 'node:assert/strict'
import { test } from 'node:test'
import { Message, Notification } from '../src/models/index.js'
import { notifyMessage } from '../src/services/activity.js'
import { fixture } from '../test-support/fixture.js'

test('Message priorities and @all use authorized audiences and one alert per recipient', { timeout: 35_000 }, async (context) => {
  const { call, events } = await fixture(context)
  const deliveries = []
  const publish = events.publish.bind(events)
  events.publish = (users, event, payload) => {
    if (event === 'new-message' && users.length) deliveries.push({ users: users.map(String), ...payload })
    return publish(users, event, payload)
  }
  async function register(name) {
    const response = await call('/auth/register', { method: 'POST', body: {
      name, email: name.toLowerCase() + '@example.test', password: 'relay-priority-test-password',
    } })
    equal(response.status, 201)
    const { user, token } = await response.json()
    const request = (path, method, body) => call(path, { token, method, body })
    return {
      id: user.id, request,
      send: (conversation, fields) => request('/conversations/' + conversation + '/messages', 'POST', fields),
    }
  }
  const [owner, member, muted, outsider] = await Promise.all(['Alex', 'Blake', 'Casey', 'Drew'].map(register))
  async function create(path, fields) {
    const response = await owner.request(path, 'POST', fields)
    equal(response.status, 201)
    return response.json()
  }
  const direct = await create('/conversations', { members: [member.id] })
  const group = await create('/conversations', { title: 'Group', members: [member.id, muted.id] })
  const independent = await create('/channels', { title: 'Independent', members: [member.id, muted.id] })
  const team = await create('/teams', { name: 'Team', members: [member.id, muted.id] })
  const teamPath = '/teams/' + team._id
  const { channels: [general] } = await owner.request(teamPath).then((response) => response.json())
  await create(teamPath + '/channels', { name: 'Private', private: true, members: [member.id] })
  const { channels } = await owner.request(teamPath).then((response) => response.json())
  const privateRoom = channels.find((channel) => channel.private).conversation

  for (const priority of ['normal', 'fyi', 'urgent', 'important', 'alert', 'warning']) {
    const sent = await owner.send(direct._id, { body: priority, priority })
    equal(sent.status, 201)
    equal((await sent.json()).priority, priority)
    equal(deliveries.at(-1).priority, priority)
    const latest = await Notification.findOne({ user: member.id, target: '/chat/' + direct._id }).sort('-_id')
    if (['normal', 'fyi'].includes(priority)) equal(latest.text, 'Alex sent a message')
    else ok(latest.text.toLowerCase().startsWith(priority))
  }
  equal((await owner.send(direct._id, { body: 'Forbidden', priority: 'announcement' })).status, 403)
  equal((await owner.send(direct._id, { body: 'Forbidden', priority: 'action-needed' })).status, 403)
  const late = await Message.create({ author: owner.id, conversation: direct._id, body: 'Notification arrives after read' })
  equal((await member.request('/conversations/' + direct._id + '/read', 'PUT', { message: late.id })).status, 204)
  await notifyMessage(events, [member.id], 'message', late.body, late)
  const lateNotice = await Notification.findOne({ dedupe: 'chat:' + late.id + ':' + member.id })
  equal(lateNotice.readInConversation, true)
  ok(lateNotice.readAt)
  equal((await member.send(direct._id, { body: 'Forbidden', announcement: true })).status, 403)
  equal((await owner.request('/conversations/' + direct._id).then((response) => response.json())).canAnnounce, false)
  equal((await owner.send(direct._id, { body: 'Invalid', priority: 'critical' })).status, 400)
  equal((await owner.send(direct._id, { body: '@{all}' })).status, 403)
  equal((await owner.send(direct._id, { body: 'Example `@{all}`' }).then((response) => response.json())).mentionsAll, false)
  equal((await member.send(general.conversation, { body: 'Forbidden', priority: 'announcement' })).status, 403)
  const legacy = await owner.send(general.conversation, { body: 'Legacy announcement', announcement: true }).then((response) => response.json())
  equal(legacy.announcement, true)
  equal(legacy.priority, 'announcement')
  const teamInfo = await member.request('/conversations/' + general.conversation).then((response) => response.json())
  equal(teamInfo.canMentionAll, false)
  equal(teamInfo.canAnnounce, false)
  equal((await muted.request('/conversations/' + group._id + '/preferences', 'PATCH', { muted: true })).status, 204)

  for (const room of [group._id, independent._id, general.conversation, privateRoom]) {
    const info = await owner.request('/conversations/' + room).then((response) => response.json())
    equal(info.canMentionAll, true)
    equal(info.canAnnounce, true)
    equal((await member.request('/conversations/' + room).then((response) => response.json())).canAnnounce, false)
    equal((await member.send(room, { body: 'Forbidden', priority: 'announcement' })).status, 403)
    equal((await member.send(room, { body: 'Forbidden', priority: 'action-needed' })).status, 403)
    equal((await outsider.send(room, { body: 'Forbidden', priority: 'action-needed' })).status, 404)
    equal((await member.send(room, { body: 'Forbidden', announcement: true })).status, 403)
    const fyi = await member.send(room, { body: 'FYI for everyone', priority: 'fyi' })
    equal(fyi.status, 201)
    equal((await fyi.json()).priority, 'fyi')
    const announcement = await owner.send(room, { body: 'Owner announcement', priority: 'announcement' })
    equal(announcement.status, 201)
    const announcementId = (await announcement.json())._id
    const action = await owner.send(room, { body: 'Owner action request', priority: 'action-needed' })
    equal(action.status, 201)
    const actionId = (await action.json())._id
    const { messages } = await member.request('/conversations/' + room + '/messages').then((response) => response.json())
    equal(messages.find((message) => message._id === announcementId).priority, 'announcement')
    equal(messages.find((message) => message._id === actionId).priority, 'action-needed')
    equal((await member.send(room, { body: '@{all}' })).status, 403)
    equal((await outsider.send(room, { body: '@{all}' })).status, 404)
    const before = await Notification.countDocuments({ user: member.id, target: '/chat/' + room })
    const sent = await owner.send(room, { body: '@{all} @{' + member.id + '} @{all}', priority: 'urgent' })
    equal(sent.status, 201)
    const message = await sent.json()
    equal(message.mentionsAll, true)
    deepEqual(message.mentionedUsers, [member.id])
    const alerts = deliveries.filter((entry) => entry.message === message._id)
    equal(alerts.length, 1)
    equal(alerts[0].mentionAll, true)
    ok(alerts[0].users.includes(member.id))
    ok(!alerts[0].users.includes(owner.id) && !alerts[0].users.includes(outsider.id))
    equal(alerts[0].users.includes(muted.id), room !== group._id && room !== privateRoom)
    equal(await Notification.countDocuments({ user: member.id, target: '/chat/' + room }), before + 1)
    equal((await owner.send(room, { body: '@{all} again' })).status, 429)
    const edit = await owner.request('/conversations/' + room + '/messages/' + message._id, 'PATCH', { body: '@{all} edited' })
    equal(edit.status, 200)
    equal(await Notification.countDocuments({ user: member.id, target: '/chat/' + room }), before + 1)
    const later = await owner.send(room, { body: 'Still unread' }).then((response) => response.json())
    const unrelated = await Notification.create({ user: member.id, kind: 'meeting', text: 'Meeting reminder', target: '/chat/' + room })
    equal((await member.request('/conversations/' + room + '/read', 'PUT', { message: message._id })).status, 204)
    const notice = await Notification.findOne({ dedupe: 'chat:' + message._id + ':' + member.id })
    equal(notice.kind, 'mention')
    equal(notice.readInConversation, true)
    ok(notice.readAt)
    const activity = await member.request('/activity').then((response) => response.json())
    ok(!activity.items.some((item) => item._id === notice.id))
    ok(activity.items.some((item) => item.dedupe === 'chat:' + later._id + ':' + member.id && !item.readAt))
    ok(activity.items.some((item) => item._id === unrelated.id && !item.readAt))
    equal(await Notification.countDocuments({ dedupe: 'chat:' + message._id + ':' + muted.id, readAt: { $ne: null } }), 0)
    equal((await member.request('/conversations/' + room + '/messages').then((response) => response.json())).messages.some((item) => item._id === message._id), true)
  }
  equal((await owner.request(teamPath + '/members/' + member.id, 'PUT', { role: 'admin' })).status, 204)
  equal((await member.send(general.conversation, { body: 'Admin is not the owner', priority: 'announcement' })).status, 403)
  equal((await member.send(general.conversation, { body: 'Admin is not the owner', priority: 'action-needed' })).status, 403)
  equal((await owner.request('/conversations/' + group._id + '/members', 'PATCH', { action: 'promote', member: member.id })).status, 204)
  equal((await member.send(group._id, { body: 'Admin is not the owner', priority: 'announcement' })).status, 403)
  equal((await member.send(group._id, { body: 'Admin is not the owner', priority: 'action-needed' })).status, 403)
  const normal = await owner.send(group._id, { body: 'Normal message' }).then((response) => response.json())
  equal(normal.priority, 'normal')
  equal((await owner.request('/conversations/' + group._id + '/messages/' + normal._id, 'PATCH', { body: '@{all} edit' })).status, 403)
  const beforeEdit = await Notification.countDocuments({ user: member.id, target: '/chat/' + group._id })
  equal((await owner.request('/conversations/' + group._id + '/messages/' + normal._id, 'PATCH', { body: 'Edit for @{' + member.id + '}' })).status, 200)
  equal(await Notification.countDocuments({ user: member.id, target: '/chat/' + group._id }), beforeEdit)
  const forwarded = await owner.request('/conversations/' + direct._id + '/forward', 'POST', { source: general.conversation, message: legacy._id })
  equal((await forwarded.json()).priority, 'normal')
})
