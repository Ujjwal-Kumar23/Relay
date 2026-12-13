import { meetingControls } from './meetingControls.js'
import { z } from 'zod'
import { Meeting } from '../models/index.js'
import { id } from '../middleware/http.js'
import { meetingAccess } from '../routes/meetings.js'

const interaction = z.discriminatedUnion('type', [
  z.object({ type: z.literal('status'), camera: z.boolean(), muted: z.boolean(), sharing: z.boolean(), hand: z.boolean() }),
  z.object({ type: z.literal('chat'), text: z.string().trim().min(1).max(1500) }),
  z.object({ type: z.literal('reaction'), emoji: z.enum(['👍', '❤️', '😂', '👏', '🎉']) }),
])

const packet = z.object({
  target: z.string().max(40),
  description: z.object({ type: z.enum(['offer', 'answer']), sdp: z.string().max(40_000) }).optional(),
  candidate: z.object({
    candidate: z.string().max(4096), sdpMid: z.string().nullable().optional(),
    sdpMLineIndex: z.number().nullable().optional(), usernameFragment: z.string().nullable().optional(),
  }).optional(),
}).refine((value) => Boolean(value.description) !== Boolean(value.candidate))

export function meetingSignaling(io) {
  const room = (id) => 'meeting:' + id
  const peer = (socket) => ({ id: socket.id, user: socket.data.user, name: socket.data.name, ...socket.data.media })
  const active = new Map()
  const controls = meetingControls({ io, active, leave, room })

  function leave(socket) {
    const meeting = socket.data.meeting
    if (!meeting) return
    controls.membershipChanged(meeting)
    socket.data.media = null
    socket.data.meeting = null
    socket.data.host = false
    clearTimeout(socket.data.meetingTimer)
    active.get(meeting)?.delete(socket.id)
    if (!active.get(meeting)?.size) active.delete(meeting)
    socket.leave(room(meeting))
    io.to(room(meeting)).emit('meeting:peer-left', { id: socket.id })
  }

  return {
    restrict(meeting, allowed) {
      controls.restrict(meeting, allowed)
      for (const socket of active.get(meeting)?.values() ?? []) {
        if (allowed.includes(socket.data.user)) continue
        leave(socket)
        socket.emit('meeting:ended')
      }
    },
    register(socket) {
      controls.register(socket)
      let count = 0, start = 0, generation = 0
      socket.on('meeting:interaction', (input) => {
        const meeting = socket.data.meeting
        if (!active.get(meeting)?.has(socket.id)) return
        const now = Date.now()
        if (now - start >= 2000) { start = now; count = 0 }
        const event = interaction.safeParse(input)
        if (!event.success || ++count > 30) return
        if (event.data.type === 'status') {
          socket.data.media = event.data
          socket.to(room(meeting)).emit('meeting:status', peer(socket))
        } else {
          io.to(room(meeting)).emit('meeting:interaction', { ...event.data, from: peer(socket), at: now })
        }
      })
      socket.on('meeting:join', async (value, ack) => {
        if (typeof ack !== 'function') return
        if (!id.safeParse(value).success) return ack({ error: 'Invalid meeting' })
        if (socket.data.joining) return ack({ error: 'A meeting is already opening' })
        socket.data.joining = true
        const attempt = generation
        try {
          const meeting = await meetingAccess(value, socket.data.user)
          if (meeting.cancelled || meeting.endsAt <= new Date() || new Date(meeting.startsAt.getTime() - 15 * 60_000) > new Date()) {
            return ack({ error: 'Meeting is not open' })
          }
          if (meeting.removed?.some((user) => String(user) === socket.data.user)) return ack({ error: 'The organizer removed you from the call' })
          if (!socket.connected || attempt !== generation) return
          leave(socket)
          const host = String(meeting.owner) === socket.data.user
          if (meeting.lobby && !host && socket.data.admittedMeeting !== meeting.id) {
            controls.wait(socket, meeting.id)
            return ack({ waiting: true })
          }
          socket.data.admittedMeeting = null
          controls.cancelWaiting(socket)
          const members = active.get(meeting.id) ?? new Map()
          if (members.size >= 6) return ack({ error: 'Meeting is full' })
          if ([...members.values()].some((other) => other.data.user === socket.data.user)) return ack({ error: 'You already joined from another tab' })
          const peers = [...members.values()].map(peer)
          controls.membershipChanged(meeting.id)
          socket.data.host = host
          members.set(socket.id, socket)
          active.set(meeting.id, members)
          socket.data.meeting = meeting.id
          socket.join(room(meeting.id))
          socket.data.meetingTimer = setTimeout(() => {
            leave(socket)
            socket.emit('meeting:ended')
          }, Math.min(2_147_483_647, meeting.endsAt.getTime() - Date.now()))
          await Meeting.updateOne({ _id: meeting.id }, { $addToSet: { joined: socket.data.user } })
          if (socket.data.meeting !== meeting.id) return ack({ error: 'Meeting is unavailable' })
          io.to('user:' + socket.data.user).emit('call-dismissed', { id: meeting.id })
          ack({ peers })
          controls.afterJoin(meeting.id)
          socket.to(room(meeting.id)).emit('meeting:peer-joined', peer(socket))
        } catch (error) {
          leave(socket)
          ack({ error: error.status === 404 ? 'Meeting not found' : 'Unable to join the meeting' })
        } finally {
          socket.data.joining = false
        }
      })

      socket.on('meeting:signal', (data) => {
        const parsed = packet.safeParse(data)
        const meeting = socket.data.meeting
        if (!parsed.success || !meeting) return
        const { target, ...payload } = parsed.data
        const recipient = active.get(meeting)?.get(target)
        if (recipient && recipient !== socket) recipient.emit('meeting:signal', { ...payload, from: peer(socket) })
      })
      const exit = () => { generation++; controls.cancelWaiting(socket); socket.data.admittedMeeting = null; leave(socket) }
      socket.on('meeting:leave', exit)
      socket.on('disconnecting', exit)
    },
  }
}
