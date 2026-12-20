import { reduceMotion } from '../services/devicePreferences.js'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Ellipsis, SmilePlus } from 'lucide-react'
import { useDismissibleMenu } from '../hooks/useDismissibleMenu.js'

export function MessageActions({ actions, emojis, react }) {
  const button = useRef(null)
  const popup = useRef(null)
  const [mode, setMode] = useState(null)
  const [shownMode, setShownMode] = useState(null)
  const [position, setPosition] = useState({})
  useDismissibleMenu({ open: mode, trigger: button, panel: popup, dismiss: () => setMode(null) })
  useEffect(() => {
    if (mode || !shownMode) return
    const delay = reduceMotion() ? 0 : 230
    const timer = setTimeout(() => setShownMode(null), delay)
    return () => clearTimeout(timer)
  }, [mode, shownMode])
  function open(next, event) {
    if (mode === next) return setMode(null)
    button.current = event.currentTarget
    setShownMode(next)
    setMode(next)
  }
  function selectReaction(emoji, event) {
    setMode(null)
    react(emoji, (button.current ?? event.currentTarget).closest('.message'), event)
  }
  useEffect(() => {
    if (!mode) return
    const trigger = button.current
    const panel = popup.current
    const place = () => {
      const bounds = trigger.getBoundingClientRect()
      const { offsetWidth: width, offsetHeight: height } = panel
      const left = Math.max(8, Math.min(bounds.right - width, window.innerWidth - width - 8))
      const opensUp = bounds.bottom + height + 8 > window.innerHeight
      const top = Math.max(8, !opensUp
        ? bounds.bottom + 4 : bounds.top - height - 4)
      setPosition({ left, top, opensUp })
    }
    place()
    panel.querySelector('button')?.focus()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [mode])
  return <div className="message-tools line">
    <div className="quick-reactions line">{emojis.slice(0, 5).map((emoji) =>
      <button key={emoji} type="button" aria-label={'React ' + emoji} onClick={(event) => selectReaction(emoji, event)}>{emoji}</button>)}</div>
    <button type="button" aria-label="Choose reaction" aria-expanded={mode === 'emoji'} onClick={(event) => open('emoji', event)}><SmilePlus size={16} /></button>
    <button type="button" aria-label="Message actions" aria-expanded={mode === 'actions'} onClick={(event) => open('actions', event)}><Ellipsis size={18} /></button>
    {shownMode && createPortal(<div ref={popup} role="group" aria-label={shownMode === 'actions' ? 'Message actions' : 'Reactions'}
      className={'floating-message-menu ' + (shownMode === 'emoji' ? 'reaction-picker' : '')}
      data-open={Boolean(mode)} data-opens-up={position.opensUp} aria-hidden={!mode} inert={!mode}
      style={{ left: position.left, top: position.top }}>
      {shownMode === 'actions' ? actions.filter(Boolean).map(([label, Icon, run]) =>
        <button key={label} type="button" onClick={() => { setMode(null); button.current.focus(); run() }}><Icon size={16} />{label}</button>)
        : emojis.map((emoji) => <button key={emoji} type="button" aria-label={'React ' + emoji}
          onClick={(event) => selectReaction(emoji, event)}>{emoji}</button>)}
    </div>, document.body)}
  </div>
}
