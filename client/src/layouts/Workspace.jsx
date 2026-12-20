import { Settings } from '../pages/Settings.jsx'
import { applyMotion, preferences } from '../services/devicePreferences.js'
import { useDecision } from '../context/overlays.jsx'
import { SearchField } from '../components/SearchField.jsx'
import { MenuDetails } from '../components/MenuDetails.jsx'
import { NotificationBanner } from '../components/NotificationSettings.jsx'
import { useUnread } from '../hooks/useUnread.js'
import { UnreadBadge } from '../components/UnreadBadge.jsx'
import { WorkspaceError } from '../components/WorkspaceError.jsx'
import { useNotificationSound } from '../hooks/useNotificationSound.js'
import { useLoad } from '../hooks/useLoad.js'
import { useConnection, useEvent } from '../context/realtime.jsx'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useDispatch, useSelector } from 'react-redux'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { Bell, CalendarDays, Files, Menu, MessagesSquare, PanelLeftClose, PanelLeftOpen, Shield, Users, Video } from 'lucide-react'
import { api, getToken, setToken } from '../services/api.js'
import { setUser } from '../store/index.js'
import { useFeedback } from '../context/feedback.jsx'
import { ProfileMenu } from '../components/ProfileMenu.jsx'

const destinations = [
  ['/', 'Chat', MessagesSquare], ['/teams', 'Teams', Users], ['/meetings', 'Meetings', Video],
  ['/calendar', 'Calendar', CalendarDays], ['/files', 'Files', Files], ['/activity', 'Activity', Bell],
]

export function Workspace() {
  const ask = useDecision()
  const user = useSelector((state) => state.account.user)
  const dispatch = useDispatch()
  const navigate = useNavigate()
  const location = useLocation()
  const act = useFeedback()
  const [windowCategory, openSettings] = useState(null)
  const [preview, setPreview] = useState(null)
  const direct = location.pathname === '/settings'
  const category = direct ? location.hash.slice(1) || 'appearance' : windowCategory
  const theme = preview || user.theme
  useLayoutEffect(() => {
    applyMotion(preferences(user.id).reduce)
    return () => applyMotion(false)
  }, [user.id])
  useLayoutEffect(() => {
    openSettings(null)
    setPreview(null)
  }, [location.key])
  const [query, setQuery] = useState('')
  const search = useRef(null)
  const workspace = useRef(null)
  const content = useRef(null)
  useLayoutEffect(() => {
    // Mobile keyboards can resize only the visual viewport. Leave pinch zoom alone.
    const viewport = window.visualViewport
    if (!viewport) return
    const resize = () => {
      if (viewport.scale === 1) workspace.current.style.setProperty('--workspace-height', viewport.height + 'px')
    }
    resize()
    viewport.addEventListener('resize', resize)
    return () => viewport.removeEventListener('resize', resize)
  }, [])
  useLayoutEffect(() => {
    content.current.scrollTop = 0
  }, [location.pathname, location.hash])
  const [onboarding, showOnboarding] = useState(false)
  const [railHidden, setRailHidden] = useState(() => {
    try { return localStorage.getItem('relay.railHidden') === 'true' } catch { return false }
  })
  useNotificationSound(user, location.pathname, navigate)
  useEffect(() => {
    const handler = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.code === 'KeyK') {
        event.preventDefault()
        search.current?.focus()
      }
      if (event.key === 'Escape' && !event.defaultPrevented) {
        const menu = document.activeElement?.closest('details[open]')
        if (menu) { menu.open = false; menu.querySelector('summary')?.focus() }
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])
  const connection = useConnection()
  const [dark, setDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches)
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)')
    const update = () => setDark(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  const refreshId = useRef(0)
  const refresh = async () => {
    const request = ++refreshId.current
    const token = getToken()
    const response = await api.get('/auth/me').catch(() => null)
    if (response && request === refreshId.current && token === getToken()) dispatch(setUser(response.data))
  }
  useEvent('connect', refresh)
  useEvent('account:changed', refresh)
  useEvent('profile:changed', id => { if (id === user.id) refresh() })
  const unread = useUnread()
  const activity = useLoad('/activity/unread')
  useEvent('activity', activity.scheduleReload)
  const counts = { Chat: unread?.chat, Teams: unread?.teams, Activity: activity.data?.unread }
  const nav = user.role === 'admin' ? [...destinations, ['/admin', 'Admin', Shield]] : destinations

  const navigation = (mobile = false) => <nav className={mobile ? 'mobile-links' : 'rail'} aria-label="Workspace"
    id={mobile ? undefined : 'workspace-rail'} inert={!mobile && railHidden} aria-hidden={!mobile && railHidden ? true : undefined}>
    {nav.map(([path, label, Icon]) => <NavLink key={path} to={path} end={path === '/'}
      className={({ isActive }) => isActive || (label === 'Chat' && location.pathname.startsWith('/chat/')) ? 'active' : undefined}
      aria-label={label} aria-description={counts[label] > 0 ? counts[label] + ' unread' : undefined}
      onClick={mobile ? (event) => { event.currentTarget.closest('details').open = false } : undefined}>
      <Icon size={20} />{label}<UnreadBadge className="rail-count" aria-hidden="true" count={counts[label]} />
    </NavLink>)}
  </nav>
  const menuCount = (unread?.total || 0) + (activity.data?.unread || 0)

  async function logout() {
    if (!await ask('Sign out?', 'You will need to sign in again on this device.', 'Sign out')) return
    if (!await act(() => api.post('/auth/logout'))) return
    setToken(null)
    dispatch(setUser(null))
    navigate('/login')
  }

  function toggleRail() {
    const hidden = !railHidden
    setRailHidden(hidden)
    try { localStorage.setItem('relay.railHidden', String(hidden)) } catch { /* Keep the current tab usable when storage is unavailable. */ }
  }

  return <div ref={workspace} className="workspace" data-theme={theme === 'system' ? (dark ? 'dark' : 'light') : theme} data-rail-hidden={railHidden}>
    <a className="skip" href="#content">Skip to content</a>
    <header className="topbar">
      <MenuDetails className="mobile-navigation">
        <summary aria-label="Open navigation" aria-description={menuCount ? menuCount + ' unread' : undefined}>
          <Menu size={21} /><UnreadBadge className="rail-count" aria-hidden="true" count={menuCount} />
        </summary>
        {navigation(true)}
      </MenuDetails>
      <div className="workspace-brand">
        <Link to="/" className="wordmark"><img className="relay-mark" src="/relay.svg" width="32" height="32" alt="" /> Relay</Link>
        <button type="button" className="rail-toggle" aria-controls="workspace-rail" aria-expanded={!railHidden}
          aria-label={railHidden ? 'Show navigation' : 'Hide navigation'} title={railHidden ? 'Show navigation' : 'Hide navigation'} onClick={toggleRail}>
          {railHidden ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
          {railHidden && <UnreadBadge className="rail-count" aria-hidden="true" count={menuCount} />}
        </button>
      </div>
      <form className="search" role="search" onSubmit={(event) => {
        event.preventDefault()
        if (query.trim()) navigate('/search?q=' + encodeURIComponent(query.trim()))
      }}>
        <SearchField inputRef={search} value={query} onChange={setQuery} label="Search workspace"
          aria-keyshortcuts="Control+Shift+K Meta+Shift+K" />
      </form>
      <ProfileMenu openSettings={openSettings} user={user} logout={logout} guide={() => showOnboarding(true)} />
    </header>
    <NotificationBanner openSettings={openSettings} user={user} />
    {navigation()}
    <main ref={content} id="content" className="content" tabIndex={-1}>
      {(!user.onboarded || onboarding) && <details className="onboarding" open={onboarding}>
        <summary>Getting started with Relay</summary>
        <div className="stack">
          <div className="line"><Link to="/">Start a chat</Link><Link to="/teams">Browse teams</Link><button onClick={() => openSettings('account')}>Set your availability</button></div>
          <p>Use Ctrl+Shift+K or Command+Shift+K to focus workspace search. Enter sends a chat draft. Shift+Enter starts a new line. Escape closes a focused menu.</p>
          <button onClick={async () => {
            const response = await act(() => api.patch('/auth/me', { onboarded: true }))
            if (response) { dispatch(setUser(response.data)); showOnboarding(false) }
          }}>Dismiss guide</button>
        </div>
      </details>}
      {['offline', 'reconnecting', 'unavailable'].includes(connection?.state) && <div className="connection-banner line split" role="status">
        <span>{connection.state === 'offline' ? 'You’re offline. Drafts stay open in this tab.' : 'Live updates are reconnecting.'}</span>
        {connection.state === 'unavailable' && <button onClick={connection.reconnect}>Retry live connection</button>}
      </div>}
      <WorkspaceError path={location.pathname}><Outlet /></WorkspaceError>
    </main>
    {category && <Settings key={category} initial={category} preview={setPreview} close={() => {
      setPreview(null)
      openSettings(null)
      if (direct) navigate('/', { replace: true })
    }} />}
  </div>
}
