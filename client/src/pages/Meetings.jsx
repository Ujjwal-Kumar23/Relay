import { MenuDetails } from '../components/MenuDetails.jsx'
import { useSelector } from 'react-redux'
import { useCallRecording } from '../hooks/useCallRecording.js'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { CalendarDays, Mic, MicOff, MonitorUp, PhoneIncoming, PhoneOff, Users, Video, VideoOff } from 'lucide-react'
import { api } from '../services/api.js'
import { useLoad } from '../hooks/useLoad.js'
import { useMeeting } from '../hooks/useMeeting.js'
import { useEvent, useSocket } from '../context/realtime.jsx'
import { useFeedback } from '../context/feedback.jsx'
import { LoadState, Empty } from '../components/States.jsx'
import { People } from '../components/People.jsx'

export const meetingTime = (value) => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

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
  const navigate = useNavigate()
  const act = useFeedback()
  const [participants, setParticipants] = useState([])
  const list = useLoad(meetingId ? null : '/meetings')
  const detail = useLoad(meetingId ? '/meetings/' + meetingId : null)
  useEvent('meeting', (event) => {
    if (!meetingId) list.reload()
    else if (event.id === meetingId) detail.reload()
  })
  useEvent('connect', list.reload)

  if (meetingId) return <section className="page"><Link className="muted" to="/meetings">All meetings</Link><LoadState result={detail} />
    {detail.data && <MeetingDetail key={meetingId} meeting={detail.data} />}</section>

  const upcoming = list.data?.filter((meeting) => !meeting.cancelled && new Date(meeting.endsAt) > new Date())
  const history = list.data?.filter((meeting) => meeting.cancelled || new Date(meeting.endsAt) <= new Date())
  return <section className="page">
    <div className="line split"><h1>Meetings</h1><Link className="line" to="/calendar"><CalendarDays size={18} /> Schedule on calendar</Link></div>
    <form className="card stack" onSubmit={async (event) => {
      event.preventDefault()
      const form = new FormData(event.currentTarget)
      const response = await act(() => api.post('/meetings', { title: form.get('title'), video: form.get('video') === 'video', lobby: form.has('lobby'), participants }))
      if (response) navigate('/meetings/' + response.data._id)
    }}>
      <h2>Start a call</h2>
      <label>Title<input name="title" required maxLength={120} placeholder="Project check-in" /></label>
      <label>Call type<select name="video"><option value="video">Video</option><option value="audio">Audio</option></select></label>
      <label className="line"><input type="checkbox" name="lobby" /> Require organizer admission</label>
      <People selected={participants} onChange={setParticipants} legend="Invite participants" />
      <button className="primary" disabled={participants.length > 5}>Start call</button>
    </form>
    <LoadState result={list} />
    <div className="stack"><h2>Upcoming</h2>{!upcoming?.length && !list.loading && <Empty title="No upcoming meetings" />}
      {upcoming?.map((meeting) => <MeetingLink key={meeting._id} meeting={meeting} />)}</div>
    <div className="stack"><h2>History</h2>{!history?.length && !list.loading && <Empty title="No past meetings" />}
      {history?.map((meeting) => <MeetingLink key={meeting._id} meeting={meeting} />)}</div>
  </section>
}

export function MeetingLink({ meeting }) {
  return <Link className="card line split" to={'/meetings/' + meeting._id}><strong>{meeting.title}</strong>
    <span className="muted">{meeting.cancelled ? 'Cancelled' : meetingTime(meeting.startsAt)}</span></Link>
}

function MeetingDetail({ meeting }) {
  const act = useFeedback()
  const [active, setActive] = useState(false)
  const [ended, setEnded] = useState(false)
  const stop = useCallback((reason) => { setActive(false); setEnded(typeof reason === 'string' ? reason : 'You left the call.') }, [])
  const available = !meeting.cancelled && new Date(meeting.endsAt) > new Date()
    && new Date(meeting.startsAt).getTime() - 15 * 60_000 <= Date.now()
  return <div className="stack">
    <header className="line split"><div><h1>{meeting.title}</h1><p className="muted">{meetingTime(meeting.startsAt)}</p></div>
      <button onClick={() => act(() => navigator.clipboard.writeText(new URL('/meetings/' + meeting._id, window.location.origin).href), 'Meeting link copied')}>Copy invitation link</button>
    </header>
    <p className="muted">Invited {meeting.participants.map((person) => person?.name).filter(Boolean).join(', ')}</p>
    {!active && <div className="card stack">
      {ended && <p role="status">{ended}</p>}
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
  return <section className="call-stage stack" aria-label="Active call">
    <header className="line split"><h2>{meeting.video ? 'Video call' : 'Audio call'}</h2><span className="call-count">{1 + call.peers.length} in call</span></header>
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
    <div className="videos" ref={stage}>
      <Media stream={call.stream} label="You" muted />
      {call.peers.map((peer) => <Media key={peer.id} stream={peer.stream} label={peer.name} connection={peer.connection} />)}
    </div>
    <MenuDetails className="call-participants"><summary><Users size={17} /> Participants ({1 + call.peers.length})</summary><ul><li>You</li>{call.peers.map((peer) => <li key={peer.id} className="line">{peer.name}{host && <>
        <button onClick={() => control({ action: 'mute', target: peer.id })}>Mute {peer.name}</button>
        <button onClick={() => control({ action: 'remove', target: peer.id })}>Remove {peer.name}</button>
      </>}</li>)}</ul></MenuDetails>
    <div className="line call-controls" aria-label="Meeting controls">
      <button aria-pressed={call.muted} onClick={call.toggleMute} disabled={!call.stream}>{call.muted ? <MicOff size={18} /> : <Mic size={18} />}{call.muted ? 'Unmute' : 'Mute'}</button>
      <button aria-pressed={call.camera} onClick={call.toggleCamera} disabled={!call.stream}>{call.camera ? <Video size={18} /> : <VideoOff size={18} />}{call.camera ? 'Turn camera off' : 'Turn camera on'}</button>
      <button aria-pressed={call.sharing} onClick={call.toggleScreen} disabled={!call.stream || !navigator.mediaDevices?.getDisplayMedia}><MonitorUp size={18} />{call.sharing ? 'Stop sharing' : 'Share screen'}</button>
      {call.blurAvailable && <button aria-pressed={Boolean(call.blur)} onClick={() => act(call.toggleBlur)}>{call.blur ? 'Turn blur off' : 'Blur background'}</button>}
      {host && !call.connecting && !call.waiting && !call.error && <button onClick={() => control({ action: recording ? 'stop-recording' : 'request-recording' })}>
        {recording ? 'Stop recording' : 'Request recording'}</button>}
      <button className="danger" onClick={stop}><PhoneOff size={18} /> Leave</button>
    </div>
  </section>
}

function Media({ stream, label, muted, connection }) {
  const [element, setElement] = useState(null)
  useEffect(() => {
    if (element) element.srcObject = stream ?? null
  }, [element, stream])
  return <figure className="video-tile"><video autoPlay playsInline muted={muted} ref={setElement} />
    <figcaption>{label}{connection === 'failed' ? ' · connection failed' : ''}</figcaption></figure>
}
