import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useDispatch, useSelector } from 'react-redux'
import { useNavigate } from 'react-router-dom'
import { Accessibility, Bell, Check, Info, Monitor, Moon, Palette, Settings2, ShieldCheck, Sun, UserRound, Video, X } from 'lucide-react'
import { useLoad } from '../hooks/useLoad.js'
import { NotificationSettings } from '../components/NotificationSettings.jsx'
import { MyProfile } from '../components/MyProfile.jsx'
import { Avatar } from '../components/Avatar.jsx'
import { useFeedback } from '../context/feedback.jsx'
import { useDecision } from '../context/overlays.jsx'
import { api, errorText, setToken } from '../services/api.js'
import { setUser } from '../store/index.js'
import { useNameAvailability } from '../hooks/useNameAvailability.js'
import { NameAvailability } from '../components/NameAvailability.jsx'
import { nameTaken } from '../../../shared/user-name.mjs'
import { preferences, reduceMotion, savePreferences } from '../services/devicePreferences.js'
import './Settings.css'

const categories = {
  appearance: ['Appearance', Palette, '#8662dc'],
  notifications: ['Notifications', Bell, '#d77b16'],
  account: ['Account', UserRound, '#2e83cb'],
  privacy: ['Privacy', ShieldCheck, '#18926e'],
  devices: ['Audio & Video', Video, '#c64e88'],
  accessibility: ['Accessibility', Accessibility, '#5564cd'],
  about: ['About Relay', Info, '#198990'],
}

function Devices({ value, change }) {
  const [list, setList] = useState([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    let active = true
    const media = navigator.mediaDevices
    async function refresh() {
      try {
        const devices = await media.enumerateDevices()
        if (active) setList(devices)
      } catch { if (active) setError('Device selection is unavailable in this browser.') }
      finally { if (active) setLoading(false) }
    }
    refresh()
    media?.addEventListener('devicechange', refresh)
    return () => { active = false; media?.removeEventListener('devicechange', refresh) }
  }, [])
  return <div className="stack">
    <p className="muted">Defaults for future meetings on this browser. If a device is unavailable, Relay uses the system default.</p>
    {loading ? <p role="status">Finding devices…</p> : error ? <p role="alert">{error}</p> :
      [['audioinput', 'Microphone'], ['audiooutput', 'Speaker'], ['videoinput', 'Camera']].map(([key, label]) => {
        const options = list.filter(item => item.kind === key && item.deviceId && item.deviceId !== 'default')
        const supported = key !== 'audiooutput' || 'setSinkId' in HTMLMediaElement.prototype
        return <label key={key}>{label}
          {supported ? <select value={value[key] || ''} onChange={e => change(key, e.target.value)}>
            <option value="">System default</option>
            {value[key] && !options.some(d => d.deviceId === value[key]) && <option value={value[key]}>Saved device unavailable</option>}
            {options.map((device, i) => <option key={device.deviceId} value={device.deviceId}>{device.label || label + ' ' + (i + 1)}</option>)}
          </select> : <small>Use your system sound settings to choose a speaker.</small>}
        </label>
      })}
    <p className="muted">Your browser may hide device names until you allow microphone or camera access during a meeting. Reconnect a device to refresh this list.</p>
  </div>
}

function Retention() {
  const { data, error, reload } = useLoad('/retention')
  return <div className="stack">
    <h3>Data retention</h3>
    {error ? <p role="alert">{error} <button onClick={reload}>Retry</button></p> : !data ? <p role="status">Loading policy…</p> :
      <p className="muted">{data.enabled
        ? 'Messages and attachments are automatically deleted ' + data.hours + ' hours after creation. Expired content cannot be recovered through Relay.'
        : 'Automatic deletion of messages and attachments is currently disabled.'}</p>}
  </div>
}

export function Settings({ initial, preview, close }) {
  const user = useSelector(state => state.account.user)
  const [section, select] = useState(Object.hasOwn(categories, initial) ? initial : 'account')
  const [changes, setChanges] = useState({})
  const [local, setLocal] = useState(() => preferences(user.id))
  const [saved, setSaved] = useState(local)
  const [profile, showProfile] = useState(null)
  const [password, setPassword] = useState({ current: '', password: '' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const dialog = useRef(null)
  const content = useRef(null)
  const ask = useDecision()
  const dispatch = useDispatch()
  const navigate = useNavigate()
  const act = useFeedback()
  const values = { ...user, ...changes }
  const nameChanged = values.name !== user.name
  const availability = useNameAvailability(values.name, nameChanged ? '/auth/me/name-availability' : null)
  const invalid = nameChanged && availability.status !== 'available'
  const localDirty = Object.keys(local).some(key => (local[key] || false) !== (saved[key] || false))
  const dirty = localDirty || Object.keys(changes).some(key => changes[key] !== user[key])
  const securityDraft = Boolean(password.current || password.password)

  useLayoutEffect(() => {
    const node = dialog.current
    node.showModal()
    return () => node.close()
  }, [])
  useLayoutEffect(() => {
    content.current.scrollTop = 0
    dialog.current.querySelector('[aria-current]').scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [section])

  function change(key, value) {
    setError('')
    setChanges(previous => {
      const next = { ...previous, [key]: value }
      if (value === user[key]) delete next[key]
      return next
    })
    if (key === 'theme') preview(value === user.theme ? null : value)
  }
  const device = (key, value) => setLocal(previous => ({ ...previous, [key]: value }))
  async function dismiss() {
    lock.current = true
    setBusy(true)
    if (!reduceMotion()) await dialog.current.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(8px) scale(.985)' }],
      { duration: 320, easing: 'ease-in-out', fill: 'forwards' }).finished.catch(() => {})
    close()
  }
  async function leave() {
    if (lock.current) return
    if ((dirty || securityDraft) && !await ask('Discard changes?', 'Unsaved settings and password entries will be discarded.', 'Discard', { danger: true })) return
    await dismiss()
  }
  async function save() {
    if (lock.current || invalid || !dirty) return
    if (securityDraft) { select('account'); setError('Clear the password fields or change your password separately.'); return }
    lock.current = true
    setBusy(true)
    setError('')
    try {
      if (Object.keys(changes).length) {
        const { data } = await api.patch('/auth/me', { ...changes,
          ...(changes.statusMessage !== undefined && { statusMessageDuration: 'keep' }) })
        dispatch(setUser(data))
        setChanges({})
        preview(null)
      }
      if (localDirty) {
        savePreferences(user.id, local)
        setSaved(local)
      }
      await act(() => true, 'Preferences saved')
      await dismiss()
    } catch (err) {
      if (err.response?.data?.error === nameTaken) { availability.markTaken(values.name); select('account') }
      setError(errorText(err))
      lock.current = false
      setBusy(false)
    }
  }
  async function changePassword(event) {
    event.preventDefault()
    if (lock.current) return
    if (!await ask('Change password?', 'This signs you out. Unsaved preferences will be discarded.', 'Change password')) return
    lock.current = true
    setBusy(true)
    try {
      await api.post('/auth/password', password)
      setToken(null)
      dispatch(setUser(null))
      navigate('/login')
    } catch (err) { setError(errorText(err)); setBusy(false); lock.current = false }
  }

  function toggle(key, label) {
    return <label className="line"><input type="checkbox" checked={!!values[key]} onChange={e => change(key, e.target.checked)} />{label}</label>
  }
  return <>
    <dialog className="settings-window" ref={dialog} aria-labelledby="settings-title"
      onCancel={event => { event.preventDefault(); void leave() }}
      onClick={event => { if (event.target === event.currentTarget) void leave() }}>
      <div className="settings-frame">
        <header>
          <Settings2 size={24} />
          <div><h1 id="settings-title">Settings</h1><p>Personalize your Relay workspace</p></div>
          <button aria-label="Close settings" disabled={busy} onClick={leave}><X size={18} /></button>
        </header>
        <nav aria-label="Settings categories">
          {Object.entries(categories).map(([key, [title, Icon, color]]) => <button key={key} aria-current={section === key ? 'page' : undefined}
            onClick={() => select(key)}>
            <Icon size={18} style={{ color: 'color-mix(in srgb, ' + color + ' 75%, var(--overlay-ink))' }} />{title}
          </button>)}
        </nav>
        <section ref={content} className="settings-content" tabIndex={0} aria-label={categories[section][0]} inert={busy}>
          <div className="stack" key={section}>
            <h2>{categories[section][0]}</h2>
            {section === 'appearance' && <>
              <h3>Theme</h3>
              <p className="muted">Preview a color scheme across your workspace. Save to use it on all your devices.</p>
              <div className="theme-choices">
                {[['light', 'Light', Sun], ['dark', 'Dark', Moon], ['system', 'System Default', Monitor]].map(([key, title, Icon]) =>
                  <button key={key} aria-pressed={values.theme === key} onClick={() => change('theme', key)}>
                    <span className={'theme-sample sample-' + key} aria-hidden="true"><i /><i /><i /></span>
                    <span><Icon size={16} />{title}{values.theme === key && <Check size={16} />}</span>
                  </button>)}
              </div>
              <div className="settings-note"><h3>Motion</h3><p>Relay follows your device’s reduced motion preference. You can also reduce motion in Accessibility.</p></div>
            </>}
            {section === 'notifications' && <>
              {toggle('notifications', 'Receive notifications')}
              {toggle('emailNotifications', 'Email me about mentions, invitations, and reminders')}
              {!user.emailVerified && <small>Complete a password reset to verify your email address before email notifications can be delivered.</small>}
              <NotificationSettings user={user} onEnabled={() => setChanges(previous => {
                const next = { ...previous }
                delete next.notifications
                return next
              })} />
            </>}
            {section === 'account' && <>
              <div className="settings-identity">
                <Avatar user={user} /><div><strong>{user.name}</strong><p>{user.email}</p><small>{user.role === 'admin' ? 'Workspace administrator' : 'Workspace member'}</small></div>
                <button onClick={() => showProfile(user)}>Open My Profile</button>
              </div>
              <small>Change your photo in My Profile. Profile saves take effect immediately.</small>
              <label>Display name<input required maxLength={80} value={values.name} aria-invalid={availability.status === 'taken'}
                aria-describedby="name-availability" onChange={e => change('name', e.target.value)} /></label>
              <NameAvailability status={availability.status} />
              <label>Custom status<input maxLength={120} value={values.statusMessage || ''} placeholder="What should people know?"
                onChange={e => change('statusMessage', e.target.value)} /></label>
              <label>Availability<select value={values.status} onChange={e => change('status', e.target.value)}>
                {['Available', 'Busy', 'Away', 'Do Not Disturb', 'Be right back', 'Appear offline'].map(status => <option key={status}>{status}</option>)}
              </select></label>
              <form className="stack" onSubmit={changePassword}>
                <h3>Change password</h3><p className="muted">Changing your password signs you out of Relay.</p>
                <label>Current password<input name="current" type="password" autoComplete="current-password" required
                  value={password.current} onChange={e => setPassword({ ...password, current: e.target.value })} /></label>
                <label>New password<input name="password" type="password" autoComplete="new-password" minLength={10} required
                  value={password.password} onChange={e => setPassword({ ...password, password: e.target.value })} /></label>
                <button>Change password</button>
              </form>
            </>}
            {section === 'privacy' && <>
              <h3>Visibility</h3>
              <p className="muted">Choose Appear offline to hide your online presence. Your availability is shared across sessions.</p>
              <button onClick={() => select('account')}>Manage availability</button>
              <Retention />
            </>}
            {section === 'devices' && <Devices value={local} change={device} />}
            {section === 'accessibility' && <>
              <label className="line"><input type="checkbox" checked={!!local.reduce} onChange={e => device('reduce', e.target.checked)} />Reduce motion</label>
              <p className="muted">Limit workspace animations and automatic GIF playback on this browser. Your operating system’s reduced motion setting always takes precedence.</p>
            </>}
            {section === 'about' && <div className="settings-about stack">
              <img src="/relay.svg" width="64" height="64" alt="" /><h3>Relay</h3>
              <p>Chat, share files and meet with your team in one workspace.</p>
              <p>Build {import.meta.env.VITE_RELAY_VERSION || import.meta.env.RELAY_REVISION}</p>
              <p>Developed by Ujjwal Kumar23</p>
              {user.department && <p>Department · {user.department}</p>}
            </div>}
          </div>
        </section>
        <footer>
          {error || (invalid && section !== 'account') ? <span role="alert">{error || 'Check your display name in Account.'}</span> : null}
          <button disabled={busy} onClick={leave}>Cancel</button>
          <button className="primary" disabled={busy || !dirty || invalid} onClick={save}>{busy ? 'Please wait…' : 'Save Changes'}</button>
        </footer>
      </div>
    </dialog>
    {profile && <MyProfile user={user} close={() => {
      setChanges(previous => {
        const next = { ...previous }
        for (const key of ['name', 'statusMessage']) {
          if (profile[key] !== user[key]) delete next[key]
        }
        return next
      })
      showProfile(null)
    }} />}
  </>
}
