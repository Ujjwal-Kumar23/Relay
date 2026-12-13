import { once } from 'node:events'
import { equal, deepEqual, ok } from 'node:assert/strict'
import { test } from 'node:test'
import { io } from 'socket.io-client'
import { fixture } from '../test-support/fixture.js'
import { Attachment, Channel, Invitation, Message, Team, User } from '../src/models/index.js'
import { notify } from '../src/services/activity.js'
import { deliverReminders } from '../src/services/reminders.js'
import { purgeDeletedTeams } from '../src/services/team-deletion.js'
import { createStorage } from '../src/services/storage.js'
import { backfillGeneralChannels } from '../src/services/channels.js'

const password = 'only-a-test-password'
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64')

test('workspace permissions, private realtime, meetings, reminders, files and moderation', { timeout: 60_000 }, async (context) => {
  const { base, call, events } = await fixture(context)
  const people = {}
  for (const name of ['Alex', 'Blake', 'Casey']) {
    const response = await call('/auth/register', { method: 'POST', body: { name, email: name.toLowerCase() + '@example.test', password } })
    equal(response.status, 201)
    people[name] = await response.json()
  }
  const { Alex, Blake, Casey } = people
  await User.updateOne({ _id: Alex.user.id }, { role: 'admin' })
  const a = (path, method, body) => call(path, { token: Alex.token, method, body })
  const b = (path, method, body) => call(path, { token: Blake.token, method, body })
  const c = (path, method, body) => call(path, { token: Casey.token, method, body })

  const reject = io(base, { auth: { token: 'invalid' }, reconnection: false, autoConnect: false })
  const refused = once(reject, 'connect_error')
  reject.connect()
  await refused
  reject.disconnect()
  const users = await Promise.all([Alex, Blake, Casey].map(async (person) => {
    const socket = io(base, { auth: { token: person.token }, reconnection: false, autoConnect: false })
    context.after(() => socket.disconnect())
    const connected = once(socket, 'connect')
    socket.connect()
    await connected
    return socket
  }))
  const [host, participant, outsider] = users

  await context.test('Phase 2 profile images accept valid image bytes', async () => {
    equal((await a('/auth/me/avatar', 'PUT', new Blob(['plain text'], { type: 'image/png' }))).status, 415)
    const response = await a('/auth/me/avatar', 'PUT', new Blob([png], { type: 'image/png' }))
    equal(response.status, 200)
    const profile = await response.json()
    const image = await b(profile.avatar)
    equal(image.headers.get('content-type'), 'image/png')
    deepEqual(Buffer.from(await image.arrayBuffer()), png)
  })

  let conversation, message
  await context.test('Phase 4 scoped messaging, reactions, unread, typing, receipts and search', async () => {
    const listed = await b('/people?q=Alex')
    equal((await listed.json())[0].online, true)
    const create = await a('/conversations', 'POST', { members: [Blake.user.id] })
    equal(create.status, 201)
    conversation = (await create.json())._id
    equal((await (await b('/conversations', 'POST', { members: [Alex.user.id] })).json())._id, conversation)
    equal((await a('/conversations', 'POST', { members: [Blake.user.id, Casey.user.id], title: 'Group' })).status, 201)
    const path = '/conversations/' + conversation
    equal((await c(path + '/messages')).status, 404)
    const typing = once(participant, 'typing')
    host.emit('typing', conversation)
    equal((await typing)[0].user, Alex.user.id)
    equal((await a(path + '/messages', 'POST', { body: '@{' + Casey.user.id + '}' })).status, 400)
    const delivery = once(participant, 'new-message')
    const received = once(participant, 'message')
    const posted = await a(path + '/messages', 'POST', { body: 'private conversation @{' + Blake.user.id + '}' })
    equal(posted.status, 201)
    message = (await posted.json())._id
    equal((await received)[0].id, conversation)
    equal((await delivery)[0].message, message)
    deepEqual(await b('/conversations/unread').then((response) => response.json()), { total: 1, chat: 1, teams: 0 })
    deepEqual(await a('/conversations/unread').then((response) => response.json()), { total: 0, chat: 0, teams: 0 })
    const activity = await (await b('/activity')).json()
    equal(activity.items[0].kind, 'mention')
    equal((await c('/search?q=private').then((response) => response.json())).messages.length, 0)
    equal((await b('/conversations').then((response) => response.json())).find((item) => item._id === conversation).unread, 1)
    equal((await b(path + '/read', 'PUT', { message })).status, 204)
    const read = (await b('/conversations').then((response) => response.json())).find((item) => item._id === conversation)
    equal(read.unread, 0)
    equal((await b('/conversations/unread').then((response) => response.json())).total, 0)
    ok(read.reads[Blake.user.id])
    equal((await b(path + '/messages/' + message, 'PATCH', { body: 'unauthorized change' })).status, 403)
    const reacted = await b(path + '/messages/' + message, 'PATCH', { emoji: '🎉' })
    equal(reacted.status, 200)
    deepEqual((await reacted.json()).reactions['3'], [Blake.user.id])
    equal((await b(path + '/messages', 'POST', { body: 'reply', replyTo: message })).status, 201)
    equal((await a(path + '/messages/' + message, 'PATCH', { body: 'private edited message' })).status, 200)
    equal((await a(path + '/messages/' + message, 'PATCH', { pinned: true })).status, 200)
    equal((await b('/search?q=private').then((response) => response.json())).messages.length, 1)
  })

  await context.test('Chat pinning and archiving are personal and search is scoped', async () => {
    const path = '/conversations/' + conversation
    const list = async (account, view) => account('/conversations?view=' + view).then((response) => response.json())
    equal((await c(path + '/preferences', 'PATCH', { pinned: true })).status, 404)
    equal((await a(path + '/preferences', 'PATCH', { pinned: true })).status, 204)
    equal((await list(a, 'pinned'))[0]._id, conversation)
    equal((await list(b, 'pinned')).length, 0)
    equal((await a(path + '/preferences', 'PATCH', { archived: true })).status, 204)
    equal((await list(a, 'active')).some((item) => item._id === conversation), false)
    equal((await list(a, 'archived'))[0].pinned, true)
    equal((await list(b, 'active')).some((item) => item._id === conversation), true)
    equal((await a(path + '/search?q=edited').then((response) => response.json()))[0]._id, message)
    equal((await c(path + '/search?q=edited')).status, 404)
    equal((await a(path + '/preferences', 'PATCH', { archived: false, pinned: false })).status, 204)
    equal((await list(a, 'archived')).length, 0)
  })

  await context.test('Forwarding requires source and target access and never copies attachment references', async () => {
    const group = (await a('/conversations', 'POST', { title: 'Forward target', members: [Casey.user.id] }).then((response) => response.json()))._id
    const body = { source: conversation, message }
    equal((await c('/conversations/' + group + '/forward', 'POST', body)).status, 404)
    equal((await b('/conversations/' + group + '/forward', 'POST', body)).status, 404)
    const forwarded = await a('/conversations/' + group + '/forward', 'POST', body)
    equal(forwarded.status, 201)
    const copy = await forwarded.json()
    equal(copy.forwarded, true)
    equal(copy.body, 'private edited message')
    deepEqual(copy.attachments, [])
  })

  let team, channel
  await context.test('Phase 5 team roles, invitations, channel visibility and announcements', async () => {
    const created = await a('/teams', 'POST', { name: 'Design' })
    equal(created.status, 201)
    team = (await created.json())._id
    const path = '/teams/' + team
    equal((await a(path + '/invitations', 'POST', { user: Blake.user.id })).status, 201)
    const [invite] = await b('/invitations').then((response) => response.json())
    equal((await c('/invitations/' + invite._id, 'PUT', { status: 'accepted' })).status, 404)
    equal((await b('/invitations/' + invite._id, 'PUT', { status: 'accepted' })).status, 204)
    equal((await b(path + '/channels', 'POST', { name: 'Forbidden' })).status, 403)
    equal((await a(path + '/channels', 'POST', { name: 'General' })).status, 409)
    const privateChannel = await a(path + '/channels', 'POST', { name: 'Leadership', private: true })
    equal(privateChannel.status, 201)
    channel = (await privateChannel.json())._id
    const visible = await a(path).then((response) => response.json())
    const privateConversation = visible.channels.find((item) => item._id === channel).conversation
    const general = visible.channels.find((item) => item.name === 'General').conversation
    const generalId = visible.channels.find((item) => item.name === 'General')._id
    equal(visible.channels[0]._id, generalId)
    equal((await a(path + '/channels/' + generalId, 'DELETE')).status, 409)
    equal((await b('/conversations/' + privateConversation + '/messages')).status, 404)
    equal((await b('/conversations/' + general + '/messages', 'POST', { body: 'No permission', announcement: true })).status, 403)
    equal((await a(path + '/members/' + Blake.user.id, 'PUT', { role: 'admin' })).status, 204)
    equal((await b(path + '/channels', 'POST', { name: 'Admin cannot manage channels' })).status, 403)
    equal((await b('/conversations/' + general + '/messages', 'POST', { body: 'Launch date', announcement: true })).status, 403)
    equal((await a('/conversations/' + general + '/messages', 'POST', { body: 'Launch date', announcement: true })).status, 201)
    equal((await a(path + '/members/' + Blake.user.id, 'DELETE')).status, 204)
    equal((await b('/conversations/' + general + '/messages')).status, 404)
  })

  await context.test('Team owners can create, edit and delete a team and manage its members', async () => {
    const form = new FormData()
    form.set('team', JSON.stringify({ name: 'Engineering', members: [Blake.user.id, Blake.user.id, Alex.user.id] }))
    form.set('avatar', new Blob([png], { type: 'image/png' }), 'team.png')
    const created = await a('/teams', 'POST', form)
    equal(created.status, 201)
    const record = await created.json()
    equal(record.avatarData, undefined)
    deepEqual(record.members.map(({ role }) => role), ['owner', 'member'])
    const path = '/teams/' + record._id
    equal((await c(record.avatar)).status, 404)
    deepEqual(Buffer.from(await (await b(record.avatar)).arrayBuffer()), png)
    equal((await a(path + '/membership', 'DELETE')).status, 403)
    equal((await b(path, 'DELETE')).status, 403)
    equal((await b(path, 'PATCH', { name: 'No' })).status, 403)
    equal((await b(path + '/members', 'POST', { members: [Casey.user.id] })).status, 403)
    equal((await a(path, 'PATCH', { name: 'Platform', description: 'Workspace engineering' })).status, 200)
    equal((await b(path).then((response) => response.json())).team.name, 'Platform')
    const joined = once(outsider, 'team')
    for (let attempt = 0; attempt < 2; attempt++) {
      const added = await a(path + '/members', 'POST', { members: [Casey.user.id] })
      equal(added.status, 200)
      equal((await added.json()).members.length, 3)
    }
    equal((await joined)[0].id, record._id)
    equal((await c(path + '/membership', 'DELETE')).status, 204)
    equal((await c(path)).status, 404)
    equal((await a(path + '/invitations', 'POST', { user: Casey.user.id })).status, 201)
    const { channels: [room] } = await a(path).then((response) => response.json())
    const channelPath = '/conversations/' + room.conversation
    const file = new FormData()
    file.set('file', new Blob([png], { type: 'image/png' }), 'team-file.png')
    const asset = await b('/files/' + room.conversation, 'POST', file).then((response) => response.json())
    equal((await b(channelPath + '/messages', 'POST', { body: 'Team history', attachments: [asset._id] })).status, 201)
    const removed = once(participant, 'team')
    equal((await a(path, 'DELETE')).status, 204)
    deepEqual((await removed)[0], { id: record._id, removed: true })
    equal((await b(path)).status, 404)
    equal((await b(channelPath)).status, 404)
    equal((await b('/files/' + asset._id + '/content')).status, 404)
    equal((await c('/invitations').then((response) => response.json())).some((invite) => invite.team?._id === record._id), false)
    await purgeDeletedTeams(createStorage(), Date.now() + 61_000)
    equal(await Team.exists({ _id: record._id }), null)
    equal(await Invitation.exists({ team: record._id }), null)
    equal(await Message.exists({ conversation: room.conversation }), null)
    equal(await Attachment.exists({ _id: asset._id }), null)
    equal((await a('/conversations/' + conversation)).status, 200)
    equal((await b('/auth/me')).status, 200)
  })

  await context.test('Channel defaults, unread counts, active calls and owner deletion', async () => {
    const legacy = await Team.create({ name: 'Legacy team', owner: Alex.user.id,
      members: [{ user: Alex.user.id, role: 'owner' }, { user: Blake.user.id, role: 'member' }] })
    await backfillGeneralChannels()
    await backfillGeneralChannels()
    const path = '/teams/' + legacy.id
    const state = await b(path).then((response) => response.json())
    deepEqual(state.channels.map(({ name }) => name), ['General'])
    equal((await a(path + '/channels/' + state.channels[0]._id, 'PATCH', { name: 'Renamed' })).status, 409)
    const created = await a(path + '/channels', 'POST', { name: 'Projects' })
    equal(created.status, 201)
    const channel = await created.json()
    const { channels } = await b(path).then((response) => response.json())
    const room = channels.find((item) => item._id === channel._id).conversation
    equal((await b(path + '/channels/' + channel._id, 'PATCH', { name: 'Changes' })).status, 403)
    equal((await a(path + '/channels/' + channel._id, 'PATCH', { name: 'Updates' })).status, 200)
    const info = await b('/conversations/' + room).then((response) => response.json())
    equal(info.title, 'Updates')
    deepEqual(info.team, { _id: legacy.id, name: 'Legacy team', memberCount: 2 })
    equal((await b(path + '/members').then((response) => response.json())).length, 2)
    const file = new FormData()
    file.set('file', new Blob([png], { type: 'image/png' }), 'channel-file.png')
    const asset = await a('/files/' + room, 'POST', file).then((response) => response.json())
    const delivery = once(participant, 'message')
    const sent = await a('/conversations/' + room + '/messages', 'POST', { body: 'Channel update', attachments: [asset._id] })
    equal(sent.status, 201)
    const message = await sent.json()
    equal((await delivery)[0].id, room)
    deepEqual(Buffer.from(await (await b('/files/' + asset._id + '/content')).arrayBuffer()), png)
    equal((await c('/files/' + asset._id + '/content')).status, 404)
    const activity = await b('/activity').then((response) => response.json())
    ok(activity.items.some((item) => item.kind === 'message' && item.target === '/chat/' + room))
    equal((await b(path).then((response) => response.json())).channels.find((item) => item._id === channel._id).unread, 1)
    equal((await b('/conversations/' + room + '/read', 'PUT', { message: message._id })).status, 204)
    equal((await b(path).then((response) => response.json())).channels.find((item) => item._id === channel._id).unread, 0)
    const call = await b('/meetings', 'POST', { title: 'Channel huddle', video: false, conversation: room })
    equal(call.status, 201)
    const meeting = await call.json()
    equal((await a('/meetings?conversation=' + room).then((response) => response.json()))[0]._id, meeting._id)
    equal((await c('/meetings/' + meeting._id)).status, 404)
    equal((await c('/meetings?conversation=' + room)).status, 404)
    deepEqual(await participant.timeout(4000).emitWithAck('meeting:join', meeting._id), { peers: [] })
    const ended = once(participant, 'meeting:ended')
    equal((await b(path + '/channels/' + channel._id, 'DELETE')).status, 403)
    equal((await a(path + '/channels/' + channel._id, 'DELETE')).status, 204)
    await ended
    equal((await b('/meetings/' + meeting._id)).status, 404)
    equal((await b('/conversations/' + room)).status, 404)
    await purgeDeletedTeams(createStorage(), Date.now() + 61_000)
    equal(await Channel.exists({ _id: channel._id }), null)
    equal(await Message.exists({ conversation: room }), null)
    equal(await Attachment.exists({ _id: asset._id }), null)
    deepEqual((await b(path).then((response) => response.json())).channels.map(({ name }) => name), ['General'])
    equal((await a(path, 'DELETE')).status, 204)
    await purgeDeletedTeams(createStorage(), Date.now() + 61_000)
  })

  await context.test('Phase 6 authenticated signal routing, call roster and leave events', async () => {
    const incoming = once(participant, 'incoming-call')
    const response = await a('/meetings', 'POST', { title: 'Quick call', participants: [Blake.user.id], video: false })
    equal(response.status, 201)
    const meeting = await response.json()
    equal((await incoming)[0].id, meeting._id)
    equal((await outsider.timeout(4000).emitWithAck('meeting:join', meeting._id)).error, 'Meeting not found')
    deepEqual(await host.timeout(4000).emitWithAck('meeting:join', meeting._id), { peers: [] })
    const connected = await participant.timeout(4000).emitWithAck('meeting:join', meeting._id)
    equal(connected.peers[0].id, host.id)
    const status = once(host, 'meeting:status')
    participant.emit('meeting:interaction', { type: 'status', hand: true, muted: true, camera: false, sharing: false })
    equal((await status)[0].hand, true)
    const chat = once(host, 'meeting:interaction')
    participant.emit('meeting:interaction', { type: 'chat', text: '  Hello  ', from: { id: host.id } })
    const [message] = await chat
    equal(message.from.id, participant.id)
    equal(message.text, 'Hello')
    const reaction = once(host, 'meeting:interaction')
    participant.emit('meeting:interaction', { type: 'reaction', emoji: 'invalid' })
    participant.emit('meeting:interaction', { type: 'reaction', emoji: '🎉' })
    equal((await reaction)[0].emoji, '🎉')
    const signal = once(host, 'meeting:signal')
    const description = { type: 'offer', sdp: 'test-signaling' }
    participant.emit('meeting:signal', { target: host.id, description })
    deepEqual((await signal)[0].description, description)
    const left = once(host, 'meeting:peer-left')
    participant.emit('meeting:leave')
    equal((await left)[0].id, participant.id)
    const afterLeave = once(host, 'meeting:interaction')
    participant.emit('meeting:interaction', { type: 'chat', text: 'blocked' })
    await participant.timeout(4000).emitWithAck('meeting:control', { action: 'request-recording' })
    host.emit('meeting:interaction', { type: 'chat', text: 'still here' })
    equal((await afterLeave)[0].text, 'still here')
    const ended = once(host, 'meeting:ended')
    equal((await a('/meetings/' + meeting._id, 'PATCH', { cancelled: true })).status, 200)
    await ended
  })

  await context.test('Lobby admission, host moderation, and unanimous recording consent', async () => {
    const call = await a('/meetings', 'POST', { title: 'Lobby call', participants: [Blake.user.id], lobby: true })
    equal(call.status, 201)
    const { _id: meeting } = await call.json()
    equal((await host.timeout(4000).emitWithAck('meeting:join', meeting)).peers.length, 0)
    const lobby = once(host, 'meeting:lobby')
    deepEqual(await participant.timeout(4000).emitWithAck('meeting:join', meeting), { waiting: true })
    equal((await lobby)[0][0].name, 'Blake')
    const change = (socket, body) => socket.timeout(4000).emitWithAck('meeting:control', body)
    const admitted = once(participant, 'meeting:admitted')
    deepEqual(await change(host, { action: 'admit', target: participant.id }), {})
    await admitted
    equal((await participant.timeout(4000).emitWithAck('meeting:join', meeting)).peers[0].id, host.id)
    equal((await change(participant, { action: 'request-recording' })).error, 'Organizer access required')
    const requested = once(participant, 'meeting:recording')
    deepEqual(await change(host, { action: 'request-recording' }), {})
    const [round] = await requested
    equal(round.state, 'requested')
    deepEqual(await change(host, { action: 'consent', round: round.round, consent: true }), {})
    const approved = once(host, 'meeting:recording')
    deepEqual(await change(participant, { action: 'consent', round: round.round, consent: true }), {})
    equal((await approved)[0].state, 'approved')
    const stopped = once(host, 'meeting:recording')
    deepEqual(await change(participant, { action: 'consent', round: round.round, consent: false }), {})
    equal((await stopped)[0].state, 'stopped')
    const muted = once(participant, 'meeting:mute')
    deepEqual(await change(host, { action: 'mute', target: participant.id }), {})
    await muted
    const removed = once(participant, 'meeting:ended')
    deepEqual(await change(host, { action: 'remove', target: participant.id }), {})
    await removed
    equal((await participant.timeout(4000).emitWithAck('meeting:join', meeting)).error, 'The organizer removed you from the call')
    const ended = once(host, 'meeting:ended')
    await a('/meetings/' + meeting, 'PATCH', { cancelled: true })
    await ended
  })

  await context.test('Phase 7 scheduling, scoped calendar dates, RSVP and deduplicated reminders', async () => {
    const start = Date.now() + 120 * 60_000
    const fields = { title: 'Design workshop', startsAt: new Date(start).toISOString(),
      endsAt: new Date(start + 90 * 60_000).toISOString(), participants: [Blake.user.id], video: true, reminderMinutes: 30 }
    const response = await a('/meetings', 'POST', fields)
    equal(response.status, 201)
    const scheduled = await response.json()
    equal(scheduled.reminderMinutes, 30)
    const path = '/meetings/' + scheduled._id
    equal((await c(path)).status, 404)
    equal((await b(path, 'PATCH', { cancelled: true })).status, 403)
    equal((await b(path + '/rsvp', 'PUT', { response: 'tentative' })).status, 204)
    const range = new URLSearchParams({ from: new Date(start - 1000).toISOString(), to: new Date(start + 1000).toISOString() })
    equal((await b('/meetings?' + range).then((response) => response.json())).length, 1)
    equal((await a(path, 'PATCH', { ...fields, title: 'Updated workshop' })).status, 200)
    await deliverReminders(events, new Date(start))
    await deliverReminders(events, new Date(start))
    const notices = await b('/activity').then((response) => response.json())
    deepEqual(notices.items.filter((item) => item.kind === 'reminder').map((item) => item.text), ['Updated workshop starts soon'])
    equal((await a(path, 'PATCH', { cancelled: true })).status, 200)
  })

  await context.test('Phase 8 validated uploads, sharing boundary, download, search and notifications', async () => {
    const form = new FormData()
    form.append('file', new Blob([png], { type: 'image/png' }), 'collaboration.png')
    const response = await a('/files/' + conversation, 'POST', form)
    equal(response.status, 201)
    const file = await response.json()
    const path = '/files/' + file._id + '/content'
    equal((await b(path)).status, 404)
    equal((await b('/files').then((response) => response.json())).length, 0)
    const invalid = new FormData()
    invalid.append('file', new Blob(['invalid content'], { type: 'image/png' }), 'mislabeled.png')
    equal((await a('/files/' + conversation, 'POST', invalid)).status, 415)
    const posted = await a('/conversations/' + conversation + '/messages', 'POST', { attachments: [file._id] })
    equal(posted.status, 201)
    equal((await c(path)).status, 404)
    const downloaded = await b(path)
    equal(downloaded.status, 200)
    deepEqual(Buffer.from(await downloaded.arrayBuffer()), png)
    equal((await b('/files?q=collaboration').then((response) => response.json())).length, 1)
    equal((await b('/search?q=collaboration').then((response) => response.json())).files.length, 1)
    equal((await b('/activity/read-all', 'PUT')).status, 204)
    equal((await b('/activity').then((response) => response.json())).unread, 0)
  })

  await context.test('Email notifications require verified opt-in and eligible events', async () => {
    const delivered = []
    events.email = async (to, text, target) => { delivered.push({ to, text, target }) }
    await User.updateOne({ _id: Alex.user.id }, { emailNotifications: true, emailVerifiedAt: new Date() })
    await User.updateOne({ _id: Blake.user.id }, { emailNotifications: true })
    await notify(events, [Alex.user.id, Blake.user.id], 'mention', 'Mention test', '/chat/' + conversation)
    await notify(events, [Alex.user.id], 'message', 'Message test', '/chat/' + conversation)
    deepEqual(delivered, [{ to: Alex.user.email, text: 'Mention test', target: '/chat/' + conversation }])
  })

  await context.test('Organization and department administration is role-gated', async () => {
    equal((await b('/admin/organization')).status, 403)
    equal((await a('/admin/organization', 'PUT', { name: 'Relay Studio' })).status, 204)
    const created = await a('/admin/organization/departments', 'POST', { name: 'Product Design' })
    equal(created.status, 201)
    const department = (await created.json())._id
    equal((await a('/admin/organization/departments', 'POST', { name: 'product design' })).status, 409)
    equal((await a('/admin/organization/members/' + Blake.user.id, 'PUT', { department })).status, 204)
    const organization = await a('/admin/organization').then((response) => response.json())
    equal(organization.name, 'Relay Studio')
    equal(organization.departments[0].count, 1)
    const profile = await b('/auth/me', 'PATCH', { sound: 'chime', statusMessage: 'Design review', onboarded: true })
    equal(profile.status, 200)
    const settings = await profile.json()
    equal(settings.sound, 'chime')
    equal(settings.statusMessage, 'Design review')
    equal(settings.onboarded, true)
  })

  await context.test('Phase 9 admin permissions, audit records, and content removal', async () => {
    equal((await b('/admin')).status, 403)
    equal((await b('/admin/analytics')).status, 403)
    const analytics = await a('/admin/analytics').then((response) => response.json())
    equal(analytics.days.length, 7)
    equal(analytics.days.at(-1).registrations, 3)
    const totals = await a('/admin').then((response) => response.json())
    equal(totals.users, 3)
    equal(totals.teams, 1)
    equal((await a('/admin/teams/' + team, 'PATCH', { name: 'Relay Design' })).status, 204)
    equal((await a('/admin/channels/' + channel, 'PATCH', { name: 'Leads' })).status, 204)
    equal((await c('/reports', 'POST', { message, reason: 'Spam' })).status, 404)
    equal((await b('/reports', 'POST', { message, reason: 'Spam' })).status, 201)
    const [report] = await a('/admin/audit?reports=true').then((response) => response.json())
    equal(report.message.body, 'private edited message')
    equal((await a('/admin/reports/' + report._id, 'PATCH', { remove: true })).status, 204)
    equal((await b('/conversations/' + conversation + '/messages').then((response) => response.json())).messages.find((item) => item._id === message), undefined)
    equal((await a('/admin/users/' + Casey.user.id, 'PATCH', { disabled: true })).status, 200)
    equal((await c('/auth/me')).status, 401)
    const audit = await a('/admin/audit').then((response) => response.json())
    ok(audit.some((entry) => entry.action === 'content.remove'))
  })
})
