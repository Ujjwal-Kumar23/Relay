import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocation } from 'react-router-dom'
import { CircleHelp, Flag, Info, LogOut, Trash2, UserMinus } from 'lucide-react'

const Decisions = createContext(null)
export const useDecision = () => useContext(Decisions)

export function DecisionIcon({ action }) {
  const Icon = action === 'Sign out' ? LogOut : action === 'Send report' ? Flag
    : action === 'Remove' || action === 'Leave' ? UserMinus
      : action === 'Delete' ? Trash2 : action === 'OK' ? Info : CircleHelp
  return <Icon className="decision-icon" size={26} aria-hidden="true" />
}

function DecisionDialog({ request, finish }) {
  const { title, message, action, danger, prompt, notice } = request
  const dialog = useRef(null)
  useLayoutEffect(() => {
    const node = dialog.current
    node.showModal()
    node.querySelector(prompt ? 'textarea' : 'button').focus()
    return () => node.close()
  }, [prompt])
  return <dialog ref={dialog} className="decision" aria-labelledby="decision-title" aria-describedby="decision-description"
    onCancel={event => { event.preventDefault(); finish(null) }}
    onClick={event => { if (event.target === event.currentTarget) finish(null) }}>
    <form className="stack" onSubmit={event => {
      event.preventDefault()
      const result = prompt ? event.currentTarget.elements.reason.value.trim() : true
      if (result) finish(result)
    }}>
      <DecisionIcon action={action} />
      <h2 id="decision-title">{title}</h2>
      <p id="decision-description">{message}</p>
      {prompt && <textarea name="reason" aria-label={prompt} required maxLength={500} rows={3} />}
      <div className="line">
        {!notice && <button type="button" onClick={() => finish(null)}>Cancel</button>}
        <button className={danger ? 'danger' : 'primary'} type="submit">{action}</button>
      </div>
    </form>
  </dialog>
}

// showModal handles inertness and restores focus. Wrap Tab at the edges so
// keyboard navigation stays inside the top dialog, including nested prompts.
function keepModalFocus(event) {
  if (event.key !== 'Tab' || event.defaultPrevented) return
  const modal = event.target.closest?.('dialog:modal')
  if (!modal) return
  const controls = Array.from(modal.querySelectorAll('button, input, textarea, select, a[href], [tabindex], audio[controls], iframe'))
    .filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && el.getClientRects().length && !el.closest('[inert]'))
  const first = controls[0]
  const last = controls.at(-1)
  if (!first || event.shiftKey && event.target === first || !event.shiftKey && event.target === last) {
    event.preventDefault()
    const next = event.shiftKey ? last : first
    next?.focus()
  }
}

export function OverlayProvider({ children }) {
  const [request, setRequest] = useState(null)
  const pending = useRef(null)
  const location = useLocation()
  useLayoutEffect(() => {
    document.addEventListener('keydown', keepModalFocus)
    return () => document.removeEventListener('keydown', keepModalFocus)
  }, [])
  const finish = useCallback(value => {
    const current = pending.current
    if (!current) return
    pending.current = null
    setRequest(null)
    current.resolve(value)
  }, [])
  useLayoutEffect(() => () => finish(null), [location.key, finish])
  const ask = useCallback((title, message, action = 'OK', options = {}) => new Promise(resolve => {
    if (pending.current) return resolve(null)
    const next = { title, message, action, notice: action === 'OK', ...options, resolve }
    pending.current = next
    setRequest(next)
  }), [])
  return <Decisions.Provider value={ask}>
    {children}
    {createPortal(<>
      <div className="relay-veil" aria-hidden="true" />
      {request && <DecisionDialog request={request} finish={finish} />}
    </>, document.body)}
  </Decisions.Provider>
}
