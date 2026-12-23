import { useDetailTitle } from '../context/TabTitle.jsx'
import { Room, Departed } from './Room.jsx'
import { useSelector } from 'react-redux'
import { useCallRecording } from '../hooks/useCallRecording.js'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { PhoneIncoming } from 'lucide-react'
import { api } from '../services/api.js'
import { useLoad } from '../hooks/useLoad.js'
import { useMeeting } from '../hooks/useMeeting.js'
import { useEvent, useSocket } from '../context/realtime.jsx'
import { useFeedback } from '../context/feedback.jsx'
import { LoadState } from '../components/States.jsx'
import { canJoinMeeting, MeetingDashboard, meetingTime } from './MeetingDashboard.jsx'

export { meetingTime }

export function IncomingCall() {
  const [call, setCall] = useState(null)
  useEvent('incoming-call', setCall)
  useEvent('call-dismissed', ({ id }) => setCall((current) => current?.id === id ? null : current))
  useEffect(() => {
    if (!call) return
    const timer = setTimeout(() => setCall(null), 35_000)
    return () => clearTimeout(timer)
  }, [call])
  if (!call) return null
  return <aside className="incoming-call stack" aria-label="Incoming call"><div className="line" role="status"><span className="call-symbol"><PhoneIncoming size={22} /></span><div><strong>{call.caller} is calling</strong><p>{call.title}</p></div></div>
    <div className="line"><Link className="primary" to={'/meetings/' + call.id} onClick={() => setCall(null)}>Open call</Link><button onClick={() => { setCall(null); void api.post('/meetings/' + call.id + '/dismiss-call').catch(() => {}) }}>Dismiss</button></div></aside>
}

export function Meetings() {
  const { meetingId } = useParams()
  const list = useLoad(meetingId ? null : '/meetings')
  const detail = useLoad(meetingId ? '/meetings/' + meetingId : null)
  useDetailTitle(!detail.error && detail.data?.title, 'Meeting')
  useEvent('meeting', (event) => {
    if (!meetingId) list.reload()
    else if (event.id === meetingId) detail.reload()
  })
  useEvent('connect', list.reload)

  if (meetingId) return <section className="page"><Link className="muted" to="/meetings">All meetings</Link><LoadState result={detail} />
    {detail.data && <MeetingDetail key={meetingId} meeting={detail.data} />}</section>

  return <MeetingDashboard list={list} />
}

export function MeetingLink({ meeting }) {
  return <Link className="card line split" to={'/meetings/' + meeting._id}><strong>{meeting.title}</strong>
    <span className="muted">{meeting.cancelled ? 'Cancelled' : meetingTime(meeting.startsAt)}</span></Link>
}

function MeetingDetail({ meeting }) {
  const act = useFeedback()
  const [active, setActive] = useState(false)
  const [ended, setEnded] = useState(false)
  const stop = useCallback((reason) => { setActive(false); setEnded(typeof reason === 'string' ? reason : 'The meeting ended.') }, [])
  const available = canJoinMeeting(meeting)
  if (ended) return <Departed reason={ended} rejoin={available && ended === 'left' && (() => { setEnded(false); setActive(true) })} />
  return <div className="stack">
    <header className="line split"><div><h1>{meeting.title}</h1><p className="muted">{meetingTime(meeting.startsAt)}</p></div>
      <button onClick={() => act(() => navigator.clipboard.writeText(new URL('/meetings/' + meeting._id, window.location.origin).href), 'Meeting link copied')}>Copy invitation link</button>
    </header>
    <p className="muted">Invited {meeting.participants.map((person) => person?.name).filter(Boolean).join(', ')}</p>
    {!active && <div className="card stack">
      {available ? <button className="primary" onClick={() => { setActive(true); setEnded(false) }}>Join {meeting.video ? 'video' : 'audio'} call</button>
        : <p>{meeting.cancelled ? 'This meeting was cancelled.' : 'This meeting is outside its join window.'}</p>}
    </div>}
    {active && <Call meeting={meeting} stop={stop} />}
  </div>
}

function Call({ meeting, stop }) {
  const call = useMeeting(meeting, true, stop)
  const user = useSelector((state) => state.account.user)
  const socket = useSocket()
  const act = useFeedback()
  const stage = useRef(null)
  const [waiting, setWaiting] = useState([])
  const [recording, setRecording] = useState(null)
  const host = meeting.owner === user.id
  useEvent('meeting:lobby', setWaiting)
  useEvent('meeting:recording', (event) => setRecording(event.state === 'stopped' ? null : { ...event, answered: false }))
  useEvent('disconnect', () => { setRecording(null); setWaiting([]) })
  async function control(fields) {
    return act(async () => {
      if (!socket?.connected) throw new Error('Meeting connection is unavailable')
      const result = await socket.timeout(5000).emitWithAck('meeting:control', fields)
      if (result.error) throw new Error(result.error)
      return true
    })
  }
  const file = useCallRecording(host && recording?.state === 'approved' ? recording.round : null, stage, call.microphone, (error) => {
    setRecording(null)
    void control({ action: 'stop-recording' })
    void act(() => { throw error })
  })
  return <Room {...{ meeting, user, call, host, control, recording, stage, stop }}>
    {call.error && <div className="line"><p className="error" role="alert">{call.error}</p>{call.stream && <button onClick={call.retry}>Reconnect call</button>}</div>}
    {call.connecting && <span role="status">Connecting to meeting…</span>}
    {call.waiting && <p role="status">Waiting for the organizer to admit you.</p>}
    {host && waiting.length > 0 && <section className="stack" aria-label="Meeting lobby">
      <h3>Waiting in lobby</h3>{waiting.map((person) => <div className="line" key={person.id}>
        <strong>{person.name}</strong><button onClick={() => control({ action: 'admit', target: person.id })}>Admit {person.name}</button>
        <button onClick={() => control({ action: 'deny', target: person.id })}>Decline {person.name}</button>
      </div>)}
    </section>}
    {recording?.state === 'requested' && <div className="line" role="status">
      {recording.answered ? 'Waiting for all participants to consent.' : <>
        <strong>The organizer requests recording. Audio and video will be saved locally by the organizer.</strong>
        {[true, false].map((consent) => <button key={String(consent)} onClick={async () => {
          if (await control({ action: 'consent', round: recording.round, consent })) setRecording((current) =>
            current?.state === 'requested' && current.round === recording.round ? { ...current, answered: true } : current)
        }}>{consent ? 'Consent to recording' : 'Decline recording'}</button>)}
      </>}
    </div>}
    {recording?.state === 'approved' && <div className="line recording-indicator"><span role="status">Recording enabled with everyone’s consent</span><button onClick={() => control({ action: 'consent', round: recording.round, consent: false })}>Withdraw consent</button></div>}
    {file && <a download={'Relay recording.' + file.extension} href={file.url}>Download recording</a>}
  </Room>
}
