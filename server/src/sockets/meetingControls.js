import { Meeting } from '../models/index.js'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'

const actionSchema = z.object({
  action: z.enum(['admit', 'deny', 'remove', 'mute', 'request-recording', 'stop-recording', 'consent']),
  target: z.string().max(40).optional(), round: z.uuid().optional(), consent: z.boolean().optional(),
})

export function meetingControls({ io, active, leave, room }) {
  const waiting = new Map()
  const rounds = new Map()
  const organizer = (meeting) => [...(active.get(meeting)?.values() ?? [])].find((socket) => socket.data.host)
  const lobby = (meeting) => {
    organizer(meeting)?.emit('meeting:lobby', [...waiting.values()].filter((entry) => entry.meeting === meeting)
      .map(({ socket }) => ({ id: socket.id, name: socket.data.name })))
  }

  function stop(meeting) {
    const round = rounds.get(meeting)
    if (!round) return
    clearTimeout(round.timer)
    rounds.delete(meeting)
    io.to(room(meeting)).emit('meeting:recording', { state: 'stopped', round: round.id })
  }

  function cancelWaiting(socket, reason) {
    const entry = waiting.get(socket.id)
    if (!entry) return
    clearTimeout(entry.timer)
    waiting.delete(socket.id)
    if (reason) socket.emit('meeting:ended', reason)
    lobby(entry.meeting)
  }

  return {
    wait(socket, meeting) {
      cancelWaiting(socket)
      const timer = setTimeout(() => cancelWaiting(socket, 'Lobby request expired'), 120_000)
      waiting.set(socket.id, { socket, meeting, timer })
      lobby(meeting)
    },
    afterJoin: lobby,
    membershipChanged: stop,
    cancelWaiting,
    restrict(meeting, allowed) {
      for (const entry of waiting.values()) {
        if (entry.meeting === meeting && !allowed.includes(entry.socket.data.user)) cancelWaiting(entry.socket, 'Meeting access ended')
      }
    },
    register(socket) {
      socket.on('meeting:control', async (data, ack) => {
        if (typeof ack !== 'function') return
        const parsed = actionSchema.safeParse(data)
        const meeting = socket.data.meeting
        if (!parsed.success || !meeting) return ack({ error: 'Meeting control is unavailable' })
        const { action, target, round: requestRound, consent } = parsed.data
        const round = rounds.get(meeting)
        if (action === 'consent') {
          if (!round || round.id !== requestRound || typeof consent !== 'boolean' || (consent && !round.pending.has(socket.id))) return ack({ error: 'Recording request expired' })
          if (consent !== true) {
            stop(meeting)
            return ack({})
          }
          round.pending.delete(socket.id)
          if (!round.pending.size) {
            clearTimeout(round.timer)
            io.to(room(meeting)).emit('meeting:recording', { state: 'approved', round: round.id })
          }
          return ack({})
        }
        if (!socket.data.host) return ack({ error: 'Organizer access required' })
        if (action === 'request-recording') {
          if (round) return ack({ error: 'Recording is already requested' })
          const pending = new Set(active.get(meeting).keys())
          const next = { id: randomUUID(), pending, timer: setTimeout(() => stop(meeting), 30_000) }
          rounds.set(meeting, next)
          io.to(room(meeting)).emit('meeting:recording', { state: 'requested', round: next.id })
          return ack({})
        }
        if (action === 'stop-recording') {
          stop(meeting)
          return ack({})
        }
        if (action === 'admit' || action === 'deny') {
          const entry = waiting.get(target)
          if (entry?.meeting !== meeting) return ack({ error: 'Lobby request is unavailable' })
          cancelWaiting(entry.socket, action === 'deny' ? 'The organizer declined your lobby request' : undefined)
          if (action === 'admit') {
            entry.socket.data.admittedMeeting = meeting
            entry.socket.emit('meeting:admitted')
          }
          return ack({})
        }
        const participant = active.get(meeting)?.get(target)
        if (!participant || participant === socket) return ack({ error: 'Participant is unavailable' })
        if (action === 'remove') {
          try {
            await Meeting.updateOne({ _id: meeting }, { $addToSet: { removed: participant.data.user } })
          } catch {
            return ack({ error: 'The participant could not be removed' })
          }
          participant.data.admittedMeeting = null
          leave(participant)
          participant.emit('meeting:ended', 'The organizer removed you from the call')
        } else if (action === 'mute') participant.emit('meeting:mute')
        ack({})
      })
    },
  }
}
