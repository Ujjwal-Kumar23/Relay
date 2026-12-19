import { useDecision } from '../context/overlays.jsx'
import { MenuDetails } from '../components/MenuDetails.jsx'
import { useState } from 'react'
import { useSelector } from 'react-redux'
import { Link } from 'react-router-dom'
import { Ellipsis, Hash, Plus, Search, Users } from 'lucide-react'
import { Avatar } from '../components/Avatar.jsx'
import { Panel } from '../components/ConversationDetails.jsx'
import { People } from '../components/People.jsx'
import { LoadState } from '../components/States.jsx'
import { useFeedback } from '../context/feedback.jsx'
import { useEvent } from '../context/realtime.jsx'
import { useLoad } from '../hooks/useLoad.js'
import { badgeText } from '../hooks/useUnread.js'
import { api, errorText } from '../services/api.js'

const labels = { create: 'Create Channel', members: 'View Members', add: 'Add Members', edit: 'Edit Channel', delete: 'Delete Channel', leave: 'Leave Channel' }
const pathFor = (id) => '/channels/' + id
const countLabel = (count) => count + (count === 1 ? ' member' : ' members')
const roles = { owner: 'Owner', member: 'Member' }

export function IndependentChannels() {
  const user = useSelector((state) => state.account.user)
  const list = useLoad('/channels')
  const [query, setQuery] = useState('')
  const [dialog, setDialog] = useState(null)
  const channels = list.data || []
  const selected = channels.find((channel) => channel._id === dialog?.id)
  const shown = channels.filter((channel) => channel.title.toLowerCase().includes(query.trim().toLowerCase()))
  const show = (mode, id) => setDialog({ mode, id })
  const close = () => setDialog(null)
  useEvent('connect', list.reload)
  useEvent('retention', list.reload)
  useEvent('conversation', (event) => {
    if (!event.independent) return
    list.reload()
    if (event.removed && event.id === dialog?.id) close()
  })
  function refreshUnread(event) {
    if (event.unreadChanged !== false && channels.some((channel) => channel._id === event.id)) list.reload()
  }
  useEvent('message', refreshUnread)
  useEvent('read', refreshUnread)

  return <section className="stack teams-column independent-channels" aria-labelledby="your-channels">
    <header className="teams-heading">
      <h2 className="teams-heading-title"><Hash size={28} aria-hidden="true" />Channels</h2>
      <button className="primary" type="button" onClick={() => show('create')}><Plus size={18} />Create Channel</button>
    </header>
    <label className="teams-search"><Search size={19} aria-hidden="true" />
      <input type="search" aria-label="Search channels" placeholder="Search channels..." value={query} onChange={(event) => setQuery(event.target.value)} /></label>
    <h3 className="teams-list-title" id="your-channels">Your Channels</h3>
    <LoadState result={list} />
    {list.data && !shown.length && <p className="muted">{channels.length ? 'No matching channels.' : 'No channels yet. Create one to work with people across teams.'}</p>}
    <ul className="teams-list">{shown.map((channel) => <li className="card team-tile independent-channel" key={channel._id}>
      {channel.avatar ? <Avatar user={{ ...channel, name: channel.title }} /> : <span className="avatar" aria-hidden="true"><Hash size={22} /></span>}
      <div className="team-tile-text">
        <Link className="team-tile-name" to={'/chat/' + channel._id}>
          {channel.avatar && <Hash className="channel-card-icon" size={17} aria-hidden="true" />}{channel.title}
        </Link>
        <div className="team-summary">
          <button type="button" onClick={() => show('members', channel._id)}><Users size={15} />{countLabel(channel.memberCount)}</button>
          <span aria-hidden="true">·</span><span>{roles[channel.role]}</span>
          {channel.unread > 0 && <strong className="pill" aria-label={channel.unread + ' unread'}>{badgeText(channel.unread)}</strong>}
        </div>
        {channel.description && <p className="muted">{channel.description}</p>}
      </div>
      <MenuDetails className="chat-menu team-menu">
        <summary aria-label={'Options for channel ' + channel.title}><Ellipsis size={20} /></summary>
        <div className="menu-items">{(channel.role === 'owner' ? ['members', 'add', 'edit', 'delete'] : ['members', 'leave']).map((mode) =>
          <button key={mode} type="button" className={mode === 'delete' ? 'danger' : undefined} onClick={(event) => {
            event.currentTarget.closest('details').open = false
            show(mode, channel._id)
          }}>{labels[mode]}</button>)}</div>
      </MenuDetails>
    </li>)}</ul>
    {dialog && (dialog.mode === 'create' || selected) && <ChannelDialog key={dialog.mode + (dialog.id || '')}
      mode={dialog.mode} channel={selected} user={user} close={close} reload={list.reload} show={show} />}
  </section>
}

function ChannelDialog({ mode, channel, user, close, reload, show }) {
  const ask = useDecision()
  const act = useFeedback()
  const [members, setMembers] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const path = channel && pathFor(channel._id)
  const roster = useLoad(mode === 'members' ? path : null)
  useEvent('conversation', (event) => { if (event.id === channel?._id) roster.reload() })

  async function run(request, message, done = close) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await request()
      reload()
      done()
      void act(() => true, message)
    } catch (failure) { setError(errorText(failure)) }
    finally { setBusy(false) }
  }

  function save(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const fields = { title: form.get('title').trim(), description: form.get('description') }
    if (!fields.title) { setError('Enter a channel name.'); return }
    if (mode === 'create') fields.members = members
    const photo = form.get('avatar')
    let payload = fields
    if (photo?.size) {
      payload = new FormData()
      payload.set('channel', JSON.stringify(fields))
      payload.set('avatar', photo)
    }
    void run(() => mode === 'create' ? api.post('/channels', payload) : api.patch(path, payload),
      mode === 'create' ? 'Channel created' : 'Channel updated')
  }

  const issue = error && <p className="error" role="alert">{error}</p>
  return <Panel title={labels[mode]} close={close} dismissible={!busy} dismissOnBackdrop={mode !== 'delete' && mode !== 'leave'} closeLabel={'Close ' + labels[mode].toLowerCase()}>
    {(mode === 'create' || mode === 'edit') && <form className="stack" onSubmit={save}>
      <label>Channel name<input name="title" required maxLength={100} defaultValue={channel?.title} /></label>
      <label>Description (optional)<textarea name="description" maxLength={500} defaultValue={channel?.description} /></label>
      <label>Channel picture (optional)<input name="avatar" type="file" accept="image/png,image/jpeg,image/gif,image/webp" /></label>
      {mode === 'create' && <People selected={members} onChange={setMembers} exclude={[user.id]} legend="Channel members" />}
      {issue}
      <button className="primary" type="submit" disabled={busy}>{mode === 'create' ? 'Create Channel' : 'Save changes'}</button>
    </form>}
    {mode === 'add' && <form className="stack" onSubmit={(event) => {
      event.preventDefault()
      void run(() => api.post(path + '/members', { members }), 'Members added', () => show('members', channel._id))
    }}>
      <People selected={members} onChange={setMembers} exclude={channel.members} legend="People" />
      {issue}
      <button className="primary" type="submit" disabled={busy || !members.length}>Add Members</button>
    </form>}
    {mode === 'members' && <>
      <LoadState result={roster} />
      {roster.data && <><div className="line split">
        <strong>{countLabel(roster.data.memberCount)}</strong>
        {roster.data.role === 'owner' && <button type="button" disabled={busy} onClick={() => show('add', channel._id)}>Add Members</button>}
      </div><ul className="conversation-roster">{roster.data.members.filter(Boolean).map((person) =>
        <li className="line" key={person._id}><Avatar user={person} />
          <span className="roster-name"><strong>{person.name}</strong><small className="muted">{person._id === roster.data.owner ? 'Owner' : 'Member'}</small></span>
          {roster.data.role === 'owner' && person._id !== roster.data.owner && <button type="button" disabled={busy}
            aria-label={'Remove ' + person.name} onClick={async () => {
              if (await ask('Remove member?', 'Remove ' + person.name + ' from this channel?', 'Remove', { danger: true })) {
                void run(() => api.delete(path + '/members/' + person._id), 'Member removed', roster.reload)
              }
            }}>Remove</button>}
        </li>)}</ul></>}
      {issue}
    </>}
    {(mode === 'delete' || mode === 'leave') && <>
      <p>{mode === 'delete' ? <>Permanently delete <strong>{channel.title}</strong> and its messages and files for everyone in the channel?</>
        : <>Leave <strong>{channel.title}</strong>? You’ll lose access to its messages and files.</>}</p>
      {issue}
      <div className="line"><button type="button" disabled={busy} onClick={close}>Cancel</button>
        <button className="danger" type="button" disabled={busy} onClick={() => void run(
          () => api.delete(path + (mode === 'leave' ? '/membership' : '')), mode === 'delete' ? 'Channel deleted' : 'Channel left',
        )}>{mode === 'delete' ? 'Delete' : 'Leave Channel'}</button></div>
    </>}
  </Panel>
}
