import { reduceMotion } from '../services/devicePreferences.js'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useDispatch } from 'react-redux'
import { Camera, CircleCheck, Mail, MapPin, MessageSquareText, Pencil, X } from 'lucide-react'
import { useDecision } from '../context/overlays.jsx'
import { useNameAvailability } from '../hooks/useNameAvailability.js'
import { api, errorText } from '../services/api.js'
import { setUser } from '../store/index.js'
import { nameTaken } from '../../../shared/user-name.mjs'
import { Avatar } from './Avatar.jsx'
import { NameAvailability } from './NameAvailability.jsx'
import './MyProfile.css'

export function MyProfile({ user, close }) {
  const dialog = useRef(null)
  const photo = useRef(null)
  const edit = useRef(null)
  const ask = useDecision()
  const dispatch = useDispatch()
  const [draft, setDraft] = useState(null)
  const [picture, setPicture] = useState(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState(null)
  const nameChanged = draft && draft.name !== draft.originalName
  const messageChanged = draft && draft.message !== draft.originalMessage
  const dirty = picture || nameChanged || messageChanged
  const check = useNameAvailability(draft?.name || '', nameChanged ? '/auth/me/name-availability' : null)
  const canSave = dirty && !busy && (!nameChanged || check.status === 'available')

  useLayoutEffect(() => {
    const panel = dialog.current
    panel.showModal()
    return () => panel.close()
  }, [])
  useEffect(() => () => { if (picture) URL.revokeObjectURL(picture.url) }, [picture])

  function finish() {
    setDraft(null)
    setPicture(null)
    setNotice(null)
    requestAnimationFrame(() => edit.current?.focus({ preventScroll: true }))
  }

  async function dismiss(cancelEdit = false) {
    if (busy) return
    if (dirty && !await ask('Discard changes?', 'Your unsaved profile changes will be lost.', 'Discard', { danger: true })) return
    if (cancelEdit) return finish()
    const panel = dialog.current
    if (!panel) return
    if (!reduceMotion()) {
      await panel.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(6px) scale(.98)' }],
        { duration: 170, easing: 'ease-in', fill: 'forwards' }).finished.catch(() => {})
    }
    close()
  }

  function choose(event) {
    const file = event.target.files[0]
    event.target.value = ''
    if (!file) return
    setNotice(null)
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type) || file.size > 1048576) {
      setNotice({ error: true, text: 'Choose a PNG, JPEG, WebP or GIF up to 1 MB.' })
      return
    }
    setPicture({ file, url: URL.createObjectURL(file) })
  }

  async function save(event) {
    event.preventDefault()
    if (!canSave) return
    setBusy(true)
    setNotice(null)
    let savedText = false
    try {
      if (nameChanged || messageChanged) {
        const { data } = await api.patch('/auth/me', {
          ...(nameChanged && { name: draft.name }),
          ...(messageChanged && { statusMessage: draft.message, statusMessageDuration: 'keep' }),
        })
        dispatch(setUser(data))
        savedText = true
        setDraft({ name: data.name, originalName: data.name, message: data.statusMessage || '', originalMessage: data.statusMessage || '' })
      }
      if (picture) {
        const { data } = await api.put('/auth/me/avatar', picture.file, { headers: { 'Content-Type': picture.file.type } })
        dispatch(setUser(data))
      }
      finish()
      setNotice({ text: 'Profile saved' })
    } catch (error) {
      if (error.response?.data?.error === nameTaken) check.markTaken(draft.name)
      setNotice({ error: true, text: (savedText ? 'Profile details saved. Photo upload failed. ' : '') + errorText(error) })
    } finally {
      setBusy(false)
    }
  }

  return <dialog ref={dialog} className="my-profile" aria-labelledby="my-profile-title"
    onCancel={event => { event.preventDefault(); void dismiss() }}
    onClick={event => { if (event.target === event.currentTarget) void dismiss() }}>
    <section>
      <div className="profile-banner">
        <h2 id="my-profile-title">My Profile</h2>
        <button aria-label="Close profile" disabled={busy} onClick={() => dismiss()}><X size={18} /></button>
      </div>
      <div className="profile-body">
        <div className="profile-actions">
          <div className="profile-portrait">
            {picture ? <img src={picture.url} alt="Profile photo preview" /> : <Avatar user={user} />}
            <span className="presence-dot" data-status={user.status} aria-hidden="true" />
          </div>
          {draft ? <>
            <input hidden type="file" ref={photo} accept="image/png,image/jpeg,image/webp,image/gif" onChange={choose} />
            <button disabled={busy} onClick={() => photo.current.click()}><Camera size={15} />Change photo</button>
          </> : <button ref={edit} onClick={() => {
            setNotice(null)
            setDraft({ name: user.name, originalName: user.name, message: user.statusMessage || '', originalMessage: user.statusMessage || '' })
          }}><Pencil size={14} />Edit Profile</button>}
        </div>
        {draft ? <form className="stack" onSubmit={save}>
          <div>
            <label>Display name<input autoFocus required maxLength={80} disabled={busy} value={draft.name}
              aria-invalid={check.status === 'taken'} aria-describedby="profile-name-check"
              onChange={e => setDraft({ ...draft, name: e.target.value })} /></label>
            <NameAvailability id="profile-name-check" status={check.status} />
          </div>
          <label>Status message<input maxLength={120} disabled={busy} value={draft.message}
            placeholder="What should people know?" onChange={e => setDraft({ ...draft, message: e.target.value })} /></label>
          {user.statusMessageUntil && draft.message && <small>Clears {new Date(user.statusMessageUntil).toLocaleString()}</small>}
          <div className="line">
            <button type="button" disabled={busy} onClick={() => dismiss(true)}>Cancel</button>
            <button className="primary" disabled={!canSave}>{busy ? 'Saving…' : 'Save changes'}</button>
          </div>
        </form> : <>
          <h3>{user.name}</h3>
          <p className="muted">{user.role === 'admin' ? 'Workspace administrator' : 'Workspace member'}</p>
          <dl>
            {[[Mail, 'Email', user.email], [CircleCheck, 'Availability', user.status],
              [MapPin, 'Work location', user.workLocation], [MessageSquareText, 'Status message', user.statusMessage]]
              .map(([Icon, label, value]) => <div key={label}>
                <dt><Icon size={17} aria-hidden="true" />{label}</dt><dd>{value || 'Not set'}</dd>
              </div>)}
          </dl>
        </>}
        {notice && <p className="profile-notice" role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
      </div>
    </section>
  </dialog>
}
