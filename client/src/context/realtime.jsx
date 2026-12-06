import { createContext, useContext, useEffect, useEffectEvent, useState } from 'react'
import { io } from 'socket.io-client'
import { getToken, origin } from '../services/api.js'

const Realtime = createContext(null)
export const useSocket = () => useContext(Realtime)?.socket
export const useConnection = () => useContext(Realtime)
export function usePresence(user) {
  const live = useConnection()
  return live?.state === 'connected' && live.presence ? live.presence.has(String(user)) : null
}

export function RealtimeProvider({ children }) {
  const [presence, setPresence] = useState(null)
  const [socket, setSocket] = useState(null)
  const [state, setState] = useState('connecting')
  useEffect(() => {
    const connection = io(origin || undefined, {
      autoConnect: false,
      auth: (callback) => callback({ token: getToken() }),
    })
    const update = () => setState(!navigator.onLine ? 'offline' : connection.connected ? 'connected' : 'reconnecting')
    const online = () => { update(); connection.connect() }
    const failed = () => setState(!navigator.onLine ? 'offline' : connection.active ? 'reconnecting' : 'unavailable')
    const snapshot = (users) => setPresence(new Set(users))
    const presenceChanged = ({ user, online }) => setPresence((previous) => {
      if (!previous) return previous
      const next = new Set(previous)
      if (online) next.add(user)
      else next.delete(user)
      return next
    })
    connection.on('presence:snapshot', snapshot)
    connection.on('presence', presenceChanged)
    connection.on('connect', update)
    connection.on('disconnect', failed)
    connection.on('connect_error', failed)
    window.addEventListener('online', online)
    window.addEventListener('offline', update)
    setSocket(connection)
    if (navigator.onLine) connection.connect()
    else update()
    return () => {
      window.removeEventListener('online', online)
      window.removeEventListener('offline', update)
      connection.off('presence:snapshot', snapshot)
      connection.off('presence', presenceChanged)
      connection.off('connect', update)
      connection.off('disconnect', failed)
      connection.off('connect_error', failed)
      connection.disconnect()
    }
  }, [])
  return <Realtime.Provider value={{ socket, state, presence, reconnect: () => socket?.connect() }}>{children}</Realtime.Provider>
}

export function useEvent(event, listener) {
  const socket = useSocket()
  const receive = useEffectEvent(listener)
  useEffect(() => {
    if (!socket) return
    const handle = (...args) => receive(...args)
    socket.on(event, handle)
    return () => socket.off(event, handle)
  }, [socket, event])
}
