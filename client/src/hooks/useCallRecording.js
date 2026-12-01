import { useEffect, useRef, useState } from 'react'

export function useCallRecording(approved, stage, microphone, onError) {
  const [file, setFile] = useState(null)
  const errorReporter = useRef(onError)
  const mounted = useRef(false)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  useEffect(() => { errorReporter.current = onError }, [onError])

  useEffect(() => {
    if (!file) return
    return () => URL.revokeObjectURL(file.url)
  }, [file])

  useEffect(() => {
    if (!approved || !stage.current) return
    let audio, surface, timer, limit
    const release = () => {
      clearInterval(timer)
      clearTimeout(limit)
      surface?.getTracks().forEach((track) => track.stop())
      if (audio?.state !== 'closed') void audio?.close().catch(() => {})
    }
    try {
      const videos = [...stage.current.querySelectorAll('video')]
      const canvas = document.createElement('canvas')
      canvas.width = 960
      canvas.height = 540
      const context = canvas.getContext('2d')
      if (!context || !window.MediaRecorder) throw new Error('Call recording is unavailable in this browser')
      const columns = videos.length > 1 ? Math.ceil(Math.sqrt(videos.length)) : 1
      const rows = Math.max(1, Math.ceil(videos.length / columns))
      const width = canvas.width / columns
      const height = canvas.height / rows
      const draw = () => {
        context.fillStyle = '#152c25'
        context.fillRect(0, 0, canvas.width, canvas.height)
        videos.forEach((video, index) => {
          if (video.readyState >= 2 && video.videoWidth) {
            context.drawImage(video, index % columns * width, Math.floor(index / columns) * height, width, height)
          }
        })
      }
      draw()
      timer = setInterval(draw, 66)
      surface = canvas.captureStream(15)
      audio = new AudioContext()
      const destination = audio.createMediaStreamDestination()
      for (const [index, video] of videos.entries()) {
        const tracks = (index === 0 ? microphone : video.srcObject)?.getAudioTracks() || []
        if (tracks.length) audio.createMediaStreamSource(new MediaStream(tracks)).connect(destination)
      }
      void audio.resume().catch(() => {})
      const stream = new MediaStream([...surface.getVideoTracks(), ...destination.stream.getAudioTracks()])
      const recorder = new MediaRecorder(stream, { videoBitsPerSecond: 950_000 })
      const chunks = []
      recorder.ondataavailable = ({ data }) => { if (data.size) chunks.push(data) }
      recorder.onstop = () => {
        release()
        if (!mounted.current) return
        if (!chunks.length) {
          errorReporter.current(new Error('Recording ended before the browser captured any media'))
          return
        }
        const blob = new Blob(chunks, { type: recorder.mimeType })
        setFile({ url: URL.createObjectURL(blob), extension: recorder.mimeType.includes('mp4') ? 'mp4' : 'webm' })
      }
      recorder.onerror = () => {
        release()
        errorReporter.current(new Error('The browser stopped recording'))
      }
      recorder.start(1000)
      limit = setTimeout(() => errorReporter.current(new Error('The five-minute recording limit was reached')), 300_000)
      return () => { if (recorder.state !== 'inactive') recorder.stop(); else release() }
    } catch (error) {
      release()
      errorReporter.current(error)
    }
  }, [approved, stage, microphone])

  return file
}
