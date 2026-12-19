import { GlassPopover } from '../components/GlassPopover.jsx'
import { useDecision } from '../context/overlays.jsx'
import { useMemo, useState } from 'react'
import { useSelector } from 'react-redux'
import { Link } from 'react-router-dom'
import { api } from '../services/api.js'
import { useLoad } from '../hooks/useLoad.js'
import { useEvent } from '../context/realtime.jsx'
import { useFeedback } from '../context/feedback.jsx'
import { People } from '../components/People.jsx'
import { Empty, LoadState } from '../components/States.jsx'
import { MeetingLink } from './Meetings.jsx'
import { addDays, dayKey, localInput, viewDays } from '../utils/calendar.js'

export function Calendar() {
  const ask = useDecision()
  const user = useSelector((state) => state.account.user)
  const act = useFeedback()
  const [anchor, setAnchor] = useState(new Date())
  const [view, setView] = useState('month')
  const [selected, setSelected] = useState(null)
  const [editor, setEditor] = useState(null)
  const days = useMemo(() => viewDays(anchor, view), [anchor, view])
  const first = days[0]
  const last = addDays(days.at(-1), 1)
  const result = useLoad('/meetings?from=' + encodeURIComponent(new Date(first.getFullYear(), first.getMonth(), first.getDate()).toISOString())
    + '&to=' + encodeURIComponent(last.toISOString()))
  const upcoming = useLoad('/meetings?upcoming=true')
  function reload() { result.reload(); upcoming.reload() }
  useEvent('meeting', reload)
  useEvent('connect', reload)

  function move(direction) {
    setAnchor(view === 'month' ? new Date(anchor.getFullYear(), anchor.getMonth() + direction, 1)
      : addDays(anchor, direction * (view === 'week' ? 7 : 1)))
    setSelected(null)
  }
  const label = anchor.toLocaleDateString(undefined, view === 'month' ? { month: 'long', year: 'numeric' } : { dateStyle: 'full' })
  const selectedDay = selected || dayKey(anchor)
  const todays = result.data?.filter((meeting) => {
    const start = dayKey(new Date(meeting.startsAt))
    const end = dayKey(new Date(new Date(meeting.endsAt).getTime() - 1))
    return start <= selectedDay && selectedDay <= end
  }) || []
  const currentDay = dayKey(new Date())

  return <section className="page">
    <div className="line split"><h1>Calendar</h1><button className="primary schedule-toggle" onClick={() => setEditor(editor ? null : {})}>{editor ? 'Close form' : 'Schedule meeting'}</button></div>
    {editor && <MeetingForm key={editor._id || selectedDay} meeting={editor} dismiss={() => setEditor(null)} user={user} selectedDay={selectedDay} save={async (fields) => {
      const response = await act(() => editor._id ? api.patch('/meetings/' + editor._id, fields) : api.post('/meetings', fields), 'Meeting saved')
      if (!response) return
      const date = new Date(response.data.startsAt)
      setAnchor(date)
      setSelected(dayKey(date))
      setEditor(null)
      reload()
    }} />}
    <div className="line split"><div className="line">
      <button onClick={() => move(-1)}>Previous</button><button onClick={() => { setAnchor(new Date()); setSelected(null) }}>Today</button>
      <button onClick={() => move(1)}>Next</button></div>
      <div className="line tabs" aria-label="Calendar view">{['day', 'week', 'month'].map((item) => <button key={item} aria-pressed={view === item} onClick={() => setView(item)}>{item[0].toUpperCase() + item.slice(1)}</button>)}</div>
    </div>
    <h2>{label}</h2>
    <LoadState result={result} />
    {view !== 'day' && <div className="calendar-grid" aria-label={view + ' calendar'}>
      {days.slice(0, 7).map((date) => <span key={dayKey(date)} className="muted calendar-weekday">{date.toLocaleDateString(undefined, { weekday: 'short' })}</span>)}
      {days.map((date) => {
        const key = dayKey(date)
        const count = result.data?.filter((meeting) => dayKey(new Date(meeting.startsAt)) <= key &&
          dayKey(new Date(new Date(meeting.endsAt).getTime() - 1)) >= key && !meeting.cancelled).length || 0
        return <button key={key} type="button" className={'calendar-day' + (view === 'month' && date.getMonth() !== anchor.getMonth() ? ' outside' : '')}
          aria-label={date.toDateString() + (count ? ', ' + count + ' meetings' : '')} aria-current={key === currentDay ? 'date' : undefined}
          aria-pressed={key === selectedDay} onClick={() => setSelected(key)}><strong>{date.getDate()}</strong>{count > 0 && <span className="pill">{count}</span>}</button>
      })}
    </div>}
    <section className="stack"><h2>{new Date(selectedDay + 'T12:00').toLocaleDateString(undefined, { dateStyle: 'long' })}</h2>
      {!todays.length && !result.loading && <Empty title="No meetings scheduled" />}
      {todays.map((meeting) => <div className="card stack" key={meeting._id}>
        <div className="line split"><Link to={'/meetings/' + meeting._id}><strong>{meeting.title}</strong></Link>
          <span className="muted">{meeting.cancelled ? 'Cancelled' : new Date(meeting.startsAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</span></div>
        {!meeting.cancelled && new Date(meeting.endsAt) > new Date() && (meeting.owner === user.id
          ? <div className="line"><button onClick={() => setEditor(meeting)}>Edit</button><button onClick={async () => {
            if (await ask('Cancel meeting?', 'Cancel this meeting for all attendees?', 'Cancel meeting', { danger: true }) && await act(() => api.patch('/meetings/' + meeting._id, { cancelled: true }), 'Meeting cancelled')) reload()
          }}>Cancel meeting</button></div>
          : <label className="line">Your response<select value={meeting.responses?.[user.id] || ''} onChange={async (event) => {
            if (await act(() => api.put('/meetings/' + meeting._id + '/rsvp', { response: event.target.value }))) reload()
          }}><option value="" disabled>Respond</option><option value="accepted">Accept</option><option value="tentative">Tentative</option><option value="declined">Decline</option></select></label>)}
      </div>)}
    </section>
    <section className="stack"><h2>Upcoming meetings</h2><LoadState result={upcoming} />
      {upcoming.data?.length === 0 && <p className="muted">No upcoming meetings.</p>}
      {upcoming.data?.slice(0, 6).map((meeting) => <MeetingLink key={meeting._id} meeting={meeting} />)}</section>
  </section>
}

function MeetingForm({ meeting, user, selectedDay, save, dismiss }) {
  const act = useFeedback()
  const [people, setPeople] = useState((meeting.participants || []).map((person) => person?._id).filter((id) => id && id !== user.id))
  const start = meeting.startsAt || selectedDay + 'T09:00'
  const end = meeting.endsAt || selectedDay + 'T09:30'
  return <GlassPopover as="form" trigger=".schedule-toggle" dismiss={dismiss} aria-label="Meeting editor" className="card stack" onSubmit={(event) => {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    void act(() => save({ title: values.get('title'), video: values.has('video'), lobby: values.has('lobby'), reminderMinutes: Number(values.get('reminder')), startsAt: new Date(values.get('start')).toISOString(),
      endsAt: new Date(values.get('end')).toISOString(), participants: people }))
  }}>
    <label>Title<input name="title" required maxLength={120} defaultValue={meeting.title} /></label>
    <div className="line">
      <label>Starts<input name="start" type="datetime-local" required defaultValue={localInput(start)} /></label>
      <label>Ends<input name="end" type="datetime-local" required defaultValue={localInput(end)} /></label>
    </div>
    <label className="line"><input type="checkbox" name="video" defaultChecked={meeting.video ?? true} /> Video enabled</label>
    <label className="line"><input type="checkbox" name="lobby" defaultChecked={meeting.lobby ?? true} /> Require organizer admission</label>
    <label>Remind participants<select name="reminder" defaultValue={meeting.reminderMinutes ?? 10}>
      {[0, 5, 10, 15, 30, 60, 1440].map((minutes) => <option key={minutes} value={minutes}>{minutes === 0 ? 'At start time' : minutes + ' minutes before'}</option>)}
    </select></label>
    <People selected={people} onChange={setPeople} legend="Invite participants" />
    <button className="primary" disabled={people.length > 5}>Save meeting</button>
  </GlassPopover>
}
