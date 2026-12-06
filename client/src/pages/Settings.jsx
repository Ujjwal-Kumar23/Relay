import { useLoad } from '../hooks/useLoad.js'
import { desktopKey } from '../hooks/useNotificationSound.js'
import { useDispatch, useSelector } from 'react-redux'
import { useNavigate } from 'react-router-dom'
import { Avatar } from '../components/Avatar.jsx'
import { useFeedback } from '../context/feedback.jsx'
import { api, setToken } from '../services/api.js'
import { setUser } from '../store/index.js'

export function Settings() {
  const retention = useLoad('/retention').data
  const user = useSelector((state) => state.account.user)
  const dispatch = useDispatch()
  const navigate = useNavigate()
  const act = useFeedback()

  return <section className="page">
    <h1>Settings</h1>
    <div className="card settings-card">
      <h2>Profile</h2>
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
        const form = new FormData(event.currentTarget)
        const response = await act(() => api.patch('/auth/me', {
          name: form.get('name'), statusMessage: form.get('statusMessage'), sound: form.get('sound'), status: form.get('status'), theme: form.get('theme'), notifications: form.has('notifications'), emailNotifications: form.has('emailNotifications'),
        }), 'Preferences saved')
        if (response) dispatch(setUser(response.data))
      }}>
        <label>Name<input name="name" required maxLength={80} defaultValue={user.name} /></label>
        <label>Custom status<input name="statusMessage" maxLength={120} placeholder="What should people know?" defaultValue={user.statusMessage} /></label>
        <label>Desktop notifications
          <select defaultValue={localStorage.getItem(desktopKey(user.id)) || ''} onChange={async (event) => {
            const control = event.currentTarget
            const choice = control.value
            if (!choice) {
              localStorage.removeItem(desktopKey(user.id))
              return
            }
            const permission = window.Notification?.permission === 'default'
              ? await Notification.requestPermission() : window.Notification?.permission
            if (permission === 'granted') localStorage.setItem(desktopKey(user.id), choice)
            else {
              control.value = ''
              localStorage.removeItem(desktopKey(user.id))
            }
          }}>
            <option value="">Off</option><option value="sender">Sender only</option><option value="preview">Sender and preview</option>
          </select>
        </label>
        <label>Notification sound<select name="sound" defaultValue={user.sound || 'off'}><option value="off">Off</option><option value="soft">Soft</option><option value="chime">Chime</option></select></label>
        <label>Availability<select name="status" defaultValue={user.status}>
          {['Available', 'Busy', 'Away', 'Do Not Disturb'].map((status) => <option key={status}>{status}</option>)}
        </select></label>
        <label>Theme<select name="theme" defaultValue={user.theme}><option value="light">Light</option><option value="dark">Dark</option></select></label>
        <label className="line"><input name="notifications" type="checkbox" defaultChecked={user.notifications} /> Receive notifications</label>
        <label className="line"><input name="emailNotifications" type="checkbox" defaultChecked={user.emailNotifications} /> Email me about mentions, invitations, and reminders</label>
        {!user.emailVerified && <p className="muted">Complete a password reset to verify your email address before email notifications can be delivered.</p>}
        <button className="primary">Save preferences</button>
      </form>
    </div>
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
