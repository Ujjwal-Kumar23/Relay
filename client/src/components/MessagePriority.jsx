import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Bell, Check, ChevronDown, ClipboardList, Club, Flag, Megaphone, MessageCircle, Star, TriangleAlert, Zap } from 'lucide-react'

const icons = { normal: MessageCircle, fyi: Star, urgent: Zap, important: Star, alert: Bell, warning: TriangleAlert, announcement: Megaphone, 'action-needed': ClipboardList }
export const priorityLabels = {
  normal: 'Normal', fyi: 'FYI', urgent: 'Urgent', important: 'Important', alert: 'Alert', warning: 'Warning', announcement: 'Announcement', 'action-needed': 'Action Needed',
}

function PriorityIcon({ priority, size }) {
  const Icon = icons[priority]
  return <Icon size={size} fill={priority === 'fyi' ? 'currentColor' : 'none'} aria-hidden="true" />
}

export function PriorityTag({ priority }) {
  if (!icons[priority] || priority === 'normal') return null
  return <span className="message-priority-tag" data-priority={priority}><PriorityIcon priority={priority} size={15} />{priorityLabels[priority]}</span>
}

const bubbleIcons = { ...icons, alert: Club, announcement: Flag }

export function BubblePriorityTag({ priority }) {
  if (priority === 'normal' || !Object.hasOwn(bubbleIcons, priority)) return null
  const Icon = bubbleIcons[priority]
  return <span className="message-priority-tag" data-priority={priority}>
    <Icon size={15} fill={priority === 'fyi' || priority === 'announcement' ? 'currentColor' : 'none'} aria-hidden="true" />
    <span>{priorityLabels[priority]}</span>
  </span>
}

function menuPlacement(button) {
  const { top, left, width } = button.getBoundingClientRect()
  const menuWidth = Math.min(244, window.innerWidth - 16)
  return {
    theme: button.closest('[data-theme]')?.dataset.theme,
    style: {
      left: Math.max(8, Math.min(left + (width - menuWidth) / 2, window.innerWidth - menuWidth - 8)),
      bottom: window.innerHeight - top + 8,
      width: menuWidth,
      maxHeight: Math.max(0, top - 16),
    },
  }
}

export function PrioritySelect({ value, change, canAnnounce, disabled }) {
  const [placement, setPlacement] = useState(null)
  const [expanded, setExpanded] = useState(false)
  const trigger = useRef(null)
  const menu = useRef(null)
  const id = useId()
  const open = expanded && !disabled
  const options = ['fyi', 'normal', 'urgent', 'important', 'alert', 'warning', ...(canAnnounce ? ['announcement', 'action-needed'] : [])]

  function toggle() {
    if (open) return setExpanded(false)
    setPlacement(menuPlacement(trigger.current))
    setExpanded(true)
  }

  useEffect(() => {
    if (!open) return
    const popup = menu.current
    const selected = popup.querySelector('[aria-checked="true"]') || popup.firstElementChild
    const focusFrame = requestAnimationFrame(() => selected.focus({ preventScroll: true }))
    function dismiss(event) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setExpanded(false)
      trigger.current?.focus({ preventScroll: true })
    }
    function closeOutside(event) {
      if (!popup.contains(event.target) && !trigger.current?.contains(event.target)) setExpanded(false)
    }
    function closeOnResize() {
      setExpanded(false)
    }
    function closeOnScroll(event) {
      if (!popup.contains(event.target)) setPlacement(menuPlacement(trigger.current))
    }
    document.addEventListener('keydown', dismiss, true)
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('focusin', closeOutside)
    window.addEventListener('resize', closeOnResize)
    window.addEventListener('scroll', closeOnScroll, true)
    return () => {
      cancelAnimationFrame(focusFrame)
      document.removeEventListener('keydown', dismiss, true)
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('focusin', closeOutside)
      window.removeEventListener('resize', closeOnResize)
      window.removeEventListener('scroll', closeOnScroll, true)
    }
  }, [open])

  function close() {
    setExpanded(false)
    trigger.current.focus({ preventScroll: true })
  }

  function handleMenuKey(event) {
    const items = Array.from(menu.current.children)
    const current = items.indexOf(document.activeElement)
    if (event.key === 'Tab') return close()
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const next = { ArrowDown: (current + 1) % items.length, ArrowUp: (current + items.length - 1) % items.length, Home: 0, End: items.length - 1 }
    items[next[event.key]].focus()
  }

  return <div className="priority-select">
    <button ref={trigger} type="button" className="priority-trigger" data-priority={value}
      aria-label={'Message priority: ' + priorityLabels[value]} aria-haspopup="menu" aria-expanded={open}
      aria-controls={open ? id : undefined} title={priorityLabels[value]} disabled={disabled} onClick={toggle}>
      <Bell size={16} aria-hidden="true" /><span>Priority</span><ChevronDown size={15} aria-hidden="true" />
    </button>
    {placement && createPortal(
      <div ref={menu} id={id} role="menu" aria-label="Message priority" className="priority-menu" style={placement.style} onKeyDown={handleMenuKey}
        inert={!open} data-open={open} data-theme={placement.theme}>
        {options.map((key) => <button key={key} type="button" role="menuitemradio" tabIndex={-1}
          aria-checked={key === value} data-priority={key} onClick={() => { change(key); close() }}>
          <PriorityIcon priority={key} size={19} /><span>{priorityLabels[key]}</span>
          {key === value && <Check size={17} aria-hidden="true" />}
        </button>)}
      </div>, document.body)}
  </div>
}
