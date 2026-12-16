import { meetingSignaling } from './meetings.js'
import { Server } from 'socket.io'
import { conversationAccess, conversationAudience } from '../services/access.js'
import { id } from '../middleware/http.js'
import { User } from '../models/index.js'

const room = (user) => 'user:' + user

export function createRealtime({ auth, origin }) {
  let io
  let meetings
  const presence = new Map()
  const pendingLastSeen = new Map()
  const writes = new Set()
  const hidden = new Set()
  const visible = (id) => presence.has(id) && !hidden.has(id)
  function profileChanged(account, keys) {
    if (!keys.some(key => ['status', 'workLocation', 'statusMessage', 'name', 'avatar'].includes(key))) {
      io?.to(room(account.id)).emit('account:changed')
      return
    }
    const user = account.id
    // A concurrent location or message save must never restore visible presence.
    if (keys.includes('status')) {
      const before = visible(user)
      if (presence.has(user) && account.status === 'Appear offline') hidden.add(user)
      else hidden.delete(user)
      if (before !== visible(user)) io?.emit('presence', { user, online: visible(user) })
    }
    io?.emit('profile:changed', user)
  }
  async function expire() {
    for (const [key, value] of Object.entries({ status: 'Available', statusMessage: '', workLocation: '' })) {
      const until = key + 'Until'
      const filter = { [until]: { $lte: new Date() } }
      for (const { _id } of await User.find(filter).select('_id')) {
        const account = await User.findOneAndUpdate({ _id, ...filter }, { [key]: value, [until]: null }, { returnDocument: 'after' })
        if (account) profileChanged(account, [key])
      }
    }
  }
  const events = {
    profileChanged, expire,
    drainPresence: () => Promise.allSettled([...writes]),
    online: (user) => visible(String(user)),
    publish(users, event, payload) {
      if (users.length) io?.to(users.map(room)).emit(event, payload)
    },
    reconcileRetention(cutoff) { io?.emit('retention', cutoff) },
    restrictMeeting(id, users) { meetings?.restrict(id, users) },
    disconnect(user, session) { io?.in(session ? 'session:' + session : room(user)).disconnectSockets(true) },
    attach(server) {
      io = new Server(server, {
        cors: { origin },
        allowRequest: (request, callback) => callback(null, origin ? (!request.headers.origin || request.headers.origin === origin) : true),
        maxHttpBufferSize: 48_000,
      })
      const sweep = () => expire().catch(error => console.error('Profile expiry failed', error.name))
      sweep()
      const timer = setInterval(sweep, 5000)
      server.once('close', () => clearInterval(timer))
      meetings = meetingSignaling(io)
      io.use(async (socket, next) => {
        try {
          const session = await auth.authenticate(socket.handshake.auth.token)
          socket.data.session = session.session.id
          socket.data.name = session.user.name
          socket.data.user = session.user.id
          socket.data.hidden = session.user.status === 'Appear offline'
          socket.data.expiresAt = session.session.expiresAt.getTime()
          next()
        } catch {
          next(new Error('Sign in to connect'))
        }
      })
      io.on('connection', (socket) => {
        const user = socket.data.user
        socket.join([room(user), 'session:' + socket.data.session])
        const count = presence.get(user) ?? 0
        if (!count && socket.data.hidden) hidden.add(user)
        presence.set(user, count + 1)
        pendingLastSeen.delete(user)
        socket.emit('presence:snapshot', [...presence.keys()].filter(visible))
        if (!count && visible(user)) io.emit('presence', { user, online: true })
        const expiry = setTimeout(() => socket.disconnect(true), Math.max(0, socket.data.expiresAt - Date.now()))
        socket.use(async (_packet, next) => {
          try {
            await auth.authenticate(socket.handshake.auth.token)
            next()
          } catch {
            socket.disconnect(true)
          }
        })
        meetings.register(socket)
        let lastTyping = 0
        let typing = null
        let typingTimeout
        let sequence = 0
        const stopTyping = () => {
          sequence++
          clearTimeout(typingTimeout)
          if (!typing) return
          events.publish(typing.audience, 'typing', { id: typing.id, user, source: socket.id, active: false })
          typing = null
        }
        socket.on('typing:stop', stopTyping)
        socket.on('typing', async (conversationId) => {
          if (!id.safeParse(conversationId).success || Date.now() - lastTyping < 700) return
          lastTyping = Date.now()
          const request = ++sequence
          try {
            const conversation = await conversationAccess(conversationId, user)
            const audience = (await conversationAudience(conversation)).filter((member) => String(member) !== user)
            if (!visible(user) || !socket.connected || request !== sequence) return
            if (typing?.id && typing.id !== conversation.id) stopTyping()
            clearTimeout(typingTimeout)
            typing = { audience, id: conversation.id }
            events.publish(audience, 'typing', { id: conversation.id, user, source: socket.id, active: true })
            typingTimeout = setTimeout(stopTyping, 2200)
          } catch { /* Ignore inaccessible conversations. */ }
        })
        socket.on('disconnect', async () => {
          clearTimeout(expiry)
          stopTyping()
          const remaining = (presence.get(user) ?? 1) - 1
          if (remaining) presence.set(user, remaining)
          else {
            presence.delete(user)
            if (hidden.delete(user)) return
            const lastSeenAt = new Date()
            pendingLastSeen.set(user, lastSeenAt)
            const write = User.updateOne({ _id: user }, { $max: { lastSeenAt } }, { timestamps: false }).exec()
            writes.add(write)
            try {
              await write
            } catch (error) {
              console.error('Last seen update failed:', error.code ?? error.name)
            } finally {
              writes.delete(write)
            }
            // Reconnection may have made this account online while MongoDB was writing.
            if (pendingLastSeen.get(user) === lastSeenAt) {
              pendingLastSeen.delete(user)
              io.emit('presence', { user, online: false })
            }
          }
        })
      })
      return io
    },
  }
  return events
}
