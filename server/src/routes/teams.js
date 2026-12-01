import { Router } from 'express'
import { z } from 'zod'
import { Channel, Conversation, Invitation, Team } from '../models/index.js'
import { HttpError, id, parse, text } from '../middleware/http.js'
import { activeUsers, cardFields, includes, same, teamAccess } from '../services/access.js'
import { audit, notify } from '../services/activity.js'

const managers = ['owner', 'admin']
const teamInput = z.object({ name: text(100), description: z.string().trim().max(500).default('') })
const channelInput = z.object({ name: text(100), private: z.boolean().default(false), members: z.array(id).max(100).default([]) })

export function teamRoutes(events) {
  const router = Router()
  router.get('/teams', async (req, res) => res.json(await Team.find({ 'members.user': req.user.id }).sort('name')))
  router.post('/teams', async (req, res) => {
    const input = parse(teamInput, req.body)
    const team = await Team.create({ ...input, owner: req.user.id, members: [{ user: req.user.id, role: 'owner' }] })
    await audit(req.user.id, 'team.create', team.id)
    res.status(201).json(team)
  })
  router.get('/invitations', async (req, res) => {
    res.json(await Invitation.find({ user: req.user.id, status: 'pending' }).populate('team', 'name').limit(100))
  })
  router.put('/invitations/:invitationId', async (req, res) => {
    const input = parse(z.object({ status: z.enum(['accepted', 'declined']) }), req.body)
    const filter = { _id: parse(id, req.params.invitationId), user: req.user.id, status: 'pending' }
    const invitation = await Invitation.findOneAndUpdate(filter, { status: input.status }, { returnDocument: 'after' })
    if (!invitation) throw new HttpError(404, 'Invitation not found')
    if (input.status === 'accepted') {
      try {
        await Team.updateOne({ _id: invitation.team, 'members.user': { $ne: req.user.id } }, {
          $push: { members: { user: req.user.id, role: 'member' } },
        })
      } catch (error) {
        await Invitation.updateOne({ _id: invitation.id, status: 'accepted' }, { status: 'pending' })
        throw error
      }
    }
    events.publish([req.user.id], 'team', { id: String(invitation.team) })
    res.sendStatus(204)
  })
  router.param('teamId', async (req, _res, next, value) => {
    Object.assign(req, await teamAccess(parse(id, value), req.user.id))
    next()
  })

  router.get('/teams/:teamId', async (req, res) => {
    const channels = await Channel.find({ team: req.team.id, $or: [{ private: false }, { members: req.user.id }] }).sort('name')
    const data = await Promise.all(channels.map(async (channel) => {
      const conversation = await Conversation.findOneAndUpdate({ channel: channel.id }, {
        $set: { title: channel.name }, $setOnInsert: { kind: 'channel', creator: req.team.owner },
      }, { upsert: true, returnDocument: 'after', timestamps: false })
      return { ...channel.toJSON(), conversation: conversation.id }
    }))
    await req.team.populate('members.user', cardFields)
    res.json({ team: req.team, role: req.role, channels: data })
  })

  router.patch('/teams/:teamId', requireManager, async (req, res) => {
    req.team.set(parse(teamInput, req.body))
    await req.team.save()
    await audit(req.user.id, 'team.update', req.team.id)
    res.json(req.team)
  })

  router.post('/teams/:teamId/channels', requireManager, async (req, res) => {
    const input = parse(channelInput, req.body)
    const members = input.private ? privateMembers(req, input.members) : []
    const channel = await Channel.create({ ...input, members, team: req.team.id })
    await Conversation.create({ title: channel.name, kind: 'channel', channel: channel.id, creator: req.user.id })
    await audit(req.user.id, 'channel.create', channel.id)
    events.publish(input.private ? members : req.team.members.map((member) => member.user), 'team', { id: req.team.id })
    res.status(201).json(channel)
  })

  router.patch('/teams/:teamId/channels/:channelId', requireManager, async (req, res) => {
    const input = parse(channelInput, req.body)
    const channel = await Channel.findOne({ _id: parse(id, req.params.channelId), team: req.team.id,
      $or: [{ private: false }, { members: req.user.id }] })
    if (!channel) throw new HttpError(404, 'Channel not found')
    channel.set({ ...input, members: input.private ? privateMembers(req, input.members) : [] })
    await channel.save()
    await Conversation.updateOne({ channel: channel.id }, { title: channel.name })
    await audit(req.user.id, 'channel.update', channel.id)
    events.publish(req.team.members.map((member) => member.user), 'team', { id: req.team.id })
    res.json(channel)
  })

  router.post('/teams/:teamId/invitations', requireManager, async (req, res) => {
    const input = parse(z.object({ user: id }), req.body)
    const [user] = await activeUsers([input.user])
    if (req.team.members.some((member) => same(member.user, user))) throw new HttpError(409, 'This person already belongs to the team')
    const invitation = await Invitation.findOneAndUpdate({ team: req.team.id, user }, {
      status: 'pending', sender: req.user.id,
    }, { upsert: true, returnDocument: 'after' })
    await notify(events, [user], 'team', 'Invitation to join ' + req.team.name, '/teams')
    events.publish([user], 'team', { id: req.team.id })
    res.status(201).json(invitation)
  })

  router.put('/teams/:teamId/members/:userId', async (req, res) => {
    if (req.role !== 'owner') throw new HttpError(403, 'Only the owner can change team roles')
    const user = parse(id, req.params.userId)
    const input = parse(z.object({ role: z.enum(['admin', 'member']) }), req.body)
    const result = await Team.updateOne({ _id: req.team.id, members: { $elemMatch: { user, role: { $ne: 'owner' } } } }, {
      $set: { 'members.$.role': input.role },
    })
    if (!result.matchedCount) throw new HttpError(404, 'Member not found')
    await audit(req.user.id, 'team.role', req.team.id, user + ' → ' + input.role)
    events.publish([user], 'team', { id: req.team.id })
    res.sendStatus(204)
  })

  router.delete('/teams/:teamId/members/:userId', requireManager, async (req, res) => {
    const user = parse(id, req.params.userId)
    const roles = req.role === 'owner' ? ['admin', 'member'] : ['member']
    const result = await Team.updateOne({ _id: req.team.id, members: { $elemMatch: { user, role: { $in: roles } } } }, {
      $pull: { members: { user, role: { $in: roles } } },
    })
    if (!result.modifiedCount) throw new HttpError(403, 'This member cannot be removed')
    await Channel.updateMany({ team: req.team.id }, { $pull: { members: user } })
    await Invitation.deleteOne({ team: req.team.id, user })
    await audit(req.user.id, 'team.remove', req.team.id, user)
    events.publish([...req.team.members.map((member) => member.user), user], 'team', { id: req.team.id })
    res.sendStatus(204)
  })
  return router
}

function requireManager(req, _res, next) {
  if (!managers.includes(req.role)) throw new HttpError(403, 'Team management permission required')
  next()
}

function privateMembers(req, values) {
  const members = [...new Set([...values.map((value) => value.toLowerCase()), req.user.id])]
  const roster = req.team.members.map((member) => member.user)
  if (members.some((user) => !includes(roster, user))) throw new HttpError(400, 'Choose people from this team')
  return members
}
