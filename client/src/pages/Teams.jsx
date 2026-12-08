import { useState } from 'react'
import { useSelector } from 'react-redux'
import { Link, useParams, useNavigate } from 'react-router-dom'
import { ArrowLeft, Ellipsis, Hash, Lock, Plus, Search, Users } from 'lucide-react'
import { api, errorText } from '../services/api.js'
import { useLoad } from '../hooks/useLoad.js'
import { useFeedback } from '../context/feedback.jsx'
import { useEvent } from '../context/realtime.jsx'
import { Avatar } from '../components/Avatar.jsx'
import { Panel } from '../components/ConversationDetails.jsx'
import { People } from '../components/People.jsx'
import { Empty, LoadState } from '../components/States.jsx'
import './Teams.css'

const roleName = { owner: 'Owner', admin: 'Admin', member: 'Member' }
const teamPath = (team) => '/teams/' + team._id
const memberLabel = (team) => team.members.length + (team.members.length === 1 ? ' member' : ' members')
const actions = { members: 'View Members', add: 'Add Members', edit: 'Edit Team', delete: 'Delete Team', leave: 'Leave Team' }

export function Teams() {
  const { teamId } = useParams()
  const navigate = useNavigate()
  const user = useSelector((state) => state.account.user)
  const act = useFeedback()
  const list = useLoad('/teams')
  const invitations = useLoad('/invitations')
  const detail = useLoad(teamId ? '/teams/' + teamId : null)
  const [query, setQuery] = useState('')
  const [dialog, setDialog] = useState(null)
  const show = (mode, team) => setDialog({ mode, id: team?._id })
  const close = () => setDialog(null)
  function reload() { list.reload(); detail.reload() }
  useEvent('connect', () => { reload(); invitations.reload() })
  useEvent('team', (event) => {
    list.reload()
    if (event.id === teamId) detail.reload()
    if (event.invitationsChanged) invitations.reload()
    if (event.removed && event.id === dialog?.id) close()
    if (event.removed && event.id === teamId) navigate('/teams', { replace: true })
  })

  const teams = list.data || []
  const shown = teams.filter((team) => team.name.toLowerCase().includes(query.trim().toLowerCase()))
  const team = dialog?.id === teamId ? detail.data?.team : teams.find((team) => team._id === dialog?.id)
  const ownRole = (team) => team.members.find((member) => (member.user?._id || member.user) === user.id)?.role

  return <section className="page teams-page">
    {teamId ? <>
      <Link className="teams-back line" to="/teams"><ArrowLeft size={17} />All teams</Link>
      <LoadState result={detail} />
      {detail.data && <TeamDetail key={teamId} data={detail.data} reload={reload} open={show} />}
    </> : <>
      <header className="line split teams-heading"><h1>Teams</h1><button className="primary" type="button" onClick={() => show('create')}><Plus size={18} />Create team</button></header>
      <label className="teams-search"><Search size={19} aria-hidden="true" /><input aria-label="Search teams" placeholder="Search teams..." type="search" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
      <LoadState result={list} /><LoadState result={invitations} />
      {!!invitations.data?.length && <section className="stack" aria-label="Team invitations">
        <h2 className="teams-list-title">Invitations</h2>
        {invitations.data.map((invitation) => <div className="card line split" key={invitation._id}>
          <span>Join <strong>{invitation.team.name}</strong></span>
          <div className="line">{['accepted', 'declined'].map((status) => <button key={status} type="button" onClick={async () => {
            if (await act(() => api.put('/invitations/' + invitation._id, { status }), status === 'accepted' ? 'Team joined' : 'Invitation declined')) {
              reload()
              invitations.reload()
            }
          }}>{status === 'accepted' ? 'Accept' : 'Decline'}</button>)}</div>
        </div>)}
      </section>}
      {list.data && (teams.length ? <section className="stack" aria-labelledby="your-teams">
        <h2 className="teams-list-title" id="your-teams">Your teams</h2>
        {shown.length ? <ul className="teams-list">{shown.map((item) =>
          <li className="team-tile card" key={item._id}>
            <TeamAvatar team={item} />
            <div className="team-tile-text"><Link className="team-tile-name" to={teamPath(item)}>{item.name}</Link>
              <TeamSummary team={item} role={ownRole(item)} open={show} /></div>
            <TeamMenu team={item} role={ownRole(item)} open={show} />
          </li>)}</ul> : <Empty title="No matching teams">Try a different team name.</Empty>}
      </section> : <Empty title="No teams yet">Create a team or accept an invitation.</Empty>)}
    </>}
    {dialog && (dialog.mode === 'create' || team) && <TeamDialog key={dialog.mode + (dialog.id || '')}
      team={team} mode={dialog.mode} user={user} open={show} close={close} reload={reload} navigate={navigate} active={teamId} />}
  </section>
}

function TeamSummary({ team, role, open }) {
  return <div className="team-summary">
    <button type="button" onClick={() => open('members', team)}><Users size={15} />{memberLabel(team)}</button>
    <span aria-hidden="true">·</span><span>{roleName[role]}</span>
  </div>
}

function TeamAvatar({ team }) {
  const words = team.name.match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu)
  return <Avatar user={{ ...team, name: words?.join(' ') || team.name }} />
}

function TeamMenu({ team, role, open }) {
  const options = role === 'owner' ? ['members', 'add', 'edit', 'delete'] : ['members', 'leave']
  return <details className="chat-menu team-menu">
    <summary aria-label={'Options for ' + team.name}><Ellipsis size={21} /></summary>
    <div className="menu-items">{options.map((mode) => <button key={mode} type="button" className={mode === 'delete' ? 'danger' : undefined} onClick={(event) => {
      event.currentTarget.closest('details').open = false
      open(mode, team)
    }}>{actions[mode]}</button>)}</div>
  </details>
}

function TeamDetail({ data, reload, open }) {
  const { team, role, channels } = data
  const user = useSelector((state) => state.account.user)
  const act = useFeedback()
  const [channelEditor, setChannelEditor] = useState(null)
  const path = teamPath(team)
  const manages = ['owner', 'admin'].includes(role)
  const roster = team.members.map((member) => member.user).filter((person) => person && person._id !== user.id)

  return <div className="stack">
    <header className="team-tile card">
      <TeamAvatar team={team} />
      <div className="team-tile-text"><h1 className="team-tile-name">{team.name}</h1><TeamSummary team={team} role={role} open={open} />
        {team.description && <p className="muted">{team.description}</p>}</div>
      <TeamMenu team={team} role={role} open={open} />
    </header>
    <div className="card stack">
      <div className="line split"><h2>Channels</h2>{manages && <button onClick={() => setChannelEditor(channelEditor ? null : {})}>{channelEditor ? 'Close editor' : 'New channel'}</button>}</div>
      {!channels.length && <p className="muted">No channels yet.</p>}
      {channels.map((channel) => <div className="line split team-row" key={channel._id}>
        <Link className="line" to={'/chat/' + channel.conversation}>{channel.private ? <Lock size={16} /> : <Hash size={16} />}{channel.name}</Link>
        {manages && <button onClick={() => setChannelEditor(channel)}>Edit</button>}
      </div>)}
      {channelEditor && <ChannelForm key={channelEditor._id || 'new'} channel={channelEditor} roster={roster} save={async (fields) => {
        const response = await act(() => channelEditor._id ? api.patch(path + '/channels/' + channelEditor._id, fields)
          : api.post(path + '/channels', fields), 'Channel saved')
        if (!response) return
        setChannelEditor(null)
        reload()
      }} />}
    </div>
  </div>
}

function TeamDialog({ team, mode, user, open, close, reload, navigate, active }) {
  const act = useFeedback()
  const [selected, setSelected] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const path = team && teamPath(team)
  const details = useLoad(mode === 'members' ? path : null)
  const roster = details.data?.team.members
  const role = details.data?.role
  useEvent('team', (event) => { if (event.id === team?._id) details.reload() })
  useEvent('connect', details.reload)

  async function run(request, message, done) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const response = await request()
      reload()
      details.reload()
      done?.(response)
      void act(() => true, message)
    } catch (failure) { setError(errorText(failure)) }
    finally { setBusy(false) }
  }

  function submitTeam(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const fields = { name: form.get('name').trim(), description: form.get('description') }
    if (!fields.name) { setError('Enter a team name.'); return }
    if (!team) fields.members = selected
    const photo = form.get('avatar')
    let payload = fields
    if (photo?.size) {
      payload = new FormData()
      payload.set('team', JSON.stringify(fields))
      payload.set('avatar', photo)
    }
    void run(() => team ? api.patch(path, payload) : api.post('/teams', payload), team ? 'Team updated' : 'Team created', (response) => {
      close()
      if (!team) navigate(teamPath(response.data))
    })
  }

  const title = mode === 'create' ? 'Create team' : mode === 'invite' ? 'Invite people' : actions[mode]
  const excluded = team?.members.map((member) => member.user?._id || member.user) || [user.id]
  const errorMessage = error && <p className="error" role="alert">{error}</p>
  const confirm = mode === 'delete' || mode === 'leave'

  return <Panel title={title} close={close} dismissible={!busy} closeLabel={'Close ' + title.toLowerCase()}>
    {mode === 'members' && <>
      <LoadState result={details} />
      {roster && <><div className="line split"><strong>{memberLabel(details.data.team)}</strong>
        <div className="line">
          {role === 'owner' && <button type="button" onClick={() => open('add', team)}>Add members</button>}
          {['owner', 'admin'].includes(role) && <button type="button" onClick={() => open('invite', team)}>Invite people</button>}
        </div></div>
        <ul className="conversation-roster team-members">{roster.filter((member) => member.user).map((member) => {
          const person = member.user
          const canRemove = role === 'owner' && member.role !== 'owner' || role === 'admin' && member.role === 'member'
          return <li key={person._id} className="line">
            <Avatar user={person} /><span className="roster-name"><strong>{person.name}</strong><small className="muted">{roleName[member.role]}</small></span>
            {role === 'owner' && member.role !== 'owner' && <select aria-label={'Role for ' + person.name} value={member.role} disabled={busy} onChange={(event) => {
              const value = event.target.value
              void run(() => api.put(path + '/members/' + person._id, { role: value }), 'Role updated')
            }}><option value="admin">Admin</option><option value="member">Member</option></select>}
            {canRemove && <button type="button" disabled={busy} aria-label={'Remove ' + person.name} onClick={() => {
              if (window.confirm('Remove ' + person.name + ' from this team?')) void run(() => api.delete(path + '/members/' + person._id), 'Member removed')
            }}>Remove</button>}
          </li>
        })}</ul></>}
      {errorMessage}
    </>}
    {(mode === 'create' || mode === 'edit') && <form className="stack" onSubmit={submitTeam}>
      <label>Team name<input name="name" required maxLength={100} defaultValue={team?.name} /></label>
      <label>Description (optional)<textarea name="description" maxLength={500} defaultValue={team?.description} /></label>
      <label>Team picture (optional)<input name="avatar" type="file" accept="image/png,image/jpeg,image/gif,image/webp" /></label>
      {!team && <People selected={selected} onChange={setSelected} exclude={excluded} legend="Members" />}
      {errorMessage}
      <button type="submit" className="primary" disabled={busy}>{busy ? 'Saving…' : team ? 'Save changes' : 'Create team'}</button>
    </form>}
    {(mode === 'add' || mode === 'invite') && <form className="stack" onSubmit={(event) => {
      event.preventDefault()
      void run(() => mode === 'add' ? api.post(path + '/members', { members: selected }) :
        Promise.all(selected.map((id) => api.post(path + '/invitations', { user: id }))), mode === 'add' ? 'Members added' : 'Invitations sent',
      () => open('members', team))
    }}>
      <People selected={selected} onChange={setSelected} exclude={excluded} legend="People" />
      {errorMessage}
      <button type="submit" className="primary" disabled={busy || !selected.length}>{mode === 'add' ? 'Add members' : 'Send invitations'}</button>
    </form>}
    {confirm && <>
      <p>{mode === 'delete' ? <>Permanently delete <strong>{team.name}</strong>, its channels, messages, files, and invitations? User accounts and personal chats stay available.</>
        : <>Leave <strong>{team.name}</strong>? You’ll lose access to its channels.</>}</p>
      {errorMessage}
      <div className="line"><button type="button" disabled={busy} onClick={close}>Cancel</button>
        <button type="button" className="danger" disabled={busy} onClick={() => void run(() => api.delete(path + (mode === 'leave' ? '/membership' : '')),
          mode === 'delete' ? 'Team deleted' : 'Team left', () => { close(); if (active) navigate('/teams', { replace: true }) })}>
          {mode === 'delete' ? 'Delete' : 'Leave team'}</button></div>
    </>}
  </Panel>
}
function ChannelForm({ channel, roster, save }) {
  const [privacy, setPrivacy] = useState(Boolean(channel.private))
  const [members, setMembers] = useState((channel.members || []).filter((id) => roster.some((user) => user._id === id)))
  return <form className="stack card" onSubmit={(event) => {
    event.preventDefault()
    return save({ name: new FormData(event.currentTarget).get('name'), private: privacy, members })
  }}>
    <label>Channel name<input name="name" required maxLength={100} defaultValue={channel.name} /></label>
    <label className="line"><input type="checkbox" checked={privacy} onChange={(event) => setPrivacy(event.target.checked)} /> Private channel</label>
    {privacy && <People roster={roster} selected={members} onChange={setMembers} legend="Channel members" />}
    <button className="primary">Save channel</button>
  </form>
}
