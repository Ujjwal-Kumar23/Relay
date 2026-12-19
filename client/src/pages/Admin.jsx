import { useDecision } from '../context/overlays.jsx'
import { Organization } from '../components/Organization.jsx'
import { useState } from 'react'
import { useSelector } from 'react-redux'
import { Navigate } from 'react-router-dom'
import { useLoad } from '../hooks/useLoad.js'
import { useFeedback } from '../context/feedback.jsx'
import { api } from '../services/api.js'
import { LoadState, Empty } from '../components/States.jsx'

const views = ['users', 'teams', 'reports', 'audit', 'analytics', 'organization']
export function Admin() {
  const user = useSelector((state) => state.account.user)
  if (user.role !== 'admin') return <Navigate to="/" replace />
  return <Dashboard user={user} />
}

function Dashboard({ user }) {
  const ask = useDecision()
  const [view, setView] = useState('users')
  const [query, setQuery] = useState('')
  const stats = useLoad('/admin')
  const list = useLoad(view === 'organization' ? null : '/admin/' + (view === 'reports' ? 'audit?reports=true' : view + '?q=' + encodeURIComponent(query)))
  const act = useFeedback()
  const save = async (request) => {
    if (!await act(request, 'Changes saved')) return
    list.reload()
    stats.reload()
  }
  return <section className="page">
    <h1>Administration</h1>
    <LoadState result={stats} />
    {stats.data && <dl className="statistics">{Object.entries(stats.data).map(([name, value]) => <div className="card" key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>}
    <div className="line tabs" aria-label="Administration sections">{views.map((tab) => <button key={tab} aria-pressed={tab === view} onClick={() => {
      setView(tab)
      setQuery('')
    }}>{tab[0].toUpperCase() + tab.slice(1)}</button>)}</div>
    {['users', 'teams'].includes(view) && <input type="search" aria-label={'Search ' + view} placeholder={'Search ' + view} value={query} onChange={(event) => setQuery(event.target.value)} />}
    {view === 'organization' && <Organization />}
    <LoadState result={list} />
    {view === 'analytics' && list.data && <Analytics data={list.data} />}
    {list.data?.length === 0 && <Empty title="No records" />}
    {Array.isArray(list.data) && list.data.map((item) => view === 'users'
      ? <div className="card line split" key={item.id}>
        <div><strong>{item.name}</strong><p className="muted">{item.email}{item.disabled && ' · Disabled'}</p></div>
        {item.id === user.id ? <span className="muted">Your account</span> : <div className="line"><label>Platform role
          <select value={item.role} onChange={async (event) => {
            const role = event.target.value
            if (await ask('Change platform role?', 'Set the role for ' + item.name + ' to ' + role + '?', 'Change role')) void save(() => api.patch('/admin/users/' + item.id, { role }))
          }}><option value="user">User</option><option value="admin">Admin</option></select></label>
          <button onClick={async () => { if (await ask(item.disabled ? 'Enable account?' : 'Disable account?', 'Change access for ' + item.name + '?', item.disabled ? 'Enable' : 'Disable', { danger: !item.disabled })) void save(() => api.patch('/admin/users/' + item.id, { disabled: !item.disabled })) }}>
            {item.disabled ? 'Enable' : 'Disable'}</button></div>}
      </div>
      : view === 'teams' ? <div className="card stack" key={item._id}><h2>{item.name}</h2><span className="muted">{item.members} members</span>
        <Rename label="Team name" value={item.name} save={(name) => save(() => api.patch('/admin/teams/' + item._id, { name }))} />
        {item.channels.map((channel) => <Rename key={channel._id} label={channel.private ? 'Private channel' : 'Public channel'} value={channel.name}
          save={(name) => save(() => api.patch('/admin/channels/' + channel._id, { name }))} />)}</div>
        : <article className="card stack" key={item._id}>
          <div className="line split"><strong>{view === 'reports' ? 'Message report' : item.action}</strong><span className="muted">{new Date(item.createdAt).toLocaleString()}</span></div>
          <p>{item.actor?.name || 'Former account'} · {item.details || item.target}</p>
          {view === 'reports' && <><blockquote>{item.message?.body || 'Message unavailable'}</blockquote><div className="line">
            <button onClick={() => save(() => api.patch('/admin/reports/' + item._id, { remove: false }))}>Dismiss</button>
            <button className="danger" onClick={async () => { if (await ask('Remove message?', 'Remove this reported message from the conversation?', 'Delete', { danger: true })) void save(() => api.patch('/admin/reports/' + item._id, { remove: true })) }}>Remove message</button>
          </div></>}
        </article>)}
  </section>
}

function Rename({ label, value, save }) {
  return <form className="line" onSubmit={(event) => {
    event.preventDefault()
    const name = new FormData(event.currentTarget).get('name').trim()
    if (name && name !== value) void save(name)
  }}><label>{label}<input name="name" key={value} required maxLength={100} defaultValue={value} /></label><button>Save name</button></form>
}


function Analytics({ data }) {
  return <section className="card stack" aria-label="Seven-day platform activity">
    <h2>Last seven days</h2>
    <div className="analytics-scroll"><table className="analytics-table">
      <caption className="muted">Daily activity in UTC</caption>
      <thead><tr><th scope="col">Date</th><th scope="col">Messages</th><th scope="col">Registrations</th><th scope="col">Meetings</th></tr></thead>
      <tbody>{data.days.map(({ day, messages, registrations, meetings }) => <tr key={day}>
        <th scope="row">{day}</th><td>{messages}</td><td>{registrations}</td><td>{meetings}</td>
      </tr>)}</tbody>
    </table></div>
  </section>
}