import { liveContent } from '../services/retention.js'
import { visibleFiles } from './files.js'
import { Router } from 'express'
import { z } from 'zod'
import { Attachment, Conversation, Message, User } from '../models/index.js'
import { HttpError, id, parse, text } from '../middleware/http.js'
import { activeUsers, cardFields, conversationAccess, conversationAudience, conversationFilter, same, searchTerm } from '../services/access.js'
import { notify } from '../services/activity.js'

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
    const rows = await Conversation.aggregate([
      { $match: await conversationFilter(user) },
      { $lookup: {
        from: Message.collection.name,
        localField: '_id', foreignField: 'conversation',
        let: { readAt: { $ifNull: ['$reads.' + user, new Date(0)] } },
        pipeline: [
          { $match: { ...liveContent(), author: { $ne: user }, deletedAt: null, $expr: { $gt: ['$createdAt', '$$readAt'] } } },
          { $count: 'total' },
        ],
        as: 'unread',
      } },
      { $unwind: '$unread' },
      { $group: { _id: '$kind', total: { $sum: '$unread.total' } } },
    ])
    const teams = rows.find((row) => row._id === 'channel')?.total || 0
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
      { $addFields: { pinned: { $in: [user, { $ifNull: ['$pinnedBy', []] }] } } },
      { $sort: { pinned: -1, updatedAt: -1 } },
      { $limit: 100 },
      { $lookup: {
        from: Message.collection.name, localField: '_id', foreignField: 'conversation',
        pipeline: [{ $match: { ...liveContent(), deletedAt: null } }, { $sort: { _id: -1 } }, { $limit: 1 },
          { $project: { body: 1, createdAt: 1 } }],
        as: 'latest',
      } },
      { $set: { latest: { $first: '$latest' } } },
    ])
    await Conversation.populate(conversations, { path: 'members', select: cardFields })
    const counts = conversations.length ? await Message.aggregate([
      { $match: { ...liveContent(), author: { $ne: user }, deletedAt: null, $or: conversations.map((conversation) => ({
        conversation: conversation._id, createdAt: { $gt: conversation.reads?.[req.user.id] ?? new Date(0) },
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
      const audience = await conversationAudience(req.conversation)
      const members = await User.find({ _id: { $in: audience }, disabled: false }).select(cardFields)
      return res.json(summary({ ...req.conversation.toJSON(), members }, req.user._id))
    }
    await req.conversation.populate('members', cardFields)
    res.json(summary(req.conversation.toJSON(), req.user._id))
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

  router.get('/conversations/:conversationId/search', async (req, res) => {
    const term = searchTerm(req.query.q)
    if (!term) return res.json([])
    res.json(await shape(Message.find({ ...liveContent(), conversation: req.conversation.id, body: new RegExp(term, 'i'), deletedAt: null }))
      .sort({ _id: -1 }).limit(40))
  })

  router.get('/conversations/:conversationId/messages', async (req, res) => {
    const before = req.query.before && parse(id, req.query.before)
    const messages = await shape(Message.find({ ...liveContent(), conversation: req.conversation.id, ...(before && { _id: { $lt: before } }) }))
      .sort({ _id: -1 }).limit(51)
    res.json({ more: messages.length === 51, messages: messages.slice(0, 50).reverse() })
  })

  router.put('/conversations/:conversationId/read', async (req, res) => {
    const input = parse(z.object({ message: id }), req.body)
    const message = await Message.findOne({ ...liveContent(), _id: input.message, conversation: req.conversation.id })
    if (!message) throw new HttpError(404, 'Message not found')
    const result = await Conversation.updateOne({ _id: req.conversation.id }, {
      $max: { ['reads.' + req.user.id]: message.createdAt },
    }, { timestamps: false })
    if (result.modifiedCount) events.publish(await conversationAudience(req.conversation), 'read', { id: req.conversation.id, user: req.user.id, message: message.id, at: message.createdAt })
    res.sendStatus(204)
  })

  router.post('/conversations/:conversationId/messages', async (req, res) => {
    const input = parse(z.object({
      body: z.string().trim().max(4000).default(''), replyTo: id.optional(),
      attachments: z.array(id).max(5).default([]), announcement: z.boolean().default(false),
    }), req.body)
    if (!input.body && !input.attachments.length) throw new HttpError(400, 'Write a message or attach a file')
    if (input.replyTo && !await Message.exists({ ...liveContent(), _id: input.replyTo, conversation: req.conversation.id })) {
      throw new HttpError(400, 'Reply target was not found')
    }
    if (input.attachments.length && await Attachment.countDocuments({
      ...liveContent(), _id: { $in: input.attachments }, owner: req.user.id, conversation: req.conversation.id,
    }) !== input.attachments.length) throw new HttpError(400, 'Invalid attachments')
    if (input.announcement) {
      const { Channel, Team } = await import('../models/index.js')
      const channel = await Channel.findById(req.conversation.channel)
      if (!channel || !await Team.exists({ _id: channel.team, members: { $elemMatch: { user: req.user.id, role: { $in: ['owner', 'admin'] } } } })) {
        throw new HttpError(403, 'Only team managers can post announcements')
      }
    }
    const audience = await conversationAudience(req.conversation)
    const mentions = validateMentions(input.body, audience)
    const message = await Message.create({ ...input, conversation: req.conversation.id, author: req.user.id })
    await Conversation.updateOne({ _id: req.conversation.id }, { $set: { updatedAt: new Date() } })
    publishNew(events, req, audience, message)
    const others = audience.filter((user) => !same(user, req.user.id))
    const target = inboxPath(req.conversation)
    await Promise.all([
      notify(events, others.filter((user) => !mentions.has(String(user))), 'message', req.user.name + ' sent a message', target),
      notify(events, others.filter((user) => mentions.has(String(user))), 'mention', req.user.name + ' mentioned you', target),
    ]).catch(console.error)
    res.status(201).json(await shape(Message.findById(message.id)))
  })

  router.post('/conversations/:conversationId/forward', async (req, res) => {
    const { source, message } = parse(z.object({ source: id, message: id }), req.body)
    await conversationAccess(source, req.user.id)
    const original = await Message.findOne({ ...liveContent(), _id: message, conversation: source, deletedAt: null }).select('body')
    if (!original?.body) throw new HttpError(400, 'Choose a message with text to forward')
    const body = original.body.replace(/@\{[a-f\d]{24}\}/gi, '@member')
    const copy = await Message.create({ body, forwarded: true, author: req.user.id, conversation: req.conversation.id })
    await Conversation.updateOne({ _id: req.conversation.id }, { $set: { updatedAt: new Date() } })
    const audience = await conversationAudience(req.conversation)
    publishNew(events, req, audience, copy)
    await notify(events, audience.filter((user) => !same(user, req.user.id)), 'message',
      req.user.name + ' forwarded a message', inboxPath(req.conversation)).catch(console.error)
    res.status(201).json(await shape(Message.findById(copy.id)))
  })

  router.patch('/conversations/:conversationId/messages/:messageId', async (req, res) => {
    const input = parse(z.object({
      body: text(4000).optional(), pinned: z.boolean().optional(), emoji: z.enum(emojis).optional(), remove: z.boolean().optional(),
    }).refine((value) => Object.keys(value).length === 1), req.body)
    const filter = { ...liveContent(), _id: parse(id, req.params.messageId), conversation: req.conversation.id, deletedAt: null }
    const message = await Message.findOne(filter)
    if (!message) throw new HttpError(404, 'Message not found')
    const update = {}
    let newMentions = []
    if (input.body || input.remove) {
      if (!same(message.author, req.user.id)) throw new HttpError(403, 'Only the author may change this message')
      if (input.body) {
        const previous = mentionIds(message.body)
        newMentions = [...validateMentions(input.body, await conversationAudience(req.conversation))]
          .filter((user) => user !== req.user.id && !previous.has(user))
      }
      update.$set = input.remove ? { deletedAt: new Date(), body: '', attachments: [], pinned: false, reactions: {} } : { body: input.body, editedAt: new Date() }
    } else if (input.pinned !== undefined) update.$set = { pinned: input.pinned }
    else if (input.emoji) {
      const key = 'reactions.' + emojis.indexOf(input.emoji)
      update[includesReaction(message, emojis.indexOf(input.emoji), req.user.id) ? '$pull' : '$addToSet'] = { [key]: req.user.id }
    } else throw new HttpError(400, 'No change supplied')
    const changed = await shape(Message.findOneAndUpdate(filter, update, { returnDocument: 'after' }))
    if (!changed) throw new HttpError(404, 'Message not found')
    events.publish(await conversationAudience(req.conversation), 'message', { id: req.conversation.id, unreadChanged: Boolean(input.remove) })
    if (newMentions.length) await notify(events, newMentions, 'mention', req.user.name + ' mentioned you', inboxPath(req.conversation)).catch(console.error)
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
    const [conversations, messages, files] = await Promise.all([
      Conversation.find({ $and: [scope, { $or: [{ title: match }, { members: { $in: people.map((person) => person._id) } }] }] })
        .populate('members', cardFields).sort('-updatedAt').limit(30),
      shape(Message.find({ ...liveContent(), conversation: { $in: ids }, body: match, deletedAt: null })).sort('-createdAt').limit(30),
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
  const { pinnedBy = [], archivedBy = [], mutedBy = [], ...fields } = conversation
  return { ...fields, pinned: pinnedBy.some((id) => same(id, user)), archived: archivedBy.some((id) => same(id, user)), muted: mutedBy.some((id) => same(id, user)), unread }
}
function mentionIds(body) {
  return new Set([...body.matchAll(/@\{([a-f\d]{24})\}/gi)].map((match) => match[1].toLowerCase()))
}

function validateMentions(body, audience) {
  const mentions = mentionIds(body)
  const allowed = new Set(audience.map(String))
  if ([...mentions].some((user) => !allowed.has(user))) throw new HttpError(400, 'Mentioned people must belong to this conversation')
  return mentions
}

function publishNew(events, req, audience, message) {
  events.publish(audience, 'message', { id: req.conversation.id, author: req.user.id })
  const recipients = audience.filter((user) => !same(user, req.user.id) && !req.conversation.mutedBy.some((id) => same(id, user)))
  const mentions = mentionIds(message.body)
  const payload = {
    id: req.conversation.id, message: message.id, sender: req.user.name,
    kind: req.conversation.kind, title: req.conversation.title, at: message.createdAt,
    preview: message.body.replace(/@\{[a-f\d]{24}\}/gi, '@member').slice(0, 120),
  }
  events.publish(recipients.filter((user) => !mentions.has(String(user))), 'new-message', payload)
  events.publish(recipients.filter((user) => mentions.has(String(user))), 'new-message', { ...payload, mention: true })
}
