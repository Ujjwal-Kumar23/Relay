import { useState } from 'react'
import { useSelector } from 'react-redux'
import { Link, useParams, useNavigate } from 'react-router-dom'
import { Hash, Lock } from 'lucide-react'
import { api } from '../services/api.js'
import { useLoad } from '../hooks/useLoad.js'
import { useFeedback } from '../context/feedback.jsx'
import { useEvent } from '../context/realtime.jsx'
import { People } from '../components/People.jsx'
import { Empty, LoadState } from '../components/States.jsx'

export function Teams() {
  const { teamId } = useParams()
  const navigate = useNavigate()
  const act = useFeedback()
  const list = useLoad('/teams')
  const invitations = useLoad('/invitations')
  const detail = useLoad(teamId ? '/teams/' + teamId : null)
  const [create, setCreate] = useState(false)
  function reload() { list.reload(); invitations.reload(); detail.reload() }
  useEvent('connect', reload)
  useEvent('team', reload)

  return <section className="page">
    <div className="line split"><h1>Teams</h1><button className="primary" onClick={() => setCreate(!create)}>{create ? 'Close form' : 'Create team'}</button></div>
    {create && <TeamForm label="Create team" save={async (form) => {
      const response = await act(() => api.post('/teams', form), 'Team created')
      if (!response) return
      reload()
      setCreate(false)
      navigate('/teams/' + response.data._id)
    }} />}
    <LoadState result={list} /><LoadState result={invitations} />
    {invitations.data?.map((invitation) => <div className="card line split" key={invitation._id}>
      <span>Invitation to <strong>{invitation.team?.name || 'a team'}</strong></span>
      <div className="line">{['accepted', 'declined'].map((status) => <button key={status} onClick={async () => {
        if (await act(() => api.put('/invitations/' + invitation._id, { status }))) reload()
      }}>{status === 'accepted' ? 'Accept' : 'Decline'}</button>)}</div>
    </div>)}
    {list.data?.length === 0 && <Empty title="No teams yet">Create a team or accept an invitation.</Empty>}
    {!!list.data?.length && <nav className="line tabs" aria-label="Teams">{list.data.map((team) => <Link key={team._id} aria-current={team._id === teamId ? 'page' : undefined} to={'/teams/' + team._id}>{team.name}</Link>)}</nav>}
    <LoadState result={detail} />
    {detail.data && <TeamDetail key={teamId} data={detail.data} reload={reload} />}
  </section>
}

function TeamDetail({ data, reload }) {
  const { team, role, channels } = data
  const user = useSelector((state) => state.account.user)
  const act = useFeedback()
  const [invited, setInvited] = useState([])
  const [channelEditor, setChannelEditor] = useState(null)
  const path = '/teams/' + team._id
  const manages = ['owner', 'admin'].includes(role)
  const roster = team.members.map((member) => member.user).filter((person) => person && person._id !== user.id)

  return <div className="stack">
    <div className="card"><h2>{team.name}</h2><p className="muted">{team.description}</p></div>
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
    <div className="card stack"><h2>Members</h2>
      {team.members.map((member) => member.user && <div key={member.user._id} className="line split team-row">
        <span>{member.user.name} <small className="muted">{member.role}</small></span>
        <div className="line">
          {role === 'owner' && member.role !== 'owner' && <select aria-label={'Role for ' + member.user.name} value={member.role} onChange={async (event) => {
            if (await act(() => api.put(path + '/members/' + member.user._id, { role: event.target.value }), 'Role updated')) reload()
          }}><option value="admin">Admin</option><option value="member">Member</option></select>}
          {(role === 'owner' && member.role !== 'owner' || role === 'admin' && member.role === 'member') && <button onClick={async () => {
            if (window.confirm('Remove ' + member.user.name + ' from this team?') &&
              await act(() => api.delete(path + '/members/' + member.user._id), 'Member removed')) reload()
          }}>Remove</button>}
        </div>
      </div>)}
      {manages && <form className="stack" onSubmit={async (event) => {
        event.preventDefault()
        const result = await act(() => Promise.all(invited.map((user) => api.post(path + '/invitations', { user }))), 'Invitations sent')
        if (result) setInvited([])
      }}><People selected={invited} onChange={setInvited} legend="Invite people" /><button disabled={!invited.length}>Send invitations</button></form>}
    </div>
    {manages && <TeamForm team={team} label="Save team settings" save={async (form) => {
      if (await act(() => api.patch(path, form), 'Team settings saved')) reload()
    }} />}
  </div>
}

function TeamForm({ team, label, save }) {
  return <form className="card stack" onSubmit={(event) => {
    event.preventDefault()
    return save(Object.fromEntries(new FormData(event.currentTarget)))
  }}>
    <label>Team name<input name="name" required maxLength={100} defaultValue={team?.name} /></label>
    <label>Description<textarea name="description" maxLength={500} defaultValue={team?.description} /></label>
    <button className="primary">{label}</button>
  </form>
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
