import { liveContent } from '../services/retention.js'
import { visibleFiles } from './files.js'
import { detectImage } from '../services/images.js'
import { Router, raw } from 'express'
import { z } from 'zod'
import { Attachment, Channel, Conversation, Message, Notification, Team, User } from '../models/index.js'
import { HttpError, id, parse, text } from '../middleware/http.js'
import { activeUsers, cardFields, clearedAt, conversationAccess, conversationAudience, conversationFilter, historyClauses, includes, isChannel, same, searchTerm, visibleHistory } from '../services/access.js'
import { notifyMessage, readMessageNotices } from '../services/activity.js'
import { unreadByConversation } from '../services/unread.js'
import { messagePriority, priorities, priorityLabel } from '../services/message-priority.js'

const emojis = ['👍', '❤️', '😂', '🎉', '👀', '🔥', '🙌', '😢', '👏']
const inboxPath = (conversation) => '/chat/' + conversation.id
const shape = (query) => query.populate('author', cardFields).populate({ path: 'attachments', select: 'name size mime createdAt', match: liveContent() })

export function chatRoutes(events) {
  const router = Router()
  router.get('/people', async (req, res) => {
    const pattern = searchTerm(req.query.q)
    const users = await User.find({ disabled: false, _id: { $ne: req.user.id },
      ...(pattern && { $or: [{ name: { $regex: pattern, $options: 'i' } }, { email: { $regex: pattern, $options: 'i' } }] }),
    }).select(cardFields).sort('name').limit(50)
    res.json(users.map((user) => ({ ...user.toObject(), online: events.online(user.id) })))
  })

  router.get('/conversations/unread', async (req, res) => {
    const user = req.user._id
    const rows = await unreadByConversation(await conversationFilter(user), user)
    const teams = rows.filter(isChannel).reduce((sum, row) => sum + row.total, 0)
    const total = rows.reduce((sum, row) => sum + row.total, 0)
    res.json({ total, chat: total - teams, teams })
  })

  router.get('/conversations', async (req, res) => {
    const view = parse(z.enum(['active', 'archived', 'pinned']).default('active'), req.query.view)
    const user = req.user._id
    const access = await conversationFilter(user)
    access.$or[0].members = user
    const filter = { ...access, archivedBy: view === 'archived' ? user : { $ne: user } }
    if (view === 'pinned') filter.pinnedBy = user
    const conversations = await Conversation.aggregate([
      { $match: filter },
      { $unset: ['avatarData', 'avatarMime', 'lastAllMentionAt'] },
      { $addFields: { pinned: { $in: [user, { $ifNull: ['$pinnedBy', []] }] } } },
      { $sort: { pinned: -1, updatedAt: -1 } },
      { $lookup: {
        from: Message.collection.name, localField: '_id', foreignField: 'conversation',
        let: { cleared: { $ifNull: ['$clearedAt.' + user, new Date(0)] } },
        pipeline: [{ $match: { ...liveContent(), deletedAt: null, $expr: { $gt: ['$createdAt', '$$cleared'] } } }, { $sort: { _id: -1 } }, { $limit: 1 },
          { $project: { body: 1, klipyId: 1, createdAt: 1 } }],
        as: 'latest',
      } },
      { $match: { $or: [{ ['clearedAt.' + user]: { $exists: false } }, { 'latest.0': { $exists: true } }] } },
      { $limit: 100 },
      { $set: { latest: { $first: '$latest' } } },
    ])
    await Conversation.populate(conversations, { path: 'members', select: cardFields })
    const counts = conversations.length ? await Message.aggregate([
      { $match: { ...liveContent(), author: { $ne: user }, deletedAt: null, $or: conversations.map((conversation) => ({
        conversation: conversation._id, createdAt: { $gt: new Date(Math.max(+new Date(conversation.reads?.[req.user.id] || 0), +new Date(clearedAt(conversation, user) || 0), +new Date(liveContent().createdAt?.$gt || 0))) },
      })) } },
      { $group: { _id: '$conversation', count: { $sum: 1 } } },
    ]) : []
    const unread = new Map(counts.map((entry) => [String(entry._id), entry.count]))
    res.json(conversations.map((conversation) => summary(conversation, user, unread.get(String(conversation._id)) || 0)))
  })

  router.post('/conversations', async (req, res) => {
    const input = parse(z.object({ title: text(100).optional(), members: z.array(id).min(1).max(30) }), req.body)
    const members = await activeUsers([...input.members, req.user.id])
    if (members.length < 2) throw new HttpError(400, 'Select someone else')
    let conversation
    if (members.length === 2 && !input.title) {
      const directKey = members.sort().join(':')
      conversation = await Conversation.findOneAndUpdate({ directKey }, {
        $setOnInsert: { members, kind: 'direct', creator: req.user.id },
      }, { upsert: true, returnDocument: 'after' })
    } else {
      if (!input.title) throw new HttpError(400, 'Name the group conversation')
      conversation = await Conversation.create({ members, title: input.title, kind: 'group', creator: req.user.id })
    }
    events.publish(members, 'conversation', { id: conversation.id })
    res.status(201).json(summary(conversation.toJSON(), req.user.id))
  })

  router.use('/conversations/:conversationId', async (req, _res, next) => {
    req.conversation = await conversationAccess(parse(id, req.params.conversationId), req.user.id)
    next()
  })

  router.get('/conversations/:conversationId', async (req, res) => {
    if (req.conversation.kind === 'channel') {
      const channel = await Channel.findOne({ _id: req.conversation.channel, deletedAt: null })
      const team = channel && await Team.findOne({ _id: channel.team, deletedAt: null, 'members.user': req.user.id }).select('name members owner')
      if (!team) throw new HttpError(404, 'Channel not found')
      const audience = await conversationAudience(req.conversation)
      const members = await User.find({ _id: { $in: audience }, disabled: false }).select(cardFields)
      return res.json(summary({ ...req.conversation.toJSON(), title: channel.name, members,
        team: { _id: team.id, name: team.name, memberCount: team.members.length }, ...broadcastPermissions(req.conversation, req.user.id, team),
      }, req.user._id))
    }
    const fields = req.conversation.kind === 'direct' ? cardFields + ' lastSeenAt' : cardFields
    await req.conversation.populate('members', fields)
    res.json(summary({ ...req.conversation.toJSON(), ...broadcastPermissions(req.conversation, req.user.id) }, req.user._id))
  })

  router.patch('/conversations/:conversationId/preferences', async (req, res) => {
    const fields = parse(z.object({ pinned: z.boolean().optional(), archived: z.boolean().optional(), muted: z.boolean().optional() }).strict()
      .refine((value) => Object.keys(value).length > 0), req.body)
    const update = {}
    for (const [field, key] of [['pinned', 'pinnedBy'], ['archived', 'archivedBy'], ['muted', 'mutedBy']]) {
      if (fields[field] === undefined) continue
      const op = fields[field] ? '$addToSet' : '$pull'
      update[op] = { ...update[op], [key]: req.user._id }
    }
    await Conversation.updateOne({ _id: req.conversation._id }, update, { timestamps: false })
    events.publish([req.user.id], 'conversation', { id: req.conversation.id })
    res.sendStatus(204)
  })

  router.delete('/conversations/:conversationId/history', async (req, res) => {
    const cutoff = new Date()
    await Conversation.updateOne({ _id: req.conversation.id }, {
      $max: { ['clearedAt.' + req.user.id]: cutoff }, $pull: { archivedBy: req.user._id },
    }, { timestamps: false })
    await Notification.deleteMany({ user: req.user.id, target: inboxPath(req.conversation),
      kind: { $in: ['message', 'mention'] }, createdAt: { $lte: cutoff } })
    events.publish([req.user.id], 'conversation', { id: req.conversation.id, clearedAt: cutoff })
    events.publish([req.user.id], 'activity', {})
    res.sendStatus(204)
  })

  router.get('/conversations/:conversationId/avatar', async (req, res) => {
    if (req.conversation.kind !== 'group') throw new HttpError(404, 'Group picture not found')
    const group = await Conversation.findOne({ _id: req.conversation.id, groupDeletedAt: null }).select('+avatarData +avatarMime')
    if (!group?.avatarData) throw new HttpError(404, 'Group picture not found')
    res.type(group.avatarMime).send(group.avatarData)
  })

  router.put('/conversations/:conversationId/avatar', raw({ type: 'image/*', limit: '1mb' }), async (req, res) => {
    const group = req.conversation
    if (group.kind !== 'group') throw new HttpError(404, 'Group not found')
    if (!same(group.creator, req.user.id) && !includes(group.groupAdmins, req.user.id)) throw new HttpError(403, 'Group management permission required')
    const mime = await detectImage(Buffer.isBuffer(req.body) ? req.body : null)
    const result = await Conversation.updateOne({
      _id: group.id, groupDeletedAt: null, members: req.user._id, $or: [{ creator: req.user._id }, { groupAdmins: req.user._id }],
    }, { $set: { avatar: '/conversations/' + group.id + '/avatar?v=' + Date.now(),
      avatarData: req.body, avatarMime: mime } }, { timestamps: false })
    if (!result.matchedCount) throw new HttpError(403, 'Group management permission required')
    events.publish(group.members, 'conversation', { id: group.id })
    res.sendStatus(204)
  })

  router.patch('/conversations/:conversationId/members', async (req, res) => {
    const { member, action } = parse(z.object({ member: id.optional(), action: z.enum(['add', 'remove', 'leave', 'promote', 'demote']) }).strict(), req.body)
    const group = req.conversation
    if (group.kind !== 'group') throw new HttpError(400, 'Choose a group chat')
    const owner = same(group.creator, req.user.id)
    const manager = owner || includes(group.groupAdmins, req.user.id)
    const target = action === 'leave' ? req.user.id : member
    if (!target) throw new HttpError(400, 'Choose a member')
    if (action === 'leave' && owner) throw new HttpError(409, 'The group owner cannot leave')
    if (action !== 'leave' && !manager) throw new HttpError(403, 'Group management permission required')
    if (same(group.creator, target)) throw new HttpError(403, 'The group owner cannot be removed or reassigned')
    if (['promote', 'demote'].includes(action) && !owner) throw new HttpError(403, 'Only the owner can change administrators')
    if (action === 'remove' && includes(group.groupAdmins, target) && !owner) throw new HttpError(403, 'Only the owner can remove another administrator')
    const filter = { _id: group.id, groupDeletedAt: null, members: req.user._id }
    if (action !== 'leave') filter[owner ? 'creator' : 'groupAdmins'] = req.user._id
    let update
    if (action === 'add') {
      await activeUsers([target])
      filter.$expr = { $lt: [{ $size: '$members' }, 31] }
      update = { $addToSet: { members: target } }
    } else if (action === 'promote' || action === 'demote') {
      if (!includes(group.members, target)) throw new HttpError(404, 'Member not found')
      filter.members = { $all: [req.user._id, target] }
      update = { [action === 'promote' ? '$addToSet' : '$pull']: { groupAdmins: target } }
    } else {
      if (action === 'remove' && !owner) filter.groupAdmins = { $all: [req.user._id], $ne: target }
      update = { $pull: { members: target, groupAdmins: target } }
    }
    const result = await Conversation.updateOne(filter, update, { timestamps: false })
    if (!result.matchedCount) throw new HttpError(409, 'Membership changed or group is full')
    if (action === 'remove' || action === 'leave') {
      await Notification.deleteMany({ user: target, target: inboxPath(group), kind: { $in: ['message', 'mention'] } })
      events.publish([target], 'conversation', { id: group.id, removed: true })
      events.publish([target], 'activity', {})
    }
    events.publish([...group.members.filter((user) => !same(user, target)), ...(!['remove', 'leave'].includes(action) ? [target] : [])], 'conversation', { id: group.id })
    res.sendStatus(204)
  })

  router.delete('/conversations/:conversationId/group', async (req, res) => {
    const group = req.conversation
    if (group.kind !== 'group') throw new HttpError(400, 'Choose a group chat')
    const result = await Conversation.updateOne({
      _id: group.id, groupDeletedAt: null, members: req.user._id,
      $or: [{ creator: req.user._id }, { groupAdmins: req.user._id }],
    }, { $set: { groupDeletedAt: new Date() } }, { timestamps: false })
    if (!result.modifiedCount) throw new HttpError(403, 'Group management permission required')
    await Notification.deleteMany({ user: { $in: group.members }, target: inboxPath(group), kind: { $in: ['message', 'mention'] } })
    events.publish(group.members, 'conversation', { id: group.id, removed: true })
    events.publish(group.members, 'activity', {})
    res.sendStatus(204)
  })

  router.get('/conversations/:conversationId/messages/:messageId/receipts', async (req, res) => {
    const group = req.conversation
    if (group.kind === 'direct') throw new HttpError(404, 'Group receipt not found')
    const message = await Message.findOne({ ...visibleHistory(group, req.user.id, liveContent()),
      _id: parse(id, req.params.messageId), conversation: group.id, author: req.user.id, deletedAt: null,
    }).select('+readBy').lean()
    if (!message) throw new HttpError(404, 'Group receipt not found')
    const audience = (await conversationAudience(group)).filter((user) => !same(user, req.user.id))
    const readers = audience.filter((user) => message.readBy?.[String(user)] || group.reads?.get(String(user)) >= message.createdAt)
    const people = await User.find({ _id: { $in: readers } }).select(cardFields).sort('name').lean()
    res.json(people.map((person) => ({ ...person, readAt: message.readBy?.[String(person._id)] ?? null })))
  })

  router.get('/conversations/:conversationId/search', async (req, res) => {
    const term = searchTerm(req.query.q)
    if (!term) return res.json([])
    res.json(await shape(Message.find({ ...visibleHistory(req.conversation, req.user.id, liveContent()), conversation: req.conversation.id, body: new RegExp(term, 'i'), deletedAt: null }))
      .sort({ _id: -1 }).limit(40))
  })

  router.get('/conversations/:conversationId/messages', async (req, res) => {
    const before = req.query.before && parse(id, req.query.before)
    const messages = await shape(Message.find({ ...visibleHistory(req.conversation, req.user.id, liveContent()), conversation: req.conversation.id, deletedAt: null, ...(before && { _id: { $lt: before } }) }))
      .sort({ _id: -1 }).limit(51)
    res.json({ more: messages.length === 51, messages: messages.slice(0, 50).reverse() })
  })

  router.put('/conversations/:conversationId/read', async (req, res) => {
    const input = parse(z.object({ message: id }), req.body)
    const message = await Message.findOne({ ...visibleHistory(req.conversation, req.user.id, liveContent()), _id: input.message, conversation: req.conversation.id })
    if (!message) throw new HttpError(404, 'Message not found')
    if (req.conversation.kind !== 'direct') {
      const previous = req.conversation.reads.get(req.user.id)
      const minimum = visibleHistory(req.conversation, req.user.id, liveContent()).createdAt?.$gt
      const cutoff = new Date(Math.max(+new Date(previous || 0), +new Date(minimum || 0)))
      if (message.createdAt > cutoff) {
        await Message.updateMany({ conversation: req.conversation.id, author: { $ne: req.user.id }, deletedAt: null,
          createdAt: { $gt: cutoff, $lte: message.createdAt },
          ['readBy.' + req.user.id]: { $exists: false },
        }, { $set: { ['readBy.' + req.user.id]: new Date() } }, { timestamps: false })
      }
    }
    const result = await Conversation.updateOne({ _id: req.conversation.id }, {
      $max: { ['reads.' + req.user.id]: message.createdAt },
    }, { timestamps: false })
    const noticesChanged = await readMessageNotices(req.conversation, req.user.id, message.createdAt)
    if (noticesChanged) events.publish([req.user.id], 'activity', {})
    if (result.modifiedCount) {
      const audience = await conversationAudience(req.conversation)
      events.publish([req.user.id], 'read', { id: req.conversation.id, user: req.user.id, message: message.id, at: message.createdAt })
      events.publish(audience.filter((user) => !same(user, req.user.id)), 'read', { id: req.conversation.id })
    }
    res.sendStatus(204)
  })

  router.post('/conversations/:conversationId/messages', async (req, res) => {
    const input = parse(z.object({
      body: z.string().trim().max(4000).default(''), replyTo: id.optional(),
      klipyId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/).optional(),
      attachments: z.array(id).max(5).default([]), announcement: z.boolean().default(false), priority: z.enum(priorities).optional(),
    }), req.body)
    if (!input.body && !input.attachments.length && !input.klipyId) throw new HttpError(400, 'Write a message or attach a file')
    if (input.replyTo && !await Message.exists({ ...visibleHistory(req.conversation, req.user.id, liveContent()), _id: input.replyTo, conversation: req.conversation.id })) {
      throw new HttpError(400, 'Reply target was not found')
    }
    if (input.attachments.length && await Attachment.countDocuments({
      ...visibleHistory(req.conversation, req.user.id, liveContent()), _id: { $in: input.attachments }, owner: req.user.id, conversation: req.conversation.id,
    }) !== input.attachments.length) throw new HttpError(400, 'Invalid attachments')
    const audience = await conversationAudience(req.conversation)
    if (!includes(audience, req.user.id)) throw new HttpError(403, 'You no longer belong to this conversation')
    const mentions = validateMentions(input.body, audience)
    const priority = input.announcement ? 'announcement' : input.priority || 'normal'
    if (mentions.all || priority === 'announcement' || priority === 'action-needed') {
      const conversation = req.conversation
      const channel = conversation.kind === 'channel' && await Channel.findOne({ _id: conversation.channel, deletedAt: null }).select('team')
      const team = channel && await Team.findOne({ _id: channel.team, deletedAt: null }).select('members owner')
      const { canMentionAll, canAnnounce } = broadcastPermissions(conversation, req.user.id, team)
      if (priority === 'announcement' && !canAnnounce) {
        throw new HttpError(403, 'Only group, team, or channel owners can post announcements in their conversations')
      }
      if (priority === 'action-needed' && !canAnnounce) {
        throw new HttpError(403, 'Only group, team, or channel owners can post Action Needed messages in their conversations')
      }
      if (mentions.all) {
        if (!canMentionAll) throw new HttpError(403, 'You do not have permission to mention everyone in this conversation')
        const now = new Date()
        const claimed = await Conversation.updateOne({ _id: conversation.id, groupDeletedAt: null,
          $or: [{ lastAllMentionAt: null }, { lastAllMentionAt: { $lte: new Date(now.getTime() - 60_000) } }],
        }, { $set: { lastAllMentionAt: now } }, { timestamps: false })
        if (!claimed.modifiedCount) throw new HttpError(429, 'Wait a minute before mentioning everyone again')
      }
    }
    const message = await Message.create({ ...input, priority, announcement: priority === 'announcement' && req.conversation.kind === 'channel',
      mentionsAll: mentions.all, mentionedUsers: [...mentions.people], conversation: req.conversation.id, author: req.user.id,
    })
    await Conversation.updateOne({ _id: req.conversation.id }, { $set: { updatedAt: new Date() } })
    publishNew(events, req, audience, message)
    const label = priorityLabel(priority)
    const enhanced = Boolean(label) || mentions.all
    const others = audience.filter((user) => !same(user, req.user.id) && (!enhanced || !includes(req.conversation.mutedBy, user)))
    const prefix = label ? label + ' · ' : ''
    const mentioned = (user) => mentions.all || mentions.people.has(String(user))
    await Promise.all([
      notifyMessage(events, others.filter((user) => !mentioned(user)), 'message', prefix + req.user.name + ' sent a message', message),
      notifyMessage(events, others.filter(mentioned), 'mention', prefix + req.user.name + (mentions.all ? ' mentioned everyone' : ' mentioned you'), message),
    ]).catch(console.error)
    res.status(201).json(await shape(Message.findById(message.id)))
  })

  router.post('/conversations/:conversationId/forward', async (req, res) => {
    const { source, message } = parse(z.object({ source: id, message: id }), req.body)
    const sourceChat = await conversationAccess(source, req.user.id)
    const original = await Message.findOne({ ...visibleHistory(sourceChat, req.user.id, liveContent()), _id: message, conversation: source, deletedAt: null }).select('body klipyId')
    if (!original?.body && !original?.klipyId) throw new HttpError(400, 'Choose a message with text or a GIF to forward')
    const body = original.body.replace(/@\{([a-f\d]{24}|all)\}/gi, (_, token) => token.toLowerCase() === 'all' ? '@all' : '@member')
    const copy = await Message.create({ body, klipyId: original.klipyId, forwarded: true, author: req.user.id, conversation: req.conversation.id })
    await Conversation.updateOne({ _id: req.conversation.id }, { $set: { updatedAt: new Date() } })
    const audience = await conversationAudience(req.conversation)
    publishNew(events, req, audience, copy)
    await notifyMessage(events, audience.filter((user) => !same(user, req.user.id)), 'message',
      req.user.name + ' forwarded a message', copy).catch(console.error)
    res.status(201).json(await shape(Message.findById(copy.id)))
  })

  router.patch('/conversations/:conversationId/messages/:messageId', async (req, res) => {
    const input = parse(z.object({
      body: text(4000).optional(), pinned: z.boolean().optional(), emoji: z.enum(emojis).optional(), remove: z.boolean().optional(),
    }).refine((value) => Object.keys(value).length === 1), req.body)
    const filter = { ...visibleHistory(req.conversation, req.user.id, liveContent()), _id: parse(id, req.params.messageId), conversation: req.conversation.id, deletedAt: null }
    const message = await Message.findOne(filter)
    if (!message) throw new HttpError(404, 'Message not found')
    const update = {}
    let newMentions = []
    if (input.body || input.remove) {
      if (!same(message.author, req.user.id)) throw new HttpError(403, 'Only the author may change this message')
      if (input.body) {
        const previous = scanMentions(message.body)
        const mentions = validateMentions(input.body, await conversationAudience(req.conversation))
        if (mentions.all && !previous.all) throw new HttpError(403, 'Send a new message to mention everyone')
        if (!previous.all) newMentions = [...mentions.people].filter((user) => user !== req.user.id && !previous.people.has(user))
        update.$set = { body: input.body, editedAt: new Date(), mentionsAll: mentions.all, mentionedUsers: [...mentions.people] }
      }
      if (input.remove) update.$set = { deletedAt: new Date(), body: '', attachments: [], pinned: false, reactions: {}, mentionsAll: false, mentionedUsers: [] }
      if (input.remove && message.klipyId) update.$unset = { klipyId: 1 }
    } else if (input.pinned !== undefined) update.$set = { pinned: input.pinned }
    else if (input.emoji) {
      const key = 'reactions.' + emojis.indexOf(input.emoji)
      update[includesReaction(message, emojis.indexOf(input.emoji), req.user.id) ? '$pull' : '$addToSet'] = { [key]: req.user.id }
    } else throw new HttpError(400, 'No change supplied')
    const changed = await shape(Message.findOneAndUpdate(filter, update, { returnDocument: 'after' }))
    if (!changed) throw new HttpError(404, 'Message not found')
    events.publish(await conversationAudience(req.conversation), 'message', { id: req.conversation.id, unreadChanged: Boolean(input.remove) })
    if (newMentions.length) await notifyMessage(events, newMentions, 'mention', req.user.name + ' mentioned you', message).catch(console.error)
    res.json(changed)
  })

  router.get('/search', async (req, res) => {
    const term = searchTerm(req.query.q)
    if (!term) return res.json({ conversations: [], messages: [], files: [] })
    const scope = await conversationFilter(req.user.id)
    const match = new RegExp(term, 'i')
    const [ids, people] = await Promise.all([
      Conversation.distinct('_id', scope),
      User.find({ name: match, disabled: false }).select('_id').limit(100).lean(),
    ])
    const history = await historyClauses(ids, req.user.id)
    const revived = history.length > 1 ? await Message.distinct('conversation', {
      ...liveContent(), $or: history.slice(1), deletedAt: null,
    }) : []
    const [conversations, messages, files] = await Promise.all([
      Conversation.find({ $and: [scope, { $or: [{ ['clearedAt.' + req.user.id]: { $exists: false } }, { _id: { $in: revived } }] }, { $or: [{ title: match }, { members: { $in: people.map((person) => person._id) } }] }] })
        .populate('members', cardFields).sort('-updatedAt').limit(30),
      shape(Message.find({ ...liveContent(), $and: [{ $or: history }], body: match, deletedAt: null })).sort('-createdAt').limit(30),
      visibleFiles(req.user.id, ids).then((filter) => Attachment.find({ ...filter, name: match })
        .select('name mime size conversation').sort('-createdAt').limit(30)),
    ])
    res.json({ conversations: conversations.map((conversation) => summary(conversation.toJSON(), req.user.id)), messages, files })
  })

  return router
}

function includesReaction(message, index, userId) {
  return message.reactions.get(String(index))?.some((user) => same(user, userId))
}


function summary(conversation, user, unread) {
  const { pinnedBy = [], archivedBy = [], mutedBy = [], clearedAt: clears, reads = {}, ...fields } = conversation
  const ownRead = reads[String(user)]
  const receiptMarks = (fields.members || []).flatMap((member) => {
    const memberId = String(member?._id ?? member)
    return memberId !== String(user) && reads[memberId] ? [reads[memberId]] : []
  }).sort()
  return { ...fields, reads: ownRead ? { [String(user)]: ownRead } : {}, receiptMarks, clearedAt: clears?.[String(user)], pinned: pinnedBy.some((id) => same(id, user)), archived: archivedBy.some((id) => same(id, user)), muted: mutedBy.some((id) => same(id, user)), unread }
}
function broadcastPermissions(conversation, user, team) {
  const managed = team?.members?.some((entry) => same(entry.user, user) && ['owner', 'admin'].includes(entry.role))
  const canMentionAll = conversation.kind === 'channel' ? Boolean(managed) : conversation.kind === 'group'
    ? same(conversation.creator, user) || includes(conversation.groupAdmins || [], user)
    : conversation.kind === 'independent' && same(conversation.creator, user)
  const canAnnounce = conversation.kind === 'channel' ? same(team?.owner, user)
    : ['group', 'independent'].includes(conversation.kind) && same(conversation.creator, user)
  return { canMentionAll, canAnnounce }
}

function scanMentions(body) {
  const people = new Set([...body.matchAll(/@\{([a-f\d]{24})\}/gi)].map((match) => match[1].toLowerCase()))
  const visible = body.replace(/https?:\/\/[^\s<>"\x60]+|(?<![\w@.])www\.[^\s<>"\x60]+|\x60[^\x60\n]+\x60/gi, '')
  return { all: /@\{all\}/i.test(visible), people }
}

function validateMentions(body, audience) {
  const mentions = scanMentions(body)
  const allowed = new Set(audience.map(String))
  if ([...mentions.people].some((user) => !allowed.has(user))) throw new HttpError(400, 'Mentioned people must belong to this conversation')
  return mentions
}

function publishNew(events, req, audience, message) {
  events.publish(audience, 'message', { id: req.conversation.id, author: req.user.id, message: message.id })
  const recipients = audience.filter((user) => !same(user, req.user.id) && !req.conversation.mutedBy.some((id) => same(id, user)))
  const mentions = scanMentions(message.body)
  const mentioned = (user) => mentions.all || mentions.people.has(String(user))
  const payload = {
    id: req.conversation.id, message: message.id, sender: req.user.name,
    kind: isChannel(req.conversation) ? 'channel' : req.conversation.kind, title: req.conversation.title, at: message.createdAt,
    priority: messagePriority(message),
    preview: message.body.replace(/@\{([a-f\d]{24}|all)\}/gi, (_, token) => token.toLowerCase() === 'all' ? '@all' : '@member').slice(0, 120) || (message.klipyId ? 'Sent a GIF' : ''),
  }
  events.publish(recipients.filter((user) => !mentioned(user)), 'new-message', payload)
  events.publish(recipients.filter(mentioned), 'new-message', { ...payload, mention: true, mentionAll: mentions.all })
}
