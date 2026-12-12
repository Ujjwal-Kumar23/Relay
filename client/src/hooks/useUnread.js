import { useEffect } from 'react'
import { useEvent } from '../context/realtime.jsx'
import { useLoad } from './useLoad.js'

export const badgeText = (count) => count > 99 ? '99+' : String(count)

export function useUnread() {
  const unread = useLoad('/conversations/unread')
  useEvent('message', (event) => { if (event.unreadChanged !== false) unread.scheduleReload() })
  useEvent('read', (event) => { if (event.user) unread.scheduleReload() })
  useEvent('team', unread.reload)
  useEvent('conversation', unread.reload)
  const count = unread.data?.total || 0
  useEffect(() => {
    const icon = document.getElementById('relay-favicon')
    if (!icon || !count) return
    const controller = new AbortController()
    document.title = '(' + badgeText(count) + ') Relay'
    fetch('/relay.svg', { signal: controller.signal }).then((response) => response.text()).then((svg) => {
      if (controller.signal.aborted) return
      const badge = '<rect x="29" y="1" width="34" height="25" rx="11" fill="#b91c35"/>' +
        '<text x="46" y="14" fill="white" font-size="14" font-family="Arial,sans-serif" font-weight="bold" text-anchor="middle" dominant-baseline="central">' +
        badgeText(count) + '</text>'
      icon.href = 'data:image/svg+xml,' + encodeURIComponent(svg.replace('</svg>', badge + '</svg>'))
    }).catch(() => {})
    return () => {
      controller.abort()
      document.title = 'Relay'
      icon.href = '/relay.svg'
    }
  }, [count])
  return unread.data
}
