import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useDispatch } from 'react-redux'
import { UserRound, CircleCheck, MapPin, MessageSquareText, Bell, Palette, Settings, BookOpen, Info, LogOut, ChevronRight, ArrowLeft, Building2, House, MapPinOff, Sun, Moon, Monitor, Check } from 'lucide-react'
import { MenuDetails } from './MenuDetails.jsx'
import { Avatar } from './Avatar.jsx'
import { api } from '../services/api.js'
import { useFeedback } from '../context/feedback.jsx'
import { setUser } from '../store/index.js'
import { MyProfile } from './MyProfile.jsx'
import './ProfileMenu.css'

const items = [
  ['My profile', UserRound, 'myProfile', '#818cf8'],
  ['Set availability', CircleCheck, 'status', '#14b889'],
  ['Set work location', MapPin, 'workLocation', '#4296ed'],
  ['Set status message', MessageSquareText, 'statusMessage', '#aa76ed'],
  ['Notifications', Bell, '/settings#notifications', '#e49920'],
  ['Appearance', Palette, 'theme', '#e56fa8'],
  ['Settings', Settings, '/settings', '#7392b7'],
  ['Workspace guide', BookOpen, 'guide', '#10afbb'],
  ['About Relay', Info, 'about', '#7984ef'],
  ['Sign out', LogOut, 'logout'],
]
const availability = ['Available', 'Busy', 'Do Not Disturb', 'Be right back', 'Away', 'Appear offline']
const labels = { Away: 'Appear away', 'Do Not Disturb': 'Do not disturb', '': 'Not specified', light: 'Light Mode', dark: 'Dark Mode', system: 'System Default' }
const options = {
  status: availability.map(value => [value]),
  workLocation: [['Office', Building2], ['Remote', House], ['Other location', MapPin], ['', MapPinOff]],
  theme: [['light', Sun], ['dark', Moon], ['system', Monitor]],
}

export function ProfileMenu({ user, logout, guide, openSettings }) {
  const [showProfile, setShowProfile] = useState(false)
  const dispatch = useDispatch()
  const act = useFeedback()
  const panel = useRef(null)
  const previous = useRef(null)
  const [page, setPage] = useState('')
  const [value, setValue] = useState('')
  const [duration, setDuration] = useState('never')
  const [saving, setSaving] = useState(false)
  const location = page === 'workLocation'
  const message = page === 'statusMessage'
  const title = items.find(item => item[2] === page)?.[0]
  const close = () => { panel.current.closest('details').open = false }
  useEffect(() => {
    if (!page && previous.current && panel.current.closest('details').open) {
      panel.current.querySelector("." + previous.current)?.focus()
      previous.current = null
    }
    if (page) {
      const root = panel.current
      root.scrollTop = 0
      const target = root.querySelector('input, [aria-pressed=true]') || root.querySelector('button.back')
      target?.focus({ preventScroll: true })
    }
  }, [page])

  async function save(next, length = duration) {
    setSaving(true)
    const body = { [page]: next }
    if (page !== 'theme') {
      body[page + 'Duration'] = length
      body.offset = new Date().getTimezoneOffset()
    }
    const response = await act(() => api.patch('/auth/me', body))
    setSaving(false)
    if (response) {
      dispatch(setUser(response.data))
      setPage('')
    }
  }

  function keyboard(event) {
    if (!['ArrowDown', 'ArrowUp'].includes(event.key) || event.target.closest('input, select')) return
    event.preventDefault()
    const rows = [...panel.current.querySelectorAll('a,button:not(:disabled),input,select')]
    const index = rows.indexOf(document.activeElement)
    rows[(index + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length]?.focus()
  }

  return <>
  <MenuDetails className="profile" onToggle={event => { if (event.currentTarget.open) setPage('') }} onKeyDown={keyboard}>
    <summary aria-label="Account menu"><Avatar user={user} presence /><span>{user.name}</span></summary>
    <div className="profile-menu account-panel" ref={panel}>
      {!page ? <>
        <div className="identity"><Avatar user={user} presence /><div>
          <strong>{user.name}</strong>
          <small>{labels[user.status] || user.status}</small>
          {user.workLocation && <small><MapPin size={13} /> {user.workLocation}</small>}
          {user.statusMessage && <small title={user.statusMessage}>{user.statusMessage}</small>}
        </div></div>
        {items.map(([label, Icon, key, color]) => {
          const content = <><Icon size={17} color={color && `color-mix(in srgb, ${color} 65%, var(--overlay-ink))`} />{label}</>
          if (key.startsWith('/')) return <Link key={key} to={key} onClick={event => {
            event.preventDefault()
            panel.current.closest('details').querySelector('summary').focus({ preventScroll: true })
            close()
            openSettings(key.includes('#') ? 'notifications' : 'appearance')
          }}>{content}</Link>
          const action = { guide, logout, myProfile: () => setShowProfile(true) }[key]
          return <button key={key} className={key} onClick={() => {
            if (action) {
              panel.current.closest('details').querySelector('summary').focus({ preventScroll: true })
              close()
              action()
              return
            }
            setValue(user[key] ?? '')
            setDuration('never')
            previous.current = key
            setPage(key)
          }}>{content}{!action && <ChevronRight size={15} />}</button>
        })}
      </> : <div key={page} className="account-section">
        <button className="back" onClick={() => setPage('')}><ArrowLeft size={17} />{title}</button>
        {page === 'about' ? <div className="relay-info">
          <img src="/relay.svg" width="48" alt="" /><h2>Relay</h2>
          <small>Build {import.meta.env.VITE_RELAY_VERSION || 'local'}</small>
          <p>Chat, share files and meet with your team in one workspace.</p>
          <p><small>Developed by Ujjwal Kumar23</small></p>
        </div> : <>
          {message ? <input aria-label="Status message" maxLength={120} placeholder="What should people know?" value={value} onChange={e => setValue(e.target.value)} /> :
            options[page].map(([key, Icon]) => <button key={key} disabled={saving} aria-pressed={key === value}
              onClick={() => page === 'theme' ? save(key) : setValue(key)}>
              {Icon ? <Icon size={17} /> : <i data-status={key} />}
              {labels[key] || key}{key === value && <Check size={16} />}
            </button>)}
          {page !== 'theme' && <>
            <label>Duration<select value={duration} onChange={e => setDuration(e.target.value)}>
              {!location && <><option value="hour">1 hour</option><option value="four">4 hours</option></>}
              <option value="today">Today</option><option value="week">This week</option>
              <option value="never">{message ? 'Never' : 'Until I change it'}</option>
            </select></label>
            <button className="apply" disabled={saving} onClick={() => save(value)}>{location ? 'Save location' : message ? 'Save message' : 'Save availability'}</button>
            {!location && <button disabled={saving} onClick={() => save(message ? '' : 'Available', 'never')}>{message ? 'Clear message' : 'Reset status'}</button>}
          </>}
        </>}
      </div>}
    </div>
  </MenuDetails>
  {showProfile && <MyProfile user={user} close={() => setShowProfile(false)} />}
  </>
}
