import { useState } from 'react'
import { useDispatch } from 'react-redux'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { CalendarDays, Eye, EyeOff, MessagesSquare, Video } from 'lucide-react'
import { api, errorText, setToken } from '../services/api.js'
import { setUser } from '../store/index.js'

const labels = { login: 'Sign in', register: 'Create account', forgot: 'Reset your password', reset: 'Choose a new password' }

export function AuthPage({ mode }) {
  const dispatch = useDispatch()
  const navigate = useNavigate()
  const { hash } = useLocation()
  const [query] = useSearchParams()
  const [result, setResult] = useState({})
  const [busy, setBusy] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  async function submit(event) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setResult({})
    const values = Object.fromEntries(new FormData(event.currentTarget))
    if (mode === 'reset') values.token = new URLSearchParams(hash.slice(1)).get('token') || query.get('token')
    try {
      const { data } = await api.post('/auth/' + mode, values)
      if (data?.token) {
        setToken(data.token)
        dispatch(setUser(data.user))
        const destination = sessionStorage.getItem('relay.return')
        navigate(destination?.startsWith('/') && !destination.startsWith('//') && !destination.includes(String.fromCharCode(92)) ? destination : '/', { replace: true })
        sessionStorage.removeItem('relay.return')
      } else if (mode === 'reset') navigate('/login', { replace: true })
      else setResult({ message: data.message })
    } catch (error) {
      setResult({ error: errorText(error) })
    } finally {
      setBusy(false)
    }
  }

  return <main className="auth-page">
    <div className="auth-frame">
    <aside className="auth-intro" aria-label="Relay workspace">
      <div className="wordmark"><img className="relay-mark" src="/relay.svg" width="32" height="32" alt="" /> Relay</div>
      <div><h2>Work together in Relay</h2>
        <ul className="stack"><li><MessagesSquare size={20} aria-hidden="true" /> Conversations and channels</li>
          <li><Video size={20} aria-hidden="true" /> Audio, video, and screen sharing</li>
          <li><CalendarDays size={20} aria-hidden="true" /> Meetings and reminders</li></ul>
      </div>
    </aside>
    <section className="auth-card" aria-labelledby="auth-title">
      <div className="wordmark"><img className="relay-mark" src="/relay.svg" width="32" height="32" alt="" /> Relay</div>
      <h1 id="auth-title">{labels[mode]}</h1>
      <form className="stack" onSubmit={submit}>
        {mode === 'register' && <label>Name<input name="name" autoComplete="name" required maxLength={80} /></label>}
        {mode !== 'reset' && <label>Email<input name="email" type="email" autoComplete="email" required /></label>}
        {mode !== 'forgot' && <label>Password<span className="password-field"><input name="password" aria-label="Password" type={showPassword ? 'text' : 'password'} minLength={mode === 'login' ? undefined : 10}
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required /><button type="button" aria-label={showPassword ? 'Hide password' : 'Show password'}
            onClick={() => setShowPassword(!showPassword)}>{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button></span></label>}
        {result.error && <p className="error" role="alert">{result.error}</p>}
        {result.message && <p role="status">{result.message}</p>}
        <button className="primary" disabled={busy}>{busy ? 'Working…' : mode === 'forgot' ? 'Send reset link' : labels[mode]}</button>
      </form>
      <div className="auth-links">
        {mode === 'login' ? <><Link to="/register">Create an account</Link><Link to="/forgot">Forgot password?</Link></> : <Link to="/login">Back to sign in</Link>}
      </div>
    </section>
    </div>
  </main>
}
