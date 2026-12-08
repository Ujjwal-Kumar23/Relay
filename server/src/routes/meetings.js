import { liveMeetings } from '../services/retention.js'
import { Router } from 'express'
import { z } from 'zod'
import { Conversation, Meeting, User } from '../models/index.js'
import { HttpError, id, parse, text } from '../middleware/http.js'
import { activeUsers, cardFields, channelIds, conversationAccess, conversationAudience, same } from '../services/access.js'
import { notify } from '../services/activity.js'

const input = z.object({
  title: text(120), participants: z.array(id).max(5).default([]), video: z.boolean().default(true),
  startsAt: z.iso.datetime().optional(), endsAt: z.iso.datetime().optional(),
  conversation: id.optional(), lobby: z.boolean().optional(), reminderMinutes: z.number().int().min(0).max(1440).optional(),
})

export async function meetingAccess(meetingId, userId) {
  const meeting = await Meeting.findOne({ _id: meetingId, ...liveMeetings(),
    $or: [{ participants: userId }, { channelConversation: { $ne: null } }],
  })
  if (!meeting) throw new HttpError(404, 'Meeting not found')
  if (meeting.channelConversation) await conversationAccess(meeting.channelConversation, userId)
  return meeting
}

export function meetingRoutes(events, iceServers) {
  const router = Router()
  router.get('/ice', (req, res) => res.json(typeof iceServers === 'function' ? iceServers(req.user.id) : iceServers))
  router.get('/meetings', async (req, res) => {
    const filter = { participants: req.user.id, ...liveMeetings() }
    const { from, to, upcoming, conversation } = parse(z.object({ from: z.iso.datetime().optional(), to: z.iso.datetime().optional(),
      upcoming: z.literal('true').optional(), conversation: id.optional(),
    }), req.query)
    if (conversation) {
      const room = await conversationAccess(conversation, req.user.id)
      if (room.kind !== 'channel') throw new HttpError(404, 'Channel not found')
      return res.json(await Meeting.find({ channelConversation: room.id, ...liveMeetings(), instant: true,
        startsAt: { $lte: new Date() }, endsAt: { $gt: new Date() }, cancelled: { $ne: true },
      }).select('title video endsAt').sort('-startsAt').limit(1))
    }
    if (from) filter.endsAt = { $gt: new Date(from) }
    if (to) filter.startsAt = { $lt: new Date(to) }
    if (upcoming) Object.assign(filter, { endsAt: { $gt: new Date() }, cancelled: { $ne: true } })
    const meetings = await Meeting.find(filter).populate('participants', cardFields).sort(upcoming ? 'startsAt' : '-startsAt').limit(180)
    const tagged = meetings.filter((meeting) => meeting.channelConversation)
    if (!tagged.length) return res.json(meetings)
    const allowed = new Set((await Conversation.distinct('_id', {
      _id: { $in: tagged.map((meeting) => meeting.channelConversation) },
      channel: { $in: await channelIds(req.user.id) },
    })).map(String))
    res.json(meetings.filter((meeting) => !meeting.channelConversation || allowed.has(String(meeting.channelConversation))))
  })
  router.get('/meetings/:meetingId', async (req, res) => {
    const meeting = await meetingAccess(parse(id, req.params.meetingId), req.user.id)
    res.json(await meeting.populate('participants', cardFields))
  })
  router.post('/meetings', async (req, res) => {
    const fields = await meetingFields(parse(input, req.body), req.user.id)
    const meeting = await Meeting.create({ ...fields, instant: !req.body.startsAt, owner: req.user.id })
    const others = fields.participants.filter((user) => !same(user, req.user.id))
    events.publish(fields.participants, 'meeting', { id: meeting.id, conversation: fields.channelConversation })
    if (!req.body.startsAt) events.publish(others, 'incoming-call', { id: meeting.id, title: meeting.title, caller: req.user.name, video: meeting.video, at: meeting.createdAt })
    await notify(events, others, 'meeting', req.user.name + ' invited you to ' + meeting.title, '/meetings/' + meeting.id, undefined, !req.body.startsAt).catch(console.error)
    res.status(201).json(meeting)
  })
  router.post('/meetings/:meetingId/dismiss-call', async (req, res) => {
    const meeting = await meetingAccess(parse(id, req.params.meetingId), req.user.id)
    events.publish([req.user.id], 'call-dismissed', { id: meeting.id })
    res.sendStatus(204)
  })
  router.patch('/meetings/:meetingId', async (req, res) => {
    const meeting = await meetingAccess(parse(id, req.params.meetingId), req.user.id)
    if (!same(meeting.owner, req.user.id)) throw new HttpError(403, 'Only the organizer may edit this meeting')
    if (meeting.cancelled) throw new HttpError(409, 'Meeting is cancelled')
    const previous = meeting.participants.map(String)
    const cancelled = req.body?.cancelled === true
    if (cancelled) {
      events.publish(meeting.participants, 'call-dismissed', { id: meeting.id })
      meeting.cancelled = true
      meeting.reminderAt = undefined
    } else {
      meeting.set(await meetingFields(parse(input.required({ startsAt: true, endsAt: true }), { lobby: meeting.lobby, reminderMinutes: meeting.reminderMinutes, ...req.body }), req.user.id))
      meeting.instant = false
      meeting.responses = {}
    }
    await meeting.save()
    const allowed = cancelled ? [] : meeting.participants.map(String)
    events.restrictMeeting(meeting.id, allowed)
    const audience = [...new Set([...previous, ...meeting.participants.map(String)])]
    events.publish(audience, 'meeting', { id: meeting.id, conversation: meeting.channelConversation })
    await notify(events, audience.filter((user) => !same(user, req.user.id)), 'meeting', cancelled ? meeting.title + ' was cancelled' : meeting.title + ' was updated',
      '/meetings').catch(console.error)
    res.json(meeting)
  })
  router.put('/meetings/:meetingId/rsvp', async (req, res) => {
    const meeting = await meetingAccess(parse(id, req.params.meetingId), req.user.id)
    if (meeting.cancelled) throw new HttpError(409, 'Meeting is cancelled')
    const response = parse(z.object({ response: z.enum(['accepted', 'declined', 'tentative']) }), req.body).response
    await Meeting.updateOne({ _id: meeting.id, participants: req.user.id, cancelled: { $ne: true } }, { $set: { ['responses.' + req.user.id]: response } })
    events.publish(meeting.participants, 'meeting', { id: meeting.id })
    res.sendStatus(204)
  })
  return router
}

async function meetingFields(data, owner) {
  let participants = data.participants
  let channelConversation
  if (data.conversation) {
    const conversation = await conversationAccess(data.conversation, owner)
    participants = (await conversationAudience(conversation)).map(String)
    if (conversation.kind === 'channel') channelConversation = conversation.id
  }
  if (channelConversation) {
    participants = await User.distinct('_id', { _id: { $in: participants }, disabled: false })
  } else {
    participants = await activeUsers([...participants, owner])
    if (participants.length > 6) throw new HttpError(400, 'Calls support up to six people')
  }
  const startsAt = new Date(data.startsAt ?? Date.now())
  const endsAt = new Date(data.endsAt ?? startsAt.getTime() + 60 * 60_000)
  if (endsAt <= startsAt || endsAt <= new Date()) throw new HttpError(400, 'Meeting must end after it starts and in the future')
  const reminderMinutes = data.reminderMinutes ?? 10
  return { title: data.title, video: data.video, lobby: data.lobby ?? Boolean(data.startsAt), reminderMinutes, participants, startsAt, endsAt,
    ...(channelConversation && { channelConversation }),
    reminderAt: data.startsAt ? new Date(Math.max(Date.now(), startsAt.getTime() - reminderMinutes * 60_000)) : undefined }
}
