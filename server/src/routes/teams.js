import { Router } from 'express'
import multer from 'multer'
import { Types } from 'mongoose'
import { z } from 'zod'
import { Channel, Conversation, Invitation, Team } from '../models/index.js'
import { HttpError, id, parse, text } from '../middleware/http.js'
import { activeUsers, cardFields, includes, same, teamAccess } from '../services/access.js'
import { audit, notify } from '../services/activity.js'
import { detectImage } from '../services/images.js'

const managers = ['owner', 'admin']
const teamInput = z.object({ name: text(100), description: z.string().trim().max(500).default('') })
const membersInput = z.object({ members: z.array(id).max(100).default([]) })
const pictureUpload = multer({ limits: { files: 1, fields: 1, fileSize: 1024 * 1024 } }).single('avatar')
const upload = (req, res, next) => pictureUpload(req, res, (error) =>
  next(error?.code === 'LIMIT_FILE_SIZE' ? new HttpError(413, 'Choose a team picture up to 1 MB') : error))
const channelInput = z.object({ name: text(100), private: z.boolean().default(false), members: z.array(id).max(100).default([]) })

export function teamRoutes(events) {
  const router = Router()
  router.get('/teams', async (req, res) => res.json(await Team.find({ deletedAt: null, 'members.user': req.user.id }).sort('name')))
  router.post('/teams', upload, async (req, res) => {
    const input = teamFields(req)
    const roster = await newMembers(req, parse(membersInput, input).members)
    const team = new Team({ ...parse(teamInput, input), owner: req.user.id,
      members: [{ user: req.user.id, role: 'owner' }, ...roster] })
    team.set(await avatarFields(req, team.id))
    await team.save()
    await audit(req.user.id, 'team.create', team.id)
    publishTeam(events, team)
    res.status(201).json(publicTeam(team))
  })
  router.get('/invitations', async (req, res) => {
    const pending = await Invitation.find({ user: req.user.id, status: 'pending' })
      .populate({ path: 'team', select: 'name', match: { deletedAt: null } }).limit(100)
    res.json(pending.filter((invitation) => invitation.team))
  })
  router.put('/invitations/:invitationId', async (req, res) => {
    const input = parse(z.object({ status: z.enum(['accepted', 'declined']) }), req.body)
    const filter = { _id: parse(id, req.params.invitationId), user: req.user.id, status: 'pending' }
    const invitation = await Invitation.findOneAndUpdate(filter, { status: input.status }, { returnDocument: 'after' })
    if (!invitation) throw new HttpError(404, 'Invitation not found')
    if (input.status === 'accepted') {
      try {
        await Team.updateOne({ _id: invitation.team, deletedAt: null, 'members.user': { $ne: req.user.id } }, {
          $push: { members: { user: req.user.id, role: 'member' } },
        })
        const team = await Team.findOne({ _id: invitation.team, deletedAt: null })
        if (team) publishTeam(events, team)
      } catch (error) {
        await Invitation.updateOne({ _id: invitation.id, status: 'accepted' }, { status: 'pending' })
        throw error
      }
    }
    events.publish([req.user.id], 'team', { id: String(invitation.team), invitationsChanged: true })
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

  router.get('/teams/:teamId/avatar', async (req, res) => {
    const team = await Team.findOne({ _id: req.team.id, deletedAt: null }).select('+avatarData +avatarMime')
    if (!team?.avatarData) throw new HttpError(404, 'Team picture not found')
    res.type(team.avatarMime).send(team.avatarData)
  })

  router.patch('/teams/:teamId', requireOwner, upload, async (req, res) => {
    const team = await Team.findOneAndUpdate(ownerScope(req), { $set: {
      ...parse(teamInput, teamFields(req)), ...await avatarFields(req, req.team.id),
    } }, { returnDocument: 'after' })
    if (!team) throw new HttpError(404, 'Team not found')
    await audit(req.user.id, 'team.update', team.id)
    publishTeam(events, team)
    res.json(publicTeam(team))
  })

  router.post('/teams/:teamId/members', requireOwner, async (req, res) => {
    const roster = await newMembers(req, parse(membersInput, req.body).members)
    const team = await Team.findOneAndUpdate(ownerScope(req), [{ $set: {
      members: { $concatArrays: ['$members', { $filter: {
        input: roster, as: 'person', cond: { $not: [{ $in: ['$$person.user', '$members.user'] }] },
      } }] },
    } }], { returnDocument: 'after', updatePipeline: true })
    if (!team) throw new HttpError(404, 'Team not found')
    await Invitation.deleteMany({ team: team.id, user: { $in: roster.map((member) => member.user) }, status: 'pending' })
    await audit(req.user.id, 'team.add', team.id)
    publishTeam(events, team, { invitationsChanged: true })
    res.json(team)
  })

  router.delete('/teams/:teamId/membership', async (req, res) => {
    if (req.role === 'owner') throw new HttpError(403, 'The owner cannot leave their team')
    await removeMember(req, events, req.user.id, ['admin', 'member'])
    res.sendStatus(204)
  })

  router.delete('/teams/:teamId', requireOwner, async (req, res) => {
    const team = await Team.findOneAndUpdate(ownerScope(req), { $set: { deletedAt: new Date() } })
    if (!team) throw new HttpError(404, 'Team not found')
    publishTeam(events, team, { removed: true })
    await publishChannelRemoval(events, team)
    const invitees = await Invitation.distinct('user', { team: team.id, status: 'pending' })
    events.publish(invitees, 'team', { id: team.id, invitationsChanged: true })
    await audit(req.user.id, 'team.delete', team.id)
    res.sendStatus(204)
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
    await notify(events, [user], 'team', 'Invitation to join ' + req.team.name, '/teams?invitation=' + req.team.id)
    events.publish([user], 'team', { id: req.team.id, invitationsChanged: true })
    res.status(201).json(invitation)
  })

  router.put('/teams/:teamId/members/:userId', async (req, res) => {
    if (req.role !== 'owner') throw new HttpError(403, 'Only the owner can change team roles')
    const user = parse(id, req.params.userId)
    const input = parse(z.object({ role: z.enum(['admin', 'member']) }), req.body)
    const result = await Team.updateOne({ ...ownerScope(req), members: { $elemMatch: { user, role: { $ne: 'owner' } } } }, {
      $set: { 'members.$.role': input.role },
    })
    if (!result.matchedCount) throw new HttpError(404, 'Member not found')
    await audit(req.user.id, 'team.role', req.team.id, user + ' → ' + input.role)
    publishTeam(events, req.team)
    res.sendStatus(204)
  })

  router.delete('/teams/:teamId/members/:userId', requireManager, async (req, res) => {
    const user = parse(id, req.params.userId)
    const roles = req.role === 'owner' ? ['admin', 'member'] : ['member']
    await removeMember(req, events, user, roles)
    res.sendStatus(204)
  })
  return router
}

function requireOwner(req, _res, next) {
  if (req.role !== 'owner') throw new HttpError(403, 'Only the owner can manage this team')
  next()
}

const ownerScope = (req) => ({ _id: req.team.id, owner: req.user.id, deletedAt: null })

function teamFields(req) {
  if (!req.is('multipart/form-data')) return req.body
  try { return JSON.parse(req.body.team) }
  catch { throw new HttpError(400, 'Team details are required') }
}

async function avatarFields(req, team) {
  if (!req.file) return {}
  return { avatar: '/teams/' + team + '/avatar?v=' + Date.now(), avatarData: req.file.buffer, avatarMime: await detectImage(req.file.buffer) }
}

async function newMembers(req, values) {
  const ids = await activeUsers(values.filter((value) => !same(value.toLowerCase(), req.user.id)))
  return ids.map((id) => ({ user: new Types.ObjectId(id), role: 'member' }))
}

function publicTeam(team) {
  const data = team.toJSON()
  delete data.avatarData
  delete data.avatarMime
  return data
}

function publishTeam(events, team, fields = {}) {
  events.publish(team.members.map((member) => member.user), 'team', { id: team.id, ...fields })
}

async function publishChannelRemoval(events, team, user) {
  const channels = await Channel.find({ team: team.id }).select('private members').lean()
  const rooms = await Conversation.find({ kind: 'channel', channel: { $in: channels.map(({ _id }) => _id) } }).select('channel').lean()
  const targets = new Map(channels.map((channel) => [String(channel._id), channel]))
  const audience = user ? [user] : team.members.map((member) => member.user)
  for (const room of rooms) {
    const channel = targets.get(String(room.channel))
    events.publish(audience.filter((id) => !channel.private || includes(channel.members, id)), 'conversation', { id: String(room._id), removed: true })
  }
}

async function removeMember(req, events, user, roles) {
  const actor = same(user, req.user.id) ? {} : { $and: [{ members: { $elemMatch: { user: req.user.id, role: req.role } } }] }
  const team = await Team.findOneAndUpdate({ _id: req.team.id, deletedAt: null, ...actor, members: { $elemMatch: { user, role: { $in: roles } } } }, {
    $pull: { members: { user, role: { $in: roles } } },
  })
  if (!team) throw new HttpError(403, 'This member cannot be removed')
  await publishChannelRemoval(events, team, user)
  await Channel.updateMany({ team: team.id }, { $pull: { members: user } })
  await Invitation.deleteOne({ team: team.id, user })
  await audit(req.user.id, 'team.remove', team.id, user)
  events.publish(team.members.map((member) => member.user).filter((id) => !same(id, user)), 'team', { id: team.id })
  events.publish([user], 'team', { id: team.id, removed: true })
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
