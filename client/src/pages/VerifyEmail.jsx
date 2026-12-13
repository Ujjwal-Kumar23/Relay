import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, MailCheck } from 'lucide-react'
import { api, errorText } from '../services/api.js'
import { nameTaken } from '../../../shared/user-name.mjs'

export function VerifyEmail({ challenge, onResend, onVerified, onEdit, onNameTaken }) {
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [now, setNow] = useState(Date.now)
  const title = useRef(null)
  useEffect(() => {
    title.current?.focus()
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const remaining = Math.max(0, Math.ceil((Date.parse(challenge.resendAt) - now) / 1000))
  const expired = now >= Date.parse(challenge.expiresAt)

  async function request(action) {
    if (busy) return
    setBusy(action)
    setError('')
    setMessage('')
    try {
      const { data } = await api.post('/auth/register/' + action, {
        verificationId: challenge.verificationId, ...(action === 'verify' && { code }),
      })
      if (action === 'cancel') onEdit()
      else if (action === 'verify') onVerified(data)
      else {
        setCode('')
        onResend(data)
        setMessage('A new code was sent.')
      }
    } catch (failure) {
      const detail = errorText(failure)
      if (detail === nameTaken) onNameTaken()
      else setError(detail)
    } finally {
      setBusy('')
    }
  }

  return <>
    <div>
      <span className="verification-icon"><MailCheck size={23} aria-hidden="true" /></span>
      <h1 id="auth-title" ref={title} tabIndex={-1}>Verify your email</h1>
      <p className="emerald-subtitle verification-address" id="verification-help">
        Enter the six-digit code sent to <strong>{challenge.email}</strong>. It expires in 5 minutes.
      </p>
    </div>
    <form className="stack" onSubmit={(event) => {
      event.preventDefault()
      if (!expired && code.length === 6) void request('verify')
    }}>
      <label>Verification code
        <input className="verification-code" name="code" type="text" inputMode="numeric"
          autoComplete="one-time-code" pattern="[0-9]{6}" required value={code}
          aria-describedby="verification-help" aria-invalid={Boolean(error)}
          onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      {expired && <p role="status">This code has expired. Request a new code.</p>}
      <button className="primary" disabled={Boolean(busy) || expired || code.length !== 6}>
        {busy === 'verify' ? 'Verifying…' : 'Verify and create account'}<ArrowRight size={17} aria-hidden="true" />
      </button>
      <div className="verification-actions">
        <button type="button" disabled={Boolean(busy)} onClick={() => request('cancel')}>
          <ArrowLeft size={16} aria-hidden="true" /> {busy === 'cancel' ? 'Returning…' : 'Edit email'}
        </button>
        <button type="button" disabled={Boolean(busy) || remaining > 0} onClick={() => request('resend')}>
          {busy === 'resend' ? 'Sending…' : remaining ? `Resend in ${remaining}s` : 'Resend code'}
        </button>
      </div>
    </form>
  </>
}
