import { useLoad } from '../hooks/useLoad.js'
import { NotificationSettings } from '../components/NotificationSettings.jsx'
import { useEffect, useState } from 'react'
import { useDispatch, useSelector } from 'react-redux'
import { useLocation, useNavigate } from 'react-router-dom'
import { Avatar } from '../components/Avatar.jsx'
import { useFeedback } from '../context/feedback.jsx'
import { api, setToken } from '../services/api.js'
import { setUser } from '../store/index.js'
import { useNameAvailability } from '../hooks/useNameAvailability.js'
import { NameAvailability } from '../components/NameAvailability.jsx'
import { nameTaken } from '../../../shared/user-name.mjs'

export function Settings() {
  const retention = useLoad('/retention').data
  const user = useSelector((state) => state.account.user)
  const [name, setName] = useState(user.name)
  const nameChanged = name !== user.name
  const nameAvailability = useNameAvailability(name, nameChanged ? '/auth/me/name-availability' : null)
  const canSaveName = !nameChanged || nameAvailability.status === 'available'
  const dispatch = useDispatch()
  const navigate = useNavigate()
  const { hash } = useLocation()
  useEffect(() => {
    if (hash === '#notifications' || hash === '#profile') document.getElementById(hash.slice(1))?.scrollIntoView()
  }, [hash])
  const act = useFeedback()

  return <section className="page">
    <h1>Settings</h1>
    <div className="card settings-card">
      <h2 id="profile">Profile</h2>
      {user.workLocation && <p>{user.workLocation}</p>}
      <div className="line"><Avatar user={user} />
        <label>Profile image<input type="file" accept="image/png,image/jpeg,image/gif,image/webp" onChange={async (event) => {
          const image = event.target.files[0]
          if (!image) return
          const response = await act(() => api.put('/auth/me/avatar', image, { headers: { 'Content-Type': image.type } }), 'Profile image saved')
          if (response) dispatch(setUser({ ...response.data, avatar: response.data.avatar + '?v=' + Date.now() }))
        }} /></label>
      </div>
      <form className="stack" onSubmit={async (event) => {
        event.preventDefault()
        if (!canSaveName) return
        const form = new FormData(event.currentTarget)
        const response = await act(() => api.patch('/auth/me', {
          ...(nameChanged && { name }), statusMessage: form.get('statusMessage'), status: form.get('status'), theme: form.get('theme'), notifications: form.has('notifications'), emailNotifications: form.has('emailNotifications'),
        }).catch((error) => {
          if (error.response?.data?.error === nameTaken) nameAvailability.markTaken(name)
          throw error
        }), 'Preferences saved')
        if (response) {
          setName(response.data.name)
          dispatch(setUser(response.data))
        }
      }}>
        <div className="stack">
          <label>Name<input name="name" required maxLength={80} value={name}
            aria-invalid={nameAvailability.status === 'taken'} aria-describedby="name-availability"
            onChange={(event) => setName(event.target.value)} /></label>
          <NameAvailability status={nameAvailability.status} />
        </div>
        <label>Custom status<input key={user.statusMessage} name="statusMessage" maxLength={120} placeholder="What should people know?" defaultValue={user.statusMessage} /></label>
        <label>Availability<select name="status" key={user.status} defaultValue={user.status}>
          {['Available', 'Busy', 'Away', 'Do Not Disturb', 'Be right back', 'Appear offline'].map((status) => <option key={status}>{status}</option>)}
        </select></label>
        <label>Theme<select name="theme" key={user.theme} defaultValue={user.theme}><option value="light">Light</option><option value="dark">Dark</option><option value="system">System Default</option></select></label>
        <label className="line"><input name="notifications" type="checkbox" defaultChecked={user.notifications} /> Receive notifications</label>
        <label className="line"><input name="emailNotifications" type="checkbox" defaultChecked={user.emailNotifications} /> Email me about mentions, invitations, and reminders</label>
        {!user.emailVerified && <p className="muted">Complete a password reset to verify your email address before email notifications can be delivered.</p>}
        <button className="primary" disabled={!canSaveName}>Save preferences</button>
      </form>
    </div>
    <NotificationSettings user={user} />
    <section className="card stack settings-card">
      <h2>Data retention</h2>
      <p>{retention?.enabled
        ? 'Messages and attachments are automatically deleted ' + retention.hours + ' hours after creation. Expired content cannot be recovered through Relay.'
        : 'Automatic deletion of messages and attachments is currently disabled.'}</p>
    </section>
    <form className="card stack settings-card" onSubmit={async (event) => {
      event.preventDefault()
      if (!await act(() => api.post('/auth/password', Object.fromEntries(new FormData(event.currentTarget))), 'Password changed')) return
      setToken(null)
      dispatch(setUser(null))
      navigate('/login')
    }}>
      <h2>Change password</h2>
      <label>Current password<input name="current" type="password" autoComplete="current-password" required /></label>
      <label>New password<input name="password" type="password" autoComplete="new-password" minLength={10} required /></label>
      <button>Change password</button>
    </form>
  </section>
}
