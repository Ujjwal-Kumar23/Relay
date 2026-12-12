import { ArrowRight, CalendarDays, Link2, Sparkle, Video } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Avatar } from '../components/Avatar.jsx'
import { Panel } from '../components/ConversationDetails.jsx'
import { People } from '../components/People.jsx'
import { Empty, LoadState } from '../components/States.jsx'
import { useFeedback } from '../context/feedback.jsx'
import { api } from '../services/api.js'
import './MeetingDashboard.css'

const joinWindow = 15 * 60_000
const tabs = ['Upcoming', 'Past']
const month = new Intl.DateTimeFormat(undefined, { month: 'short' })
const day = new Intl.DateTimeFormat(undefined, { day: 'numeric' })
const upcomingMeeting = (meeting, now) => !meeting.cancelled && Date.parse(meeting.endsAt) > now
export const meetingTime = (value) => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
export const canJoinMeeting = (meeting, now = Date.now()) =>
  upcomingMeeting(meeting, now) && Date.parse(meeting.startsAt) - joinWindow <= now

function LiquidCamera() {
  const illustration = useRef(null)
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible')
  const [inView, setInView] = useState(true)
  useEffect(() => {
    const update = () => setVisible(document.visibilityState === 'visible')
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [])
  useEffect(() => {
    if (!window.IntersectionObserver) return
    const observer = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting))
    observer.observe(illustration.current)
    return () => observer.disconnect()
  }, [])
  return <div ref={illustration} className="meeting-art" aria-hidden="true" data-paused={!visible || !inView}>
    <span className="meeting-art-glow" />
    <div className="meeting-orbit meeting-orbit-first"><span className="meeting-orbit-track"><i /><i /></span></div>
    <div className="meeting-camera"><Video strokeWidth={1.25} /><span className="meeting-reflection" /></div>
    <div className="meeting-orbit meeting-orbit-second"><span className="meeting-orbit-track"><i /><i /></span></div>
    <Sparkle className="meeting-sparkle meeting-sparkle-first" strokeWidth={1.3} />
    <Sparkle className="meeting-sparkle meeting-sparkle-second" strokeWidth={1.4} />
  </div>
}

function InstantCall({ close }) {
  const navigate = useNavigate()
  const act = useFeedback()
  const [participants, setParticipants] = useState([])
  const [busy, setBusy] = useState(false)
  async function start(event) {
    event.preventDefault()
    if (busy || participants.length > 5) return
    const form = new FormData(event.currentTarget)
    setBusy(true)
    try {
      const response = await act(() => api.post('/meetings', {
        title: form.get('title'), video: form.get('video') === 'video', lobby: form.has('lobby'), participants,
      }))
      if (response) navigate('/meetings/' + response.data._id)
    } finally {
      setBusy(false)
    }
  }
  return <Panel title="Start a call" closeLabel="Close start a call" close={close} dismissible={!busy}>
    <form className="stack" onSubmit={start}>
      <label>Title<input name="title" required maxLength={120} placeholder="Project check-in" /></label>
      <label>Call type<select name="video"><option value="video">Video</option><option value="audio">Audio</option></select></label>
      <label className="line"><input type="checkbox" name="lobby" /> Require organizer admission</label>
      <People selected={participants} onChange={setParticipants} legend="Invite participants" />
      <button className="primary" disabled={busy || participants.length > 5}>Start call</button>
    </form>
  </Panel>
}

function JoinByLink({ close }) {
  const navigate = useNavigate()
  const [invalid, setInvalid] = useState(false)
  function join(event) {
    event.preventDefault()
    const value = new FormData(event.currentTarget).get('link').trim()
    try {
      const url = new URL(value, window.location.origin)
      const match = ['https:', 'http:'].includes(url.protocol) && /^\/meetings\/([\da-f]{24})\/?$/i.exec(url.pathname)
      if (match) return navigate('/meetings/' + match[1].toLowerCase())
    } catch { /* The input is not a valid URL. */ }
    setInvalid(true)
  }
  return <Panel title="Join with a link" closeLabel="Close join with a link" close={close}>
    <form className="stack" onSubmit={join}>
      <label>Meeting link<input name="link" type="text" inputMode="url" autoComplete="off" required
        aria-invalid={invalid} aria-describedby={invalid ? 'meeting-link-error' : undefined}
        onChange={() => setInvalid(false)} /></label>
      {invalid && <p className="error" id="meeting-link-error" role="alert">Enter a valid Relay meeting link.</p>}
      <button className="primary">Join meeting</button>
    </form>
  </Panel>
}

function MeetingCard({ meeting, now }) {
  const date = new Date(meeting.startsAt)
  const people = meeting.participants.filter(Boolean)
  const canJoin = canJoinMeeting(meeting, now)
  return <li className="meeting-hub-item">
    <time className="meeting-hub-date" aria-hidden="true" dateTime={meeting.startsAt}>
      <strong>{day.format(date)}</strong><span>{month.format(date)}</span>
    </time>
    <div className="meeting-hub-item-copy">
      <h3>{meeting.title}</h3>
      <p className="muted"><time dateTime={meeting.startsAt}>{meetingTime(meeting.startsAt)}</time>{meeting.cancelled && ' · Cancelled'}</p>
    </div>
    {people.length > 0 && <div className="meeting-hub-avatars" role="img" aria-label={'Participants: ' + people.map(({ name }) => name).join(', ')}>
      {people.map((person) => <span key={person._id} title={person.name}><Avatar user={person} /></span>)}
    </div>}
    <Link className={'meeting-hub-item-link' + (canJoin ? ' primary' : '')} to={'/meetings/' + meeting._id}
      aria-label={(canJoin ? 'Join ' : 'Details for ') + meeting.title}>{canJoin ? 'Join' : 'Details'}</Link>
  </li>
}

export function MeetingDashboard({ list }) {
  const [dialog, setDialog] = useState(null)
  const [tab, setTab] = useState(0)
  const [now, setNow] = useState(Date.now)
  const tabRefs = useRef([])
  const tabId = useId()
  const meetings = list.data
  useEffect(() => {
    const boundaries = meetings?.filter((meeting) => upcomingMeeting(meeting, now))
      .flatMap(({ startsAt, endsAt }) => [Date.parse(startsAt) - joinWindow, Date.parse(endsAt)])
      .filter((time) => time > now)
    if (!boundaries?.length) return
    const timer = setTimeout(() => setNow(Date.now()), Math.min(2_147_483_647, Math.max(0, Math.min(...boundaries) - Date.now())))
    return () => clearTimeout(timer)
  }, [meetings, now])
  const upcoming = meetings?.filter((meeting) => upcomingMeeting(meeting, now)).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
  const past = meetings?.filter((meeting) => !upcomingMeeting(meeting, now))

  function changeTab(event, index) {
    const next = { ArrowLeft: 1 - index, ArrowRight: 1 - index, Home: 0, End: 1 }[event.key]
    if (next === undefined) return
    event.preventDefault()
    setTab(next)
    tabRefs.current[next]?.focus()
  }

  return <section className="page meeting-hub" aria-labelledby="meeting-hub-title">
    <header className="meeting-hub-heading">
      <h1 id="meeting-hub-title">Meetings</h1>
      <p className="muted">Connect, collaborate and stay in sync.</p>
    </header>
    <section className="meeting-hub-hero" aria-labelledby="meeting-hero-title">
      <div className="meeting-hub-hero-copy">
        <p className="meeting-hub-eyebrow">MEET INSTANTLY</p>
        <h2 id="meeting-hero-title">Start a conversation.</h2>
        <p>Bring your team together, wherever they are.</p>
        <button className="meeting-hub-start" type="button" onClick={() => setDialog('start')}>
          <Video size={19} aria-hidden="true" /> Meet now <ArrowRight size={16} aria-hidden="true" />
        </button>
      </div>
      <LiquidCamera />
    </section>
    <div className="meeting-hub-actions">
      <Link className="meeting-hub-action" to="/calendar">
        <span className="meeting-hub-action-icon"><CalendarDays size={22} aria-hidden="true" /></span>
        <span><strong>Schedule meeting</strong><small>Plan your next meeting.</small></span>
        <ArrowRight className="meeting-hub-action-arrow" size={17} aria-hidden="true" />
      </Link>
      <button type="button" className="meeting-hub-action" onClick={() => setDialog('join')}>
        <span className="meeting-hub-action-icon"><Link2 size={22} aria-hidden="true" /></span>
        <span><strong>Join with a link</strong><small>Enter meeting details.</small></span>
        <ArrowRight className="meeting-hub-action-arrow" size={17} aria-hidden="true" />
      </button>
    </div>
    <section className="meeting-hub-agenda" aria-labelledby="your-meetings-title">
      <div className="meeting-hub-agenda-heading">
        <h2 id="your-meetings-title">Your meetings</h2>
        <div className="meeting-hub-tabs" role="tablist" aria-labelledby="your-meetings-title">
          {tabs.map((label, index) => <button key={label} type="button" role="tab" id={tabId + '-tab-' + index}
            aria-selected={tab === index} aria-controls={tabId + '-panel-' + index} tabIndex={tab === index ? 0 : -1}
            ref={(element) => { tabRefs.current[index] = element }} onClick={() => setTab(index)}
            onKeyDown={(event) => changeTab(event, index)}>{label}</button>)}
        </div>
      </div>
      <LoadState result={list} />
      {[upcoming, past].map((items, index) => <div key={tabs[index]} role="tabpanel" id={tabId + '-panel-' + index}
        aria-labelledby={tabId + '-tab-' + index} hidden={tab !== index} tabIndex={0}>
        {tab === index && items?.length > 0 && <ul className="meeting-hub-list">
          {items.map((meeting) => <MeetingCard key={meeting._id} meeting={meeting} now={now} />)}
        </ul>}
        {tab === index && items?.length === 0 && <div className="meeting-hub-empty">
          <Empty title={index === 0 ? 'No upcoming meetings' : 'No past meetings'} />
        </div>}
      </div>)}
    </section>
    {dialog === 'start' && <InstantCall close={() => setDialog(null)} />}
    {dialog === 'join' && <JoinByLink close={() => setDialog(null)} />}
  </section>
}
