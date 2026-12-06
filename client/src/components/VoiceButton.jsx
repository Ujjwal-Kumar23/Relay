import { useEffect, useRef, useState } from 'react'
import { Mic, Square } from 'lucide-react'
import { useFeedback } from '../context/feedback.jsx'

export function VoiceButton({ onFile, disabled }) {
  const recording = useRef(null)
  const mounted = useRef(true)
  const [active, setActive] = useState(false)
  const [pending, setPending] = useState(false)
  const act = useFeedback()

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      const current = recording.current
      if (current) {
        current.cancelled = true
        current.stop()
      }
    }
  }, [])

  async function toggle() {
    if (recording.current) {
      recording.current.stop()
      return
    }
    setPending(true)
    await act(async () => {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error('Voice recording is unavailable')
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const close = () => stream.getTracks().forEach((track) => track.stop())
      if (!mounted.current) return close()
      try {
        const recorder = new MediaRecorder(stream)
        const chunks = []
        let timer
        const current = { stop: () => { if (recorder.state !== 'inactive') recorder.stop() } }
        recorder.ondataavailable = ({ data }) => { if (data.size) chunks.push(data) }
        recorder.onstop = () => {
          clearTimeout(timer)
          close()
          recording.current = null
          if (!mounted.current) return
          setActive(false)
          if (current.cancelled || !chunks.length) return
          const type = recorder.mimeType.split(';')[0]
          const extension = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a' }[type]
          if (extension) onFile(new File(chunks, 'Voice message.' + extension, { type }))
          else void act(() => { throw new Error('This browser recorded an unsupported audio format') })
        }
        recorder.onerror = () => {
          current.cancelled = true
          current.stop()
          close()
        }
        recorder.start()
        recording.current = current
        timer = setTimeout(current.stop, 60_000)
        setActive(true)
      } catch (error) {
        close()
        throw error
      }
    })
    if (mounted.current) setPending(false)
  }

  return <button type="button" onClick={toggle} aria-pressed={active} title={active ? 'Stop voice note' : 'Record voice note'} aria-label={active ? 'Stop voice note' : 'Record voice note'} disabled={pending || (disabled && !active)}>
    {active ? <Square size={16} /> : <Mic size={16} />}{active && <span role="status">Recording</span>}
  </button>
}
