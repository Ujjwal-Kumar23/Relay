import { useEffect, useRef, useState } from 'react'
import { useDispatch } from 'react-redux'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowRight, CalendarDays, Eye, EyeOff, LockKeyhole, Mail, MessagesSquare, Send, Users, Video } from 'lucide-react'
import { waitForRelay } from '../services/readiness.js'
import { api, errorText, setToken } from '../services/api.js'
import { setUser } from '../store/index.js'
import { useNameAvailability } from '../hooks/useNameAvailability.js'
import { NameAvailability } from '../components/NameAvailability.jsx'
import { nameTaken, userNameKey } from '../../../shared/user-name.mjs'
import { VerifyEmail } from './VerifyEmail.jsx'
import './EmeraldLogin.css'

const labels = { login: 'Sign in', register: 'Create account', forgot: 'Reset your password', reset: 'Choose a new password' }

function LoginIntro() {
  return <aside className="emerald-intro" aria-label="Relay workspace">
    <div className="emerald-orbit" aria-hidden="true">
      <div className="emerald-ring ring-first" />
      <div className="emerald-ring ring-second" />
      <div className="emerald-ring ring-dashed" />
      <i className="emerald-particle particle-first" />
      <i className="emerald-particle particle-second" />
      <i className="emerald-particle particle-third" />
      <div className="emerald-emblem"><img src="/relay.svg" alt="" /></div>
      <div className="emerald-icon icon-chat"><MessagesSquare /></div>
      <div className="emerald-icon icon-video"><Video /></div>
      <div className="emerald-icon icon-team"><Users /></div>
      <div className="emerald-icon icon-send"><Send /></div>
    </div>
    <h2>Work together.<br /><span>Move forward.</span></h2>
    <p>Connect. Communicate. Collaborate.</p>
  </aside>
}

export function AuthPage({ mode }) {
  const dispatch = useDispatch()
  const navigate = useNavigate()
  const { hash } = useLocation()
  const [query] = useSearchParams()
  const [result, setResult] = useState({})
  const [busy, setBusy] = useState(false)
  const attempt = useRef(null)
  const [starting, setStarting] = useState(false)
  useEffect(() => () => attempt.current?.abort(), [])
  const [showPassword, setShowPassword] = useState(false)
  const [name, setName] = useState('')
  const [challenge, setChallenge] = useState(null)
  const [registrationEmail, setRegistrationEmail] = useState('')
  const registration = mode === 'register'
  const nameAvailability = useNameAvailability(name, registration ? '/auth/name-availability' : null)
  const login = mode === 'login'
  const verifying = registration && challenge
  const emerald = login || verifying
  function complete(data) {
    setToken(data.token)
    dispatch(setUser(data.user))
    const destination = sessionStorage.getItem('relay.return')
    navigate(destination?.startsWith('/') && !destination.startsWith('//') && !destination.includes(String.fromCharCode(92)) ? destination : '/', { replace: true })
    sessionStorage.removeItem('relay.return')
  }
  async function submit(event) {
    event.preventDefault()
    const values = Object.fromEntries(new FormData(event.currentTarget))
    if (busy || attempt.current || (registration && (nameAvailability.status !== 'available' || typeof values.name !== 'string' ||
      userNameKey(values.name) !== userNameKey(name)))) return
    setBusy(true)
    setResult({})
    if (mode === 'reset') values.token = new URLSearchParams(hash.slice(1)).get('token') || query.get('token')
    const controller = new AbortController()
    attempt.current = controller
    let timer
    try {
      if (login) {
        timer = setTimeout(() => setStarting(true), 800)
        await waitForRelay(controller.signal)
        clearTimeout(timer)
        setStarting(false)
      }
      const { data } = await api.post('/auth/' + mode, values, { signal: controller.signal })
      if (data?.token) complete(data)
      else if (registration && data?.verificationId) {
        setRegistrationEmail(data.email)
        setShowPassword(false)
        setChallenge(data)
      } else if (mode === 'reset') navigate('/login', { replace: true })
      else setResult({ message: data.message })
    } catch (error) {
      if (controller.signal.aborted) return
      const message = login && (['ERR_NETWORK', 'ECONNABORTED'].includes(error.code) || error.response?.status >= 500)
        ? 'Relay could not confirm sign-in. Please try again in a moment.'
        : errorText(error)
      if (registration && message === nameTaken) nameAvailability.markTaken(values.name)
      else setResult({ error: message })
    } finally {
      clearTimeout(timer)
      attempt.current = null
      setStarting(false)
      setBusy(false)
    }
  }

  const email = <input name="email" readOnly={login && busy} type="email" autoComplete="email" defaultValue={registration ? registrationEmail : undefined} required />
  return <main className={emerald ? 'auth-page emerald-login' : 'auth-page'}>
    <div className={emerald ? 'emerald-layout' : 'auth-frame'}>
    {emerald ? <LoginIntro /> : <aside className="auth-intro" aria-label="Relay workspace">
      <div className="wordmark"><img className="relay-mark" src="/relay.svg" width="32" height="32" alt="" /> Relay</div>
      <div><h2>Work together in Relay</h2>
        <ul className="stack"><li><MessagesSquare size={20} aria-hidden="true" /> Conversations and channels</li>
          <li><Video size={20} aria-hidden="true" /> Audio, video, and screen sharing</li>
          <li><CalendarDays size={20} aria-hidden="true" /> Meetings and reminders</li></ul>
      </div>
    </aside>}
    <section className="auth-card" aria-labelledby="auth-title">
      <div className="wordmark"><img className="relay-mark" src="/relay.svg" width="32" height="32" alt="" /> Relay</div>
      {verifying ? <VerifyEmail challenge={challenge} onResend={setChallenge} onVerified={complete}
        onEdit={() => setChallenge(null)} onNameTaken={() => {
          setChallenge(null)
          nameAvailability.markTaken(name)
        }} /> : <>
      {login ? <div><h1 id="auth-title">Welcome back</h1>
        <p className="emerald-subtitle">Sign in to your workspace.</p></div> : <h1 id="auth-title">{labels[mode]}</h1>}
      <form className="stack" onSubmit={submit}>
        {registration && <div className="stack">
          <label>Name<input name="name" autoComplete="name" required maxLength={80} value={name}
            aria-invalid={nameAvailability.status === 'taken'} aria-describedby="name-availability"
            onChange={(event) => setName(event.target.value)} /></label>
          <NameAvailability status={nameAvailability.status} />
        </div>}
        {mode !== 'reset' && <label>Email{login ? <span className="emerald-input"><Mail aria-hidden="true" />{email}</span> : email}</label>}
        {mode !== 'forgot' && <label>Password<span className={'password-field' + (login ? ' emerald-input' : '')}>{login && <LockKeyhole aria-hidden="true" />}
          <input name="password" readOnly={login && busy} aria-label="Password" type={showPassword ? 'text' : 'password'} minLength={mode === 'login' ? undefined : 10}
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required /><button type="button" aria-label={showPassword ? 'Hide password' : 'Show password'}
            onClick={() => setShowPassword(!showPassword)}>{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button></span></label>}
        {starting && <p role="status" className="emerald-subtitle">Connecting to Relay. The server may be starting up. Sign-in will continue automatically when the server is ready.</p>}
        {result.error && <p className="error" role="alert">{result.error}</p>}
        {result.message && <p role="status">{result.message}</p>}
        <button className="primary" disabled={busy || (registration && nameAvailability.status !== 'available')}>{busy ? (login ? (starting ? 'Connecting...' : 'Signing in...') : 'Working\u2026') : mode === 'forgot' ? 'Send reset link' : labels[mode]}
          {login && !busy && <ArrowRight size={17} aria-hidden="true" />}</button>
      </form>
      <div className="auth-links">
        {mode === 'login' ? <><Link to="/register">Create an account</Link><Link to="/forgot">Forgot password?</Link></> : <Link to="/login">Back to sign in</Link>}
      </div>
      </>}
    </section>
    </div>
    {login && <footer className="emerald-footer">YOUR WORKSPACE. CONNECTED.</footer>}
  </main>
}
