import { preferredInput } from '../services/devicePreferences.js'
import { useSelector } from 'react-redux'
import { useEffect, useRef, useState } from 'react'
import { useSocket } from '../context/realtime.jsx'
import { api, errorText } from '../services/api.js'

export function useMeeting(meeting, active, onEnd) {
  const account = useSelector(state => state.account.user.id)
  const socket = useSocket()
  const session = useRef(null)
  const [view, setView] = useState({ peers: [], connecting: true })
  const [controls, setControls] = useState({ muted: false, camera: false, sharing: false })

  useEffect(() => {
    if (socket?.connected && view.joined && !view.connecting && !view.waiting) {
      const { muted, camera, sharing, hand = false } = controls
      socket.emit('meeting:interaction', { type: 'status', muted, camera, sharing, hand })
    }
  }, [socket, controls, view.joined, view.connecting, view.waiting])

  useEffect(() => {
    if (!active || !socket) return
    let disposed = false
    const peers = new Map()
    const state = { stream: null, share: null, preview: null }
    function render() {
      if (disposed) return
      setView((value) => ({ ...value, stream: state.preview ?? state.stream, microphone: state.stream, peers: [...peers.values()].map(({ person, stream, pc }) => ({
        ...person, stream, connection: pc.connectionState,
      })) }))
    }
    function error(message) {
      if (!disposed) setView((value) => ({ ...value, error: message, connecting: false }))
    }
    function send(target, data) {
      if (socket.connected && !disposed) socket.emit('meeting:signal', { target, ...data })
    }
    function resetPeers() {
      for (const { pc } of peers.values()) pc.close()
      peers.clear()
      render()
    }

    let iceServers
    function ensure(person) {
      if (peers.has(person.id)) return peers.get(person.id)
      const pc = new RTCPeerConnection({ iceServers })
      const item = { person, pc, video: null, stream: new MediaStream(), ice: [], queue: Promise.resolve() }
      peers.set(person.id, item)
      pc.ontrack = ({ track }) => {
        item.stream.addTrack(track)
        render()
      }
      pc.onconnectionstatechange = render
      pc.onicecandidate = ({ candidate }) => {
        if (candidate) send(person.id, { candidate: candidate.toJSON() })
      }
      return item
    }
    const selectedVideo = () => state.share?.getVideoTracks()[0] ?? state.stream?.getVideoTracks()[0] ?? null
    async function accept({ from, description, candidate }) {
      if (!state.stream || disposed) return
      const item = ensure(from)
      item.queue = item.queue.then(async () => {
        const { pc } = item
        if (disposed || pc.signalingState === 'closed') return
        if (description) {
          await pc.setRemoteDescription(description)
          for (const waiting of item.ice.splice(0)) await pc.addIceCandidate(waiting)
          if (description.type === 'offer') {
            const audio = pc.getTransceivers().find(({ receiver }) => receiver.track.kind === 'audio')
            const video = pc.getTransceivers().find(({ receiver }) => receiver.track.kind === 'video')
            if (!audio || !video) throw new Error('The peer did not offer audio and video tracks')
            audio.direction = 'sendrecv'
            video.direction = 'sendrecv'
            item.video = video.sender
            await audio.sender.replaceTrack(state.stream.getAudioTracks()[0] ?? null)
            await item.video.replaceTrack(selectedVideo())
            await pc.setLocalDescription(await pc.createAnswer())
            send(from.id, { description: pc.localDescription.toJSON() })
          }
        } else if (pc.remoteDescription) await pc.addIceCandidate(candidate)
        else item.ice.push(candidate)
      }).catch((cause) => error(errorText(cause)))
    }
    function update(person) {
      const item = peers.get(person.id)
      if (item) { item.person = person; render() }
    }
    function peerJoined(person) {
      if (state.stream && !disposed) { ensure(person); render() }
    }
    function remove({ id }) {
      peers.get(id)?.pc.close()
      peers.delete(id)
      render()
    }
    let joining = false
    async function join() {
      if (disposed || joining || !state.stream || !socket.connected) return
      joining = true
      try {
        const response = await socket.timeout(12_000).emitWithAck('meeting:join', meeting._id)
        if (disposed) return
        if (response.error) throw new Error(response.error)
        if (response.waiting) {
          setView((value) => ({ ...value, connecting: false, waiting: true }))
          return
        }
        for (const person of response.peers) {
          const item = ensure(person)
          item.queue = item.queue.then(async () => {
            const audio = item.pc.addTransceiver('audio', { direction: 'sendrecv' }).sender
            item.video = item.pc.addTransceiver('video', { direction: 'sendrecv' }).sender
            await audio.replaceTrack(state.stream.getAudioTracks()[0] ?? null)
            await item.video.replaceTrack(selectedVideo())
            await item.pc.setLocalDescription(await item.pc.createOffer())
            send(person.id, { description: item.pc.localDescription.toJSON() })
          })
          await item.queue
        }
        setView((value) => ({ ...value, joined: true, connecting: false, waiting: false, error: null }))
        render()
      } catch (cause) {
        error(errorText(cause))
      } finally {
        joining = false
      }
    }
    function disconnected(reason) {
      resetPeers()
      if (reason === 'io server disconnect') {
        error('Your connection to the meeting ended')
        return
      }
      setView((value) => ({ ...value, connecting: true }))
    }
    async function resizeVideo(track) {
      await Promise.all([...peers.values()].map((item) => item.video?.replaceTrack(track)))
    }
    async function stopShare() {
      if (!state.share) return
      const stream = state.share
      state.share = null
      state.preview = null
      stream.getTracks().forEach((track) => { track.onended = null; track.stop() })
      await resizeVideo(selectedVideo())
      if (!disposed) setControls((value) => ({ ...value, sharing: false }))
      render()
    }
    function mute() {
      const track = state.stream?.getAudioTracks()[0]
      if (track) {
        track.enabled = false
        setControls((value) => ({ ...value, muted: true }))
      }
    }
    session.current = {
      retry() {
        if (!state.stream || joining) return
        resetPeers()
        setView((value) => ({ ...value, error: null, connecting: true }))
        if (socket.connected) void join()
        else socket.connect()
      },
      async device(kind, deviceId) {
        const stream = await navigator.mediaDevices.getUserMedia({ [kind]: { deviceId: { exact: deviceId } } })
        const track = stream.getTracks()[0]
        if (disposed) return track.stop()
        const old = state.stream.getTracks().find((item) => item.kind === kind)
        track.enabled = old?.enabled ?? false
        try {
          if (kind === 'video') {
            if (!state.share) await resizeVideo(track)
          } else {
            await Promise.all([...peers.values()].map(({ pc }) =>
              pc.getSenders().find((s) => s.track?.kind === kind)?.replaceTrack(track)))
          }
          if (disposed) return track.stop()
          if (old) { state.stream.removeTrack(old); old.stop() }
          state.stream.addTrack(track)
          render()
        } catch (cause) { track.stop(); throw cause }
      },
      async blur() {
        const track = state.stream?.getVideoTracks()[0]
        if (track?.getCapabilities?.().backgroundBlur?.length !== 2) return
        const enabled = !track.getSettings().backgroundBlur
        await track.applyConstraints({ ...track.getConstraints(), backgroundBlur: { exact: enabled } })
        setControls((value) => ({ ...value, blur: Boolean(track.getSettings().backgroundBlur) }))
      },
      mute() {
        const track = state.stream?.getAudioTracks()[0]
        if (track) {
          track.enabled = !track.enabled
          setControls((value) => ({ ...value, muted: !track.enabled }))
        }
      },
      async camera() {
        if (!state.stream) return
        let track = state.stream.getVideoTracks()[0]
        try {
          if (track) track.enabled = !track.enabled
          else {
            const camera = await navigator.mediaDevices.getUserMedia({ video: preferredInput(account, 'videoinput') })
            if (disposed) return camera.getTracks().forEach((item) => item.stop())
            track = camera.getVideoTracks()[0]
            state.stream.addTrack(track)
            if (!state.share) await resizeVideo(track)
          }
          setControls((value) => ({ ...value, camera: track.enabled }))
          render()
        } catch (cause) { error(errorText(cause)) }
      },
      async screen() {
        if (!state.stream) return
        try {
          if (state.share) return await stopShare()
          if (!navigator.mediaDevices?.getDisplayMedia) throw new Error('Screen sharing is unavailable in this browser')
          const stream = await navigator.mediaDevices.getDisplayMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 15, max: 30 } }, audio: false })
          if (disposed) return stream.getTracks().forEach((track) => track.stop())
          state.share = stream
          state.preview = stream
          stream.getVideoTracks()[0].onended = () => stopShare().catch((cause) => error(errorText(cause)))
          await resizeVideo(selectedVideo())
          setControls((value) => ({ ...value, sharing: true }))
          render()
        } catch (cause) { error(errorText(cause)) }
      },
    }
    socket.on('meeting:status', update)
    socket.on('meeting:signal', accept)
    socket.on('meeting:admitted', join)
    socket.on('meeting:mute', mute)
    socket.on('meeting:peer-joined', peerJoined)
    socket.on('meeting:peer-left', remove)
    socket.on('meeting:ended', onEnd)
    socket.on('connect', join)
    socket.on('disconnect', disconnected)
    socket.on('connect_error', connectionError)
    function connectionError() { error('Could not connect to the meeting service') }

    async function initialize() {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Media requires HTTPS or localhost')
      const { data } = await api.get('/ice')
      if (disposed) return
      iceServers = data
      const stream = await navigator.mediaDevices.getUserMedia({ audio: preferredInput(account, 'audioinput'), video: meeting.video && preferredInput(account, 'videoinput') })
      if (disposed) return stream.getTracks().forEach((track) => track.stop())
      state.stream = stream
      setControls({ muted: false, camera: stream.getVideoTracks().some((track) => track.enabled), sharing: false })
      render()
      await join()
    }
    initialize().catch((cause) => error(errorText(cause)))

    return () => {
      disposed = true
      session.current = null
      if (socket.connected) socket.emit('meeting:leave')
      socket.off('meeting:status', update)
      socket.off('meeting:signal', accept)
      socket.off('meeting:admitted', join)
      socket.off('meeting:mute', mute)
      socket.off('meeting:peer-joined', peerJoined)
      socket.off('meeting:peer-left', remove)
      socket.off('meeting:ended', onEnd)
      socket.off('connect', join)
      socket.off('disconnect', disconnected)
      socket.off('connect_error', connectionError)
      resetPeers()
      for (const stream of [state.stream, state.share]) stream?.getTracks().forEach((track) => {
        track.onended = null
        track.stop()
      })
    }
  }, [account, active, meeting._id, meeting.video, onEnd, socket])

  return { ...view, ...controls,
    toggleHand: () => setControls((value) => ({ ...value, hand: !value.hand })),
    device: (...args) => session.current?.device(...args),
    blurAvailable: view.microphone?.getVideoTracks()[0]?.getCapabilities?.().backgroundBlur?.length === 2, retry: () => session.current?.retry(), toggleBlur: () => session.current?.blur(), toggleMute: () => session.current?.mute(), toggleCamera: () => session.current?.camera(), toggleScreen: () => session.current?.screen() }
}
