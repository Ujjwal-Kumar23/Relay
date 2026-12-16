import { useEffect, useState } from 'react'
import { formatLastSeen } from '../utils/lastSeen.js'

export function LastSeen({ at, location }) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const midnight = new Date(now)
    midnight.setHours(24, 0, 0, 0)
    const timeout = setTimeout(() => setNow(new Date()), Math.max(0, midnight - Date.now()))
    return () => clearTimeout(timeout)
  }, [now])
  const label = formatLastSeen(at, now)
  return label && <p className="muted chat-presence" role="status"><span className="chat-presence-text">{label}{location && ' · ' + location}</span></p>
}
