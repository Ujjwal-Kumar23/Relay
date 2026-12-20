import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Bell, X } from 'lucide-react'
import { useDispatch } from 'react-redux'
import { setUser } from '../store/index.js'
import { api } from '../services/api.js'
import { useFeedback } from '../context/feedback.jsx'
import {
  allNotifications, categories, currentPermission, prepareNotifications, requestDesktopPermission, setNotificationPreferences,
  logNotificationFailure, notificationDiagnostics, showDesktop, useNotificationPermission, useNotificationPreferences, usePermissionBanner,
} from '../services/notifications.js'

function useEnableAll(user) {
  const dispatch = useDispatch()
  const act = useFeedback()
  return async () => {
    const permission = await requestDesktopPermission()
    if (!user.notifications) {
      const response = await act(() => api.patch('/auth/me', { notifications: true }))
      if (!response) return null
      dispatch(setUser(response.data))
    }
    setNotificationPreferences(user.id, { ...allNotifications, desktop: permission === 'granted' })
    if (permission === 'granted') prepareNotifications()
    return permission
  }
}

export function NotificationBanner({ user, openSettings }) {
  const permission = useNotificationPermission()
  const banner = usePermissionBanner()
  const enable = useEnableAll(user)
  const [pending, setPending] = useState(false)
  if (permission !== 'default' || banner.never || banner.dismissed) return null
  return <aside className="notification-banner" aria-label="Desktop notification permission">
    <Bell size={16} aria-hidden="true" />
    <p>Relay needs your permission to enable desktop notifications for important messages.</p>
    <div className="notification-banner-actions">
      <button className="notification-enable" disabled={pending} onClick={async () => {
        setPending(true)
        const result = await enable()
        banner.hide(false)
        if (result !== 'granted') openSettings('notifications')
        setPending(false)
      }}>Enable notifications</button>
      <Link to="/settings#notifications" onClick={event => { event.preventDefault(); openSettings('notifications') }}>Customize notifications</Link>
      <button onClick={() => banner.hide(true)}>Never ask on this computer</button>
      <button aria-label="Close notification banner" onClick={() => banner.hide(false)}><X size={17} /></button>
    </div>
  </aside>
}

export function NotificationSettings({ user, onEnabled }) {
  const dispatch = useDispatch()
  const act = useFeedback()
  const options = useNotificationPreferences(user)
  const permission = useNotificationPermission()
  const banner = usePermissionBanner()
  const enable = useEnableAll(user)
  const [pending, setPending] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [testing, setTesting] = useState(false)
  const [diagnostics, setDiagnostics] = useState([])
  const update = (fields) => setNotificationPreferences(user.id, { ...options, ...fields })
  const toggle = (key, label) => <label className="line" key={key}>
    <input type="checkbox" checked={options[key]} onChange={async (event) => {
      const checked = event.target.checked
      if (key === 'desktop' && checked) {
        const granted = await requestDesktopPermission()
        update({ desktop: granted === 'granted' })
        if (granted === 'granted') prepareNotifications()
      } else update({ [key]: checked })
    }} />{label}
  </label>
  return <section id="notifications" className="stack notification-settings">
    <h3>Browser alerts</h3>
    <p className="muted">These controls apply immediately. Cancel does not undo permission, alert or sound changes.</p>
    <p className="muted">Browser permission: <strong>{permission}</strong></p>
    {permission !== 'granted' && <p className="muted">To allow desktop notifications, open the site settings beside the address bar, allow notifications for Relay, then return here.</p>}
    {user.status === 'Do Not Disturb' && <p className="muted">Do Not Disturb silences desktop notifications and sounds.</p>}
    <div className="line">
      <button type="button" disabled={pending} onClick={async () => {
        setPending(true)
        const result = await enable()
        setPending(false)
        if (!result) return setFeedback('Could not enable account notifications. Please retry.')
        onEnabled()
        setFeedback(result === 'granted' ? 'All notifications enabled.' : 'In-browser notifications enabled. Desktop alerts need browser permission.')
      }}>Enable all notifications</button>
      <button type="button" onClick={() => { update({ master: false, desktop: false, sound: false }); setFeedback('Alerts disabled.') }}>Disable all notifications</button>
    </div>
    <div className="notification-options">
      {toggle('master', 'All notification alerts')}
      {toggle('desktop', 'Desktop notifications')}
      {Object.entries(categories).map(([key, label]) => toggle(key, label))}
      {toggle('sound', 'Notification sounds')}
      {toggle('preview', 'Show message preview')}
    </div>
    <label>Sound tone<select disabled={pending} value={user.sound === 'soft' ? 'soft' : 'chime'} onChange={async (event) => {
      setPending(true)
      const response = await act(() => api.patch('/auth/me', { sound: event.target.value }))
      setPending(false)
      if (!response) setFeedback('Could not save your sound. Please retry.')
      if (response) dispatch(setUser(response.data))
    }}><option value="soft">Soft</option><option value="chime">Chime</option></select></label>
    <div className="line">
      <button type="button" disabled={testing || permission !== 'granted'} onClick={async () => {
        if (currentPermission() !== 'granted') return
        setTesting(true)
        try {
          await showDesktop('Relay \u2014 Test notification', { body: 'Notifications are ready on this browser.', tag: 'relay-test',
            data: { path: '/activity', account: user.id } })
          setFeedback('Test notification sent to the browser. If it does not appear, check Windows notification settings for this browser.')
        } catch (error) {
          logNotificationFailure('test-failed', error)
          setFeedback('The browser rejected the test notification. Open delivery diagnostics for details.')
        } finally {
          setTesting(false)
          setDiagnostics(notificationDiagnostics())
        }
      }}>Send test notification</button>
      {banner.never && <button type="button" onClick={banner.reset}>Show permission banner again</button>}
    </div>
    {feedback && <p role="status">{feedback}</p>}
    <details onToggle={(event) => { if (event.currentTarget.open) setDiagnostics(notificationDiagnostics()) }}>
      <summary>Delivery diagnostics</summary>
      <button type="button" onClick={() => setDiagnostics(notificationDiagnostics())}>Refresh diagnostics</button>
      <ul>{diagnostics.slice(-12).reverse().map(({ stage, at, ...details }, index) =>
        <li key={index}><code>{at} {stage} {Object.values(details).join(' ')}</code></li>)}</ul>
      <p className="muted">Browser acceptance confirms that Relay submitted the notification. In Windows, check System &gt; Notifications, browser banners, and Do not disturb if no alert appears.</p>
    </details>
  </section>
}
