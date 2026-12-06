import { usePresence } from '../context/realtime.jsx'
import { useEffect, useState } from 'react'
import { api } from '../services/api.js'

export function Avatar({ user, presence = false }) {
  const online = usePresence(user?._id || user?.id)
  const [image, setImage] = useState(null)
  useEffect(() => {
    if (!user?.avatar) return
    let objectUrl
    const controller = new AbortController()
    api.get(user.avatar, { responseType: 'blob', signal: controller.signal }).then(({ data }) => {
      if (controller.signal.aborted) return
      objectUrl = URL.createObjectURL(data)
      setImage({ path: user.avatar, url: objectUrl })
    }).catch(() => {})
    return () => {
      controller.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [user?.avatar])
  const initials = user?.name?.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join('') || 'R'
  const avatar = <span className="avatar" aria-hidden="true">{image && image.path === user?.avatar ? <img alt="" src={image.url} /> : initials}</span>
  if (!presence || online === null) return avatar
  return <span className="presence-avatar" role="img" aria-label={online ? 'Online' : 'Offline'}>
    {avatar}<span className={'presence-dot' + (online ? ' online' : '')} />
  </span>
}
