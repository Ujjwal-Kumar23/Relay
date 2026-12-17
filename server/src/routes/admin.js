import { liveContent } from '../services/retention.js'
import { Router } from 'express'
import { z } from 'zod'
import { ActivityLog, Attachment, Channel, Conversation, Meeting, Message, Session, Team, User } from '../models/index.js'
import { HttpError, id, parse, text } from '../middleware/http.js'
import { admin, publicUser } from '../services/auth.js'
import { conversationAccess, conversationAudience, same, searchTerm, visibleHistory } from '../services/access.js'
import { audit } from '../services/activity.js'

export function adminRoutes(events) {
  const router = Router()

  router.post('/reports', async (req, res) => {
    const input = parse(z.object({ message: id, reason: text(500) }), req.body)
    const message = await Message.findOne({ ...liveContent(), _id: input.message, deletedAt: null })
    if (!message) throw new HttpError(404, 'Message not found')
    const conversation = await conversationAccess(message.conversation, req.user.id)
    const cutoff = visibleHistory(conversation, req.user.id).createdAt?.$gt
    if (cutoff && message.createdAt <= cutoff) throw new HttpError(404, 'Message not found')
    await audit(req.user.id, 'content.report', message.id, input.reason)
    res.sendStatus(201)
  })

  router.use('/admin', admin)
  router.get('/admin', async (_req, res) => {
    const totals = await Promise.all([User, Team, Channel, Message, Meeting, Attachment].map((model) => model.countDocuments()))
    const reports = await ActivityLog.countDocuments({ action: 'content.report', resolvedAt: null })
    res.json({ users: totals[0], teams: totals[1], channels: totals[2], messages: totals[3], meetings: totals[4], files: totals[5], reports })
  })
  router.get('/admin/analytics', async (_req, res) => {
    const start = new Date()
    start.setUTCHours(0, 0, 0, 0)
    start.setUTCDate(start.getUTCDate() - 6)
    const aggregate = (model, filter = {}) => model.aggregate([
      { $match: { createdAt: { $gte: start }, ...filter } },
      { $group: { _id: { $dateToString: { date: '$createdAt', format: '%Y-%m-%d' } }, count: { $sum: 1 } } },
    ])
    const [messages, registrations, meetings] = await Promise.all([
      aggregate(Message, { deletedAt: null }), aggregate(User), aggregate(Meeting),
    ])
    const days = Array.from({ length: 7 }, (_, index) => {
      const day = new Date(start.getTime() + index * 86_400_000).toISOString().slice(0, 10)
      const count = (series) => series.find((item) => item._id === day)?.count ?? 0
      return { day, messages: count(messages), registrations: count(registrations), meetings: count(meetings) }
    })
    res.json({ days })
  })
  router.get('/admin/users', async (req, res) => {
    const term = searchTerm(req.query.q)
    const filter = term ? { $or: [{ name: new RegExp(term, 'i') }, { email: new RegExp(term, 'i') }] } : {}
    const users = await User.find(filter).sort('name').limit(100)
    res.json(users.map((user) => ({ ...publicUser(user), disabled: user.disabled })))
  })
  router.patch('/admin/users/:userId', async (req, res) => {
    const target = parse(id, req.params.userId).toLowerCase()
    if (same(target, req.user.id)) throw new HttpError(400, 'You cannot change your own administrator access')
    const fields = parse(z.object({ role: z.enum(['admin', 'user']).optional(), disabled: z.boolean().optional() })
      .strict().refine((value) => Object.keys(value).length > 0), req.body)
    const user = await User.findByIdAndUpdate(target, fields, { returnDocument: 'after', runValidators: true })
    if (!user) throw new HttpError(404, 'Account not found')
    if (fields.disabled === true) {
      await Session.deleteMany({ user: target })
      events.disconnect(target)
    }
    await audit(req.user.id, 'user.update', user.id, JSON.stringify(fields))
    res.json({ ...publicUser(user), disabled: user.disabled })
  })
  router.get('/admin/teams', async (req, res) => {
    const term = searchTerm(req.query.q)
    const teams = await Team.find({ deletedAt: null, ...(term && { name: new RegExp(term, 'i') }) }).sort('name').limit(100)
    const channels = await Channel.find({ team: { $in: teams.map((team) => team.id) }, deletedAt: null }).select('name team private')
    res.json(teams.map((team) => ({ _id: team.id, name: team.name, members: team.members.length,
      channels: channels.filter((channel) => same(channel.team, team.id)) })))
  })
  router.patch('/admin/teams/:teamId', async (req, res) => {
    const fields = parse(z.object({ name: text(100) }), req.body)
    const team = await Team.findOneAndUpdate({ _id: parse(id, req.params.teamId), deletedAt: null }, fields, { returnDocument: 'after' })
    if (!team) throw new HttpError(404, 'Team not found')
    events.publish(team.members.map((member) => member.user), 'team', { id: team.id })
    await audit(req.user.id, 'admin.team.rename', team.id, fields.name)
    res.sendStatus(204)
  })
  router.patch('/admin/channels/:channelId', async (req, res) => {
    const fields = parse(z.object({ name: text(100) }), req.body)
    if (/^general$/i.test(fields.name)) throw new HttpError(409, 'General is the team’s default channel')
    const channel = await Channel.findOneAndUpdate({ _id: parse(id, req.params.channelId), deletedAt: null,
      name: { $not: /^general$/i },
    }, fields, { returnDocument: 'after' })
    if (!channel) throw new HttpError(404, 'Channel not found')
    await Conversation.updateOne({ channel: channel.id }, { title: channel.name })
    const team = await Team.findById(channel.team)
    if (team) events.publish(team.members.map((member) => member.user), 'team', { id: team.id })
    await audit(req.user.id, 'admin.channel.rename', channel.id, fields.name)
    res.sendStatus(204)
  })
  router.get('/admin/audit', async (req, res) => {
    const reports = req.query.reports === 'true'
    const entries = await ActivityLog.find(reports ? { action: 'content.report', resolvedAt: null } : { action: { $ne: 'content.report' } })
      .populate('actor', 'name').sort('-createdAt').limit(100)
    if (!reports) return res.json(entries)
    const messages = await Message.find({ ...liveContent(), _id: { $in: entries.map((entry) => entry.target) } }).select('body deletedAt')
    res.json(entries.map((entry) => ({ ...entry.toJSON(), message: messages.find((message) => same(message.id, entry.target)) })))
  })
  router.patch('/admin/reports/:reportId', async (req, res) => {
    const { remove } = parse(z.object({ remove: z.boolean() }), req.body)
    const report = await ActivityLog.findOne({ _id: parse(id, req.params.reportId), action: 'content.report', resolvedAt: null })
    if (!report) throw new HttpError(404, 'Report not found')
    if (remove) {
      const message = await Message.findByIdAndUpdate(report.target, {
        $set: { deletedAt: new Date(), body: '', attachments: [], pinned: false, reactions: {} },
        $unset: { klipyId: 1 },
      })
      const conversation = message && await Conversation.findById(message.conversation)
      if (conversation) events.publish(await conversationAudience(conversation), 'message', { id: conversation.id })
    }
    await ActivityLog.updateOne({ _id: report.id, resolvedAt: null }, { resolvedAt: new Date() })
    await audit(req.user.id, remove ? 'content.remove' : 'content.dismiss', report.target, report.id)
    res.sendStatus(204)
  })
  return router
}
