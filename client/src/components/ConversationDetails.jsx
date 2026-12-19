import { DecisionIcon, useDecision } from '../context/overlays.jsx'
import { useLayoutEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { MessageCirclePlus, Users, X } from 'lucide-react'
import { Avatar, fallbackAvatarStyle } from './Avatar.jsx'
import { LoadState } from './States.jsx'
import { useFeedback } from '../context/feedback.jsx'
import { useEvent } from '../context/realtime.jsx'
import { useLoad } from '../hooks/useLoad.js'
import { api } from '../services/api.js'

export function Panel({ title, close, children, closeLabel = "Close information", dismissible = true, dismissOnBackdrop = true }) {
  const dialog = useRef(null)
  useLayoutEffect(() => {
    const panel = dialog.current
    panel.showModal()
    return () => { if (panel.open) panel.close() }
  }, [])
  return <dialog ref={dialog} className={dismissOnBackdrop ? "conversation-panel" : "conversation-panel decision"} aria-label={title} onCancel={(event) => {
    event.preventDefault()
    if (dismissible) close()
  }} onClick={(event) => { if (dismissible && dismissOnBackdrop && event.target === event.currentTarget) close() }}>
    <section className="stack">
      <header className="line split"><h2>{!dismissOnBackdrop && <DecisionIcon action={title.startsWith('Leave') ? 'Leave' : 'Delete'} />}{title}</h2><button type="button" disabled={!dismissible} aria-label={closeLabel} onClick={close}><X size={17} /></button></header>
      {children}
    </section>
  </dialog>
}

export function MessageReceipts({ conversation, message, close }) {
  const result = useLoad('/conversations/' + conversation + '/messages/' + message + '/receipts')
  useEvent('read', (event) => { if (event.id === conversation) result.reload() })
  useEvent('conversation', (event) => { if (event.id === conversation) result.reload() })
  return <Panel title="Read by" close={close}>
    <LoadState result={result} />
    <ul className="conversation-roster">{result.data?.map((member) => <li key={member._id} className="line">
      <Avatar user={member} /><strong>{member.name}</strong>
      {member.readAt && <time className="muted" dateTime={member.readAt}>{new Date(member.readAt).toLocaleString()}</time>}
    </li>)}</ul>
  </Panel>
}

export function GroupDetails({ group, user, close, reload }) {
  const ask = useDecision()
  const [query, setQuery] = useState('')
  const [person, setPerson] = useState('')
  const [adding, setAdding] = useState(false)
  const act = useFeedback()
  const navigate = useNavigate()
  const members = group.members.filter(Boolean)
  const owner = group.creator === user.id
  const managers = group.groupAdmins || []
  const canManage = owner || managers.includes(user.id)
  const base = '/conversations/' + group._id
  const candidates = useLoad(adding && person.trim() ? '/people?q=' + encodeURIComponent(person.trim()) : null)

  async function change(action, member) {
    if (!await act(() => api.patch(base + '/members', { action, member }))) return
    reload()
    if (action === 'leave') navigate('/')
    if (action === 'add') setPerson('')
  }

  async function direct(member) {
    const result = await act(() => api.post('/conversations', { members: [member] }))
    if (result) navigate('/chat/' + result.data._id)
  }

  return <Panel title="Group information" close={close}>
    <div className="line">{group.avatar ? <Avatar user={{ _id: group._id, avatar: group.avatar, name: group.title }} /> : <span className="avatar" style={fallbackAvatarStyle(group._id)}><Users size={19} /></span>}
      <div><h3><strong>{group.title}</strong></h3><p className="muted">{members.length} {members.length === 1 ? 'member' : 'members'}
        {group.createdAt && ' \u00b7 Created ' + new Date(group.createdAt).toLocaleDateString()}</p></div></div>
    <input aria-label="Find a group member" placeholder="Find a group member" value={query} onChange={(event) => setQuery(event.target.value)} />
    <ul className="conversation-roster">{members.filter((member) => member.name.toLowerCase().includes(query.trim().toLowerCase())).map((member) => {
      const role = member._id === group.creator ? 'Owner' : managers.includes(member._id) ? 'Administrator' : 'Member'
      return <li key={member._id} className="line">
        <Avatar user={member} presence /><span className="roster-name"><strong>{member.name}</strong><small className="muted">{role}</small></span>
        {member._id !== user.id && <button type="button" title={'Chat with ' + member.name} aria-label={'Chat with ' + member.name} onClick={() => direct(member._id)}><MessageCirclePlus size={16} /></button>}
        {owner && role !== 'Owner' && <button type="button" onClick={() => change(role === 'Administrator' ? 'demote' : 'promote', member._id)}>
          {role === 'Administrator' ? 'Remove admin' : 'Make admin'}
        </button>}
        {canManage && member._id !== user.id && (role === 'Member' || (owner && role === 'Administrator')) &&
          <button type="button" onClick={async () => {
            if (await ask('Remove member?', 'Remove ' + member.name + ' from this group?', 'Remove', { danger: true })) void change('remove', member._id)
          }}>Remove</button>}
      </li>
    })}</ul>
    {canManage && <label>Group profile picture<input type="file" accept="image/png,image/jpeg,image/gif,image/webp" onChange={async (event) => {
      const file = event.currentTarget.files[0]
      if (file && await act(() => api.put(base + '/avatar', file, { headers: { 'Content-Type': file.type } }), 'Group picture saved')) reload()
    }} /></label>}
    {canManage && <button type="button" onClick={() => setAdding(!adding)}>{adding ? 'Close add members' : 'Add members'}</button>}
    {adding && <div className="stack"><input aria-label="Search workspace members" placeholder="Search workspace members" value={person} onChange={(event) => setPerson(event.target.value)} />
      {candidates.data?.filter((candidate) => !members.some((member) => member._id === candidate._id)).map((candidate) =>
        <button type="button" key={candidate._id} onClick={() => change('add', candidate._id)}>Add {candidate.name}</button>)}</div>}
    <div className="line">
      {!owner && <button type="button" className="danger" onClick={async () => {
        if (await ask('Leave group?', 'You will lose access to its messages.', 'Leave', { danger: true })) void change('leave')
      }}>Leave group</button>}
      {canManage && <button type="button" className="danger" onClick={async () => {
        if (await ask('Delete group for everyone?', 'This cannot be undone in Relay.', 'Delete', { danger: true }) &&
            await act(() => api.delete(base + '/group'), 'Group deleted')) { reload(); navigate('/') }
      }}>Delete group</button>}
    </div>
  </Panel>
}
