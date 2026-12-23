import { TabTitleProvider } from './context/TabTitle.jsx'
import { waitForRelay } from './services/readiness.js'
import { IncomingCall, Meetings } from './pages/Meetings.jsx'
import { Teams } from './pages/Teams.jsx'
import { RealtimeProvider } from './context/realtime.jsx'
import { Chat } from './pages/Chat.jsx'
import { Search } from './pages/Search.jsx'
import { lazy, Suspense, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Provider, useDispatch, useSelector } from 'react-redux'
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import { api, getToken, setToken } from './services/api.js'
import { setUser, store } from './store/index.js'
import { FeedbackProvider } from './context/feedback.jsx'
import { Workspace } from './layouts/Workspace.jsx'
import { AuthPage } from './pages/Auth.jsx'
import { Empty } from './components/States.jsx'
import './styles.css'
import './layouts/WorkspaceGlass.css'
import './MicroAnimations.css'
import './SoftGlass.css'
import { OverlayProvider } from './context/overlays.jsx'

const Admin = lazy(() => import('./pages/Admin.jsx').then((module) => ({ default: module.Admin })))
const Activity = lazy(() => import('./pages/Activity.jsx').then((module) => ({ default: module.Activity })))
const FilesPage = lazy(() => import('./pages/Files.jsx').then((module) => ({ default: module.FilesPage })))
const Calendar = lazy(() => import('./pages/Calendar.jsx').then((module) => ({ default: module.Calendar })))

function Protected() {
  const { user, loading } = useSelector((state) => state.account)
  const location = useLocation()
  useEffect(() => {
    if (!loading && !user && location.pathname !== '/') sessionStorage.setItem('relay.return', location.pathname + location.search)
  }, [loading, user, location.pathname, location.search])
  if (loading) return <div className="page" role="status" aria-label="Signing in">Connecting to Relay and restoring your session...</div>
  return user ? <Outlet /> : <Navigate to="/login" replace />
}

function App() {
  const dispatch = useDispatch()
  const [sessionError, setSessionError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setSessionError(false)
    const token = getToken()
    if (!token) dispatch(setUser(null))
    else waitForRelay(controller.signal).then(() => api.get('/auth/me', { signal: controller.signal })).then(({ data }) => {
      if (!controller.signal.aborted && getToken() === token) dispatch(setUser(data))
    }).catch((error) => {
      if (!controller.signal.aborted && getToken() === token && error.response?.status !== 401) setSessionError(true)
    })
    const interceptor = api.interceptors.response.use((response) => response, (error) => {
      if (error.response?.status === 401 && getToken() && error.config?.headers?.Authorization === 'Bearer ' + getToken() && !['/auth/login', '/auth/register'].includes(error.config?.url)) {
        setToken(null)
        dispatch(setUser(null))
      }
      return Promise.reject(error)
    })
    return () => {
      controller.abort()
      api.interceptors.response.eject(interceptor)
    }
  }, [dispatch, attempt])
  if (sessionError) return <main className="auth-page"><section className="auth-card">
    <h1>Couldn’t restore your session</h1><p>Check your connection, then try again.</p>
    <button className="primary" onClick={() => setAttempt((value) => value + 1)}>Retry connection</button>
    <button onClick={() => { setToken(null); dispatch(setUser(null)); setSessionError(false) }}>Use another account</button>
  </section></main>
  return <Suspense fallback={<div className="skeleton page" role="status" aria-label="Loading page" />}><Routes>
    {['login', 'register', 'forgot', 'reset'].map((mode) => <Route key={mode} path={mode} element={<AuthPage key={mode} mode={mode} />} />)}
    <Route element={<Protected />}><Route element={<RealtimeProvider><IncomingCall /><Workspace /></RealtimeProvider>}>
      <Route index element={<Chat />} /><Route path="chat/:conversationId" element={<Chat />} /><Route path="search" element={<Search />} />
      <Route path="teams" element={<Teams />} /><Route path="teams/:teamId" element={<Teams />} /><Route path="meetings" element={<Meetings />} /><Route path="meetings/:meetingId" element={<Meetings />} /><Route path="calendar" element={<Calendar />} /><Route path="files" element={<FilesPage />} /><Route path="activity" element={<Activity />} /><Route path="admin" element={<Admin />} /><Route path="settings" element={<Chat />} />
      <Route path="*" element={<Empty title="Page unavailable" />} />
    </Route></Route>
  </Routes></Suspense>
}

createRoot(document.getElementById('root')).render(<Provider store={store}><BrowserRouter><FeedbackProvider><OverlayProvider><TabTitleProvider><App /></TabTitleProvider></OverlayProvider></FeedbackProvider></BrowserRouter></Provider>)
