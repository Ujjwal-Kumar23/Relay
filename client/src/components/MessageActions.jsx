import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Ellipsis, SmilePlus } from 'lucide-react'

export function MessageActions({ actions, emojis, react }) {
  const button = useRef(null)
  const popup = useRef(null)
  const [mode, setMode] = useState(null)
  const [position, setPosition] = useState({})
  function open(next, event) {
    if (mode === next) return setMode(null)
    button.current = event.currentTarget
    setMode(next)
  }
  useEffect(() => {
    if (!mode) return
    const trigger = button.current
    const panel = popup.current
    const place = () => {
      const bounds = trigger.getBoundingClientRect()
      const { offsetWidth: width, offsetHeight: height } = panel
      const left = Math.max(8, Math.min(bounds.right - width, window.innerWidth - width - 8))
      const top = Math.max(8, bounds.bottom + height + 8 <= window.innerHeight
        ? bounds.bottom + 4 : bounds.top - height - 4)
      setPosition({ left, top })
    }
    const dismiss = (event) => {
      if (!panel.contains(event.target) && !trigger.contains(event.target)) setMode(null)
    }
    const escape = (event) => {
      if (event.key === 'Escape') {
        setMode(null)
        trigger.focus()
      }
    }
    place()
    panel.querySelector('button')?.focus()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('keydown', escape)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('keydown', escape)
    }
  }, [mode])
  return <div className="message-tools line">
    <div className="quick-reactions line">{emojis.slice(0, 5).map((emoji) =>
      <button key={emoji} type="button" aria-label={'React ' + emoji} onClick={() => react(emoji)}>{emoji}</button>)}</div>
    <button type="button" aria-label="Choose reaction" aria-expanded={mode === 'emoji'} onClick={(event) => open('emoji', event)}><SmilePlus size={16} /></button>
    <button type="button" aria-label="Message actions" aria-expanded={mode === 'actions'} onClick={(event) => open('actions', event)}><Ellipsis size={18} /></button>
    {mode && createPortal(<div ref={popup} role="group" aria-label={mode === 'actions' ? 'Message actions' : 'Reactions'}
      className={'floating-message-menu ' + (mode === 'emoji' ? 'reaction-picker' : '')} style={position}>
      {mode === 'actions' ? actions.filter(Boolean).map(([label, Icon, run]) =>
        <button key={label} type="button" onClick={() => { setMode(null); button.current.focus(); run() }}><Icon size={16} />{label}</button>)
        : emojis.map((emoji) => <button key={emoji} type="button" aria-label={'React ' + emoji}
          onClick={() => { setMode(null); button.current.focus(); react(emoji) }}>{emoji}</button>)}
    </div>, document.body)}
  </div>
}
