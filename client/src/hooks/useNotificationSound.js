import { useEffect, useRef } from 'react'
import { useEvent } from '../context/realtime.jsx'

const tones = { soft: [440, 587], chime: [523, 659, 784] }

export const desktopKey = (user) => 'relay:desktop:' + user

export function useNotificationSound(user, path, navigate) {
  const enabled = user.notifications && user.status !== 'Do Not Disturb'
  const preference = enabled ? user.sound : 'off'
  const audio = useRef(null)
  useEffect(() => {
    if (!tones[preference] || !window.AudioContext) return
    function enable() {
      audio.current ??= new AudioContext()
      if (audio.current.state === 'suspended') void audio.current.resume().catch(() => {})
    }
    window.addEventListener('pointerdown', enable)
    window.addEventListener('keydown', enable)
    return () => {
      window.removeEventListener('pointerdown', enable)
      window.removeEventListener('keydown', enable)
      void audio.current?.close().catch(() => {})
      audio.current = null
    }
  }, [preference])

  function play() {
    const context = audio.current
    if (context?.state !== 'running' || !tones[preference]) return
    const start = context.currentTime
    tones[preference].forEach((frequency, index) => {
      const time = start + index * 0.105
      const oscillator = context.createOscillator()
      const volume = context.createGain()
      oscillator.type = 'sine'
      oscillator.frequency.value = frequency
      volume.gain.setValueAtTime(0.06, time)
      volume.gain.exponentialRampToValueAtTime(0.001, time + 0.17)
      oscillator.connect(volume).connect(context.destination)
      oscillator.start(time)
      oscillator.stop(time + 0.18)
    })
  }
  useEvent('new-message', (event) => {
    if (!enabled || !navigator.locks) return
    const target = '/chat/' + event.id
    if (path === target && document.visibilityState === 'visible' && document.hasFocus()) return
    const desktop = !document.hasFocus() && window.Notification?.permission === 'granted' &&
      localStorage.getItem(desktopKey(user.id))
    if (!desktop && audio.current?.state !== 'running') return
    const key = 'relay:delivered:' + user.id
    void navigator.locks.request(key, () => {
      const delivered = JSON.parse(localStorage.getItem(key) || '[]')
      if (delivered.includes(event.message)) return
      localStorage.setItem(key, JSON.stringify([...delivered.slice(-199), event.message]))
      play()
      if (!desktop) return
      const notification = new Notification(event.sender, {
        body: desktop === 'preview' ? event.preview || 'Sent an attachment' : 'Sent you a message',
        icon: '/relay.svg', tag: event.message,
      })
      notification.onclick = () => {
        window.focus()
        navigate(target)
        notification.close()
      }
    }).catch(() => {})
  })
  useEvent('incoming-call', play)
  useEvent('activity', (event) => { if (event?.sound) play() })
}
