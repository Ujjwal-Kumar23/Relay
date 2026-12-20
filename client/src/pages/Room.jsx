import { preferences } from '../services/devicePreferences.js'
import { useDecision } from '../context/overlays.jsx'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useSelector } from 'react-redux'
import { Link } from 'react-router-dom'
import { Ellipsis, Hand, Info, Maximize, MessageSquare, Mic, MicOff, MonitorUp, PhoneOff, Send, Smile, Users, Video, VideoOff, X } from 'lucide-react'
import { Avatar } from '../components/Avatar.jsx'
import { useEvent, useSocket } from '../context/realtime.jsx'
import { useFeedback } from '../context/feedback.jsx'
import './Room.css'

function Surface({ children }) {
  const theme = useSelector((state) => state.account.user.theme)
  useEffect(() => {
    const root = document.querySelector('.workspace')
    if (root) root.inert = true
    return () => { if (root) root.inert = false }
  }, [])
  return createPortal(<div className="room" data-theme={theme}>{children}</div>, document.body)
}

export function Departed({ reason, rejoin }) {
  return <Surface><section className="farewell">
    <img src="/relay.svg" alt="Relay" width="56" />
    <h1>You’ve left the meeting.</h1>
    {reason !== 'left' && <p>{reason}</p>}
    {rejoin && <button onClick={rejoin}>Rejoin Meeting</button>}
    <Link to="/meetings">Return to Meetings</Link>
  </section></Surface>
}

function Tool({ icon: Icon, label, active, children, ...props }) {
  return <button className="tool" title={label} aria-label={label} aria-pressed={active} {...props}>
    <Icon size={20} />{children}
  </button>
}

function Duration() {
  const [start] = useState(Date.now)
  const [seconds, tick] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => tick(Math.floor((Date.now() - start) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [start])
  return <time>{new Date(seconds * 1000).toISOString().slice(seconds >= 3600 ? 11 : 14, 19)}</time>
}

function Tile({ person, speaking, focus }) {
  const account = useSelector(state => state.account.user.id)
  const video = useRef()
  const { stream, camera, sharing, self, muted, hand, name, connection } = person
  // Tabs opened before deployment send WebRTC frames without camera status.
  const [hasFrames, setHasFrames] = useState(false)
  const visible = sharing || (camera ?? hasFrames)
  useEffect(() => {
    const element = video.current
    const output = preferences(account).audiooutput
    if (!self && output && element.setSinkId) {
      // Keep the default output if permission was revoked or the device disconnected.
      element.setSinkId(output).catch(() => {})
    }
    element.srcObject = stream ?? null
    return () => { element.srcObject = null }
  }, [stream, account, self])
  return <figure className="room-tile" data-speaking={speaking} data-focus={focus} data-share={sharing}>
    <video ref={video} autoPlay muted={self} playsInline style={{ opacity: visible ? 1 : 0 }}
      onResize={(event) => setHasFrames(event.currentTarget.videoWidth > 0)} />
    {!visible && <Avatar user={person} />}
    {hand && <span className="raised" title="Hand raised">✋</span>}
    <figcaption>{muted ? <MicOff size={15}/> : <Mic size={15}/>}{self ? 'You' : name}{connection === 'failed' && ' · Connection failed'}</figcaption>
    {speaking && <span className="voice" aria-label="Speaking"><i/><i/><i/></span>}
  </figure>
}

// Keep analysers attached across layout, panel and roster changes.
function useSpeakers(people) {
  const meters = useRef(new Map())
  const context = useRef()
  const [voices, setVoices] = useState([])
  useEffect(() => {
    if (!window.AudioContext) return
    const audio = context.current = new AudioContext()
    const resume = () => { if (audio.state === 'suspended') void audio.resume() }
    document.addEventListener('pointerdown', resume)
    const samples = new Float32Array(1024)
    const timer = setInterval(() => {
      const active = []
      for (const [id, meter] of meters.current) {
        meter.node.getFloatTimeDomainData(samples)
        let energy = 0
        for (const sample of samples) energy += sample * sample
        if (energy / samples.length > 0.00045) meter.until = Date.now() + 350
        if (meter.until > Date.now()) active.push(id)
      }
      setVoices((previous) => previous.join() === active.join() ? previous : active)
    }, 90)
    return () => {
      clearInterval(timer)
      document.removeEventListener('pointerdown', resume)
      meters.current.clear()
      void audio.close()
    }
  }, [])
  useEffect(() => {
    const audio = context.current
    if (!audio) return
    const tracks = new Map(people.map((p) => [p.id, !p.muted && p.audio?.getAudioTracks()[0]]))
    for (const [id, meter] of meters.current) {
      if (tracks.get(id) !== meter.track) {
        meter.source.disconnect()
        meters.current.delete(id)
      }
    }
    for (const [id, track] of tracks) {
      if (!track || meters.current.has(id)) continue
      const node = audio.createAnalyser()
      node.fftSize = 1024
      const source = audio.createMediaStreamSource(new MediaStream([track]))
      source.connect(node)
      meters.current.set(id, { node, source, track })
    }
  }, [people])
  return voices
}

export function Stage({ people, stage, layout }) {
  const voices = useSpeakers(people)
  const [width, resize] = useState(window.innerWidth)
  const [last, remember] = useState(null)
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => resize(entry.contentRect.width))
    observer.observe(stage.current)
    return () => observer.disconnect()
  }, [stage])
  useEffect(() => { if (voices.length) remember(voices[0]) }, [voices])
  const count = people.length
  const columns = Math.min(width < 540 ? (count <= 2 ? 1 : 2) : width < 840 ? 3 : width < 1060 ? 4 : 5,
    count === 1 ? 1 : count <= 4 ? 2 : count <= 6 ? 3 : count <= 12 ? 4 : 5)
  const focus = layout === 'Presentation' ? people.find((p) => p.sharing)
    : layout === 'Speaker' && (people.find((p) => p.id === (voices[0] || last)) || people[1] || people[0])
  return <div ref={stage} className="room-stage" data-strip={Boolean(focus && count > 1)}
    style={{ '--cols': columns, '--rows': Math.ceil(count / columns), '--others': count - 1 }}>
    {people.map((person) => <Tile key={person.id} person={person} speaking={!person.muted && voices.includes(person.id)} focus={focus === person}/>)}
  </div>
}

function Devices({ call }) {
  const [devices, set] = useState([])
  const act = useFeedback()
  useEffect(() => { void act(async () => set(await navigator.mediaDevices.enumerateDevices())) }, [act])
  return ['audio', 'video'].map((kind) => <label key={kind}>{kind === 'audio' ? 'Microphone' : 'Camera'}
    <select value={call.microphone?.getTracks().find((t) => t.kind === kind)?.getSettings().deviceId || ''}
      onChange={(e) => act(() => call.device(kind, e.target.value))}>
      <option value="" disabled>Select device</option>
      {devices.filter((d) => d.kind === kind + 'input' && d.deviceId).map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label || kind}</option>)}
    </select>
  </label>)
}

export function Room({ meeting, user, call, host, control, recording, stage, stop, children }) {
  const ask = useDecision()
  const socket = useSocket()
  const act = useFeedback()
  const [panel, show] = useState('')
  const [menu, open] = useState('')
  const [layout, choose] = useState('Grid')
  const [override, switchLayout] = useState(null)
  const [messages, append] = useState([])
  const [unread, mark] = useState(false)
  const [reactions, float] = useState([])
  const bottom = useRef()
  const ready = call.joined && !call.waiting && !call.connecting
  const profile = (peer) => meeting.participants.find((p) => p?._id === peer.user) ?? { _id: peer.user }
  const people = [{ ...user, ...call, self: true, user: user.id, audio: call.microphone },
    ...call.peers.map((p) => ({ ...profile(p), ...p, audio: p.stream }))]
  const sharing = people.some((p) => p.sharing)
  const view = sharing ? override || 'Presentation' : layout
  useEffect(() => { if (!sharing) switchLayout(null) }, [sharing])
  useEffect(() => {
    const escape = (e) => {
      if (e.key !== 'Escape' || document.querySelector('dialog:modal')) return
      if (menu) open('')
      else show('')
    }
    const outside = (e) => { if (!e.target.closest('.room-popup, [aria-haspopup]')) open('') }
    document.addEventListener('keydown', escape)
    document.addEventListener('pointerdown', outside)
    return () => {
      document.removeEventListener('keydown', escape)
      document.removeEventListener('pointerdown', outside)
    }
  }, [menu])
  useEffect(() => { if (panel === 'Chat') bottom.current?.scrollIntoView() }, [messages, panel])
  useEvent('meeting:interaction', (event) => {
    if (event.type === 'chat') {
      append((items) => [...items.slice(-199), event])
      if (panel !== 'Chat') mark(true)
    } else float((items) => [...items.slice(-5), event])
  })
  const send = (event) => { if (ready && socket.connected) socket.emit('meeting:interaction', event) }
  const toggle = (key) => { open(menu === key ? '' : key) }
  const panels = [['Meeting information', Info], ['Participants', Users], ['Chat', MessageSquare]]
  const sideTools = <div className="room-side">{panels.map(([key, icon]) =>
    <Tool key={key} label={key} icon={icon} active={panel === key} onClick={() => {
      show(panel === key ? '' : key)
      if (key === 'Chat') mark(false)
    }}>{key === 'Participants' && <b>{people.length}</b>}{key === 'Chat' && unread && <b aria-label="Unread messages"/>}</Tool>)}</div>
  return <Surface>
    <header><img src="/relay.svg" width="30" alt="Relay"/><strong>{meeting.title}</strong>
      {ready && <Duration/>}<span><Users size={16}/>{people.length}</span>{sideTools}
    </header>
    <div className="room-notices">{children}</div>
    <div className="room-body">
      <Stage {...{ stage, people }} layout={view}/>
      <aside className="room-panel" inert={!panel} data-open={!!panel}>
        {panel && <><header><h2>{panel}{panel === 'Participants' && ' (' + people.length + ')'}</h2>
          <Tool icon={X} label="Close panel" onClick={() => show('')}/></header>
          {panel === 'Meeting information' && <div className="stack"><strong>{meeting.title}</strong>
            <p>{new Date(meeting.startsAt).toLocaleString()}</p>
            <button onClick={() => act(() => navigator.clipboard.writeText(location.href), 'Meeting link copied')}>Copy invitation link</button></div>}
          {panel === 'Participants' && <div className="room-list">{people.map((p) =>
            <div key={p.id} className="room-person"><Avatar user={p}/><div><strong>{p.name}</strong>
              {p.self && ' (You)'}{p.user === meeting.owner && <small>Host</small>}
              {host && !p.self && <div>{['mute', 'remove'].map((action) =>
                <button key={action} onClick={async () => {
                  if (action === 'remove' && !await ask('Remove participant?', 'Remove this participant from the meeting?', 'Remove', { danger: true })) return
                  control({ action, target: p.id })
                }}>{action}</button>)}</div>}</div>
              {p.hand && '✋'}{p.muted ? <MicOff aria-label="Muted"/> : <Mic aria-label="Microphone on"/>}
              {p.camera ? <Video aria-label="Camera on"/> : <VideoOff aria-label="Camera off"/>}</div>)}</div>}
          {panel === 'Chat' && <><div className="room-list" role="log">
            {!messages.length && <p>Messages are visible to everyone currently in the call.</p>}
            {messages.map(({ from, text, at }, i) => <div className="room-person" key={at + '-' + i}>
              <Avatar user={{ ...profile(from), name: from.name }}/><div><strong>{from.name}</strong>
              <small>{new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</small><p>{text}</p></div></div>)}
            <div ref={bottom}/></div>
            <form onSubmit={(e) => {
              e.preventDefault()
              const input = e.currentTarget.elements.message
              if (!ready || !input.value.trim()) return
              send({ type: 'chat', text: input.value })
              input.value = ''
            }}><input name="message" aria-label="Message" placeholder="Message everyone" maxLength={1500}/>
              <Tool icon={Send} label="Send" disabled={!ready}/></form></>}
        </>}
      </aside>
    </div>
    <footer><strong>{meeting.title}</strong>
      <div className="room-dock">
        <Tool icon={call.muted ? MicOff : Mic} label={call.muted ? 'Unmute' : 'Mute'} data-off={call.muted} disabled={!call.stream} onClick={call.toggleMute}/>
        <Tool icon={call.camera ? Video : VideoOff} label={call.camera ? 'Turn camera off' : 'Turn camera on'} data-off={!call.camera} disabled={!call.stream} onClick={call.toggleCamera}/>
        <Tool icon={MonitorUp} label={call.sharing ? 'Stop sharing' : 'Share screen'} active={call.sharing} disabled={!ready || !navigator.mediaDevices?.getDisplayMedia} onClick={call.toggleScreen}/>
        <Tool icon={Smile} label="Reactions" aria-haspopup="true" active={menu === 'emoji'} disabled={!ready} onClick={() => toggle('emoji')}/>
        <Tool icon={Hand} label={call.hand ? 'Lower hand' : 'Raise hand'} active={!!call.hand} disabled={!ready} onClick={call.toggleHand}/>
        <Tool icon={Ellipsis} label="More options" aria-haspopup="true" active={menu === 'more'} onClick={() => toggle('more')}/>
        <Tool icon={PhoneOff} label="Leave" data-leave onClick={() => stop('left')}/>
        {menu === 'emoji' && <div className="room-popup emoji" data-open="true">{['👍','❤️','😂','👏','🎉'].map((emoji) =>
          <button key={emoji} title={emoji} onClick={() => { send({ type: 'reaction', emoji }); open('') }}>{emoji}</button>)}</div>}
        {menu === 'more' && <div className="room-popup stack" data-open="true">
          <label>Layout<select aria-label="Layout" value={view} onChange={(e) => (sharing ? switchLayout : choose)(e.target.value)}>
            <option>Grid</option><option>Speaker</option><option disabled={!sharing}>Presentation</option>
          </select></label>
          {call.stream && <Devices call={call}/>}
          {call.blurAvailable && <button onClick={() => act(call.toggleBlur)}>{call.blur ? 'Turn blur off' : 'Blur background'}</button>}
          {document.fullscreenEnabled && <button onClick={() => { open(''); void act(() => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()) }}><Maximize size={16}/> Toggle full screen</button>}
          {host && ready && <button onClick={() => { open(''); void control({ action: recording ? 'stop-recording' : 'request-recording' }) }}>{recording ? 'Stop recording' : 'Request recording'}</button>}
        </div>}
        {reactions.map((r, i) => <span className="room-reaction" style={{ left: (15 + i * 12) + '%' }} key={r.from.id + '-' + r.at}
          onAnimationEnd={() => float((items) => items.filter((item) => item !== r))}>{r.emoji} {r.from.name}</span>)}
      </div>{sideTools}
    </footer>
  </Surface>
}
