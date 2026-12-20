import { reduceMotion } from '../services/devicePreferences.js'
import { useLayoutEffect, useRef } from 'react'
import { badgeText } from '../hooks/useUnread.js'

export function UnreadBadge({ count, ...props }) {
  const badge = useRef(null)
  const previous = useRef(undefined)
  useLayoutEffect(() => {
    const increased = previous.current !== undefined && count > previous.current
    previous.current = count ?? previous.current
    if (!increased || !badge.current || reduceMotion()) return
    const animation = badge.current.animate([
      { scale: '1' }, { scale: '1.15', offset: .45 }, { scale: '1' },
    ], { duration: 270, easing: 'ease-out' })
    return () => animation.cancel()
  }, [count])
  return count > 0 ? <span {...props} ref={badge}>{badgeText(count)}</span> : null
}
