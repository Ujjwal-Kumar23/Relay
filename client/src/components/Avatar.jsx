import { usePresence } from '../context/realtime.jsx'
import { useEffect, useState } from 'react'
import { api } from '../services/api.js'

export function Avatar({ user, presence = false, refresh = false }) {
  const online = usePresence(user?._id || user?.id)
  const [image, setImage] = useState(null)
  const path = user?.avatar
  useEffect(() => {
    if (!path) return
    let objectUrl
    const controller = new AbortController()
    let loading = false
    async function load() {
      if (loading) return
      loading = true
      try {
        const { data } = await api.get(path, { responseType: 'blob', signal: controller.signal })
        if (controller.signal.aborted) return
        if (objectUrl) URL.revokeObjectURL(objectUrl)
        objectUrl = URL.createObjectURL(data)
        setImage({ path, url: objectUrl })
      } catch (error) {
        if (!controller.signal.aborted && refresh && error.response?.status === 404 && objectUrl) {
          URL.revokeObjectURL(objectUrl)
          objectUrl = null
          setImage(null)
        }
      } finally {
        loading = false
      }
    }
    const refreshVisible = () => { if (document.visibilityState === 'visible') void load() }
    void load()
    const interval = refresh ? setInterval(refreshVisible, 15_000) : undefined
    if (refresh) {
      window.addEventListener('focus', refreshVisible)
      document.addEventListener('visibilitychange', refreshVisible)
    }
    return () => {
      controller.abort()
      if (refresh) {
        clearInterval(interval)
        window.removeEventListener('focus', refreshVisible)
        document.removeEventListener('visibilitychange', refreshVisible)
      }
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [path, refresh])
  const initials = user?.name?.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join('') || 'R'
  const avatar = <span className="avatar" aria-hidden="true">{image && image.path === user?.avatar ? <img alt="" src={image.url} /> : initials}</span>
  if (!presence || online === null) return avatar
  return <span className="presence-avatar" role="img" aria-label={online ? 'Online' : 'Offline'}>
    {avatar}<span className={'presence-dot' + (online ? ' online' : '')} />
  </span>
}
