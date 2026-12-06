import { useEffect, useRef } from 'react'
import { api } from '../services/api.js'
import { closeDesktop, closeMatchingDesktop, currentPermission, prepareNotifications, showDesktop, useNotificationPreferences, validRoute } from '../services/notifications.js'
import { useEvent } from '../context/realtime.jsx'

const tones = { soft: [440, 587], chime: [523, 659, 784] }

const focused = () => document.visibilityState === 'visible' && document.hasFocus()
const viewingKey = (account, path) => 'relay:viewing:' + account + ':' + path

export function useNotificationSound(user, path, navigate) {
  const prefs = useNotificationPreferences(user)
  const enabled = user.notifications && prefs.master && user.status !== 'Do Not Disturb'
  const preference = tones[user.sound] ? user.sound : 'chime'
  const audio = useRef(null)
  const deadlines = useRef(new Map())
  useEffect(() => {
    if (!window.AudioContext) return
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
      for (const timer of deadlines.current.values()) clearTimeout(timer)
      deadlines.current.clear()
    }
  }, [])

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

  useEffect(() => { if (prefs.desktop) prepareNotifications() }, [prefs.desktop])
  useEffect(() => {
    if (!navigator.locks || !/^\/(chat|meetings)\//.test(path)) return
    let release
    const update = () => {
      if (!focused()) { release?.(); release = null; return }
      if (release) return
      const pending = new Promise((resolve) => { release = resolve })
      void navigator.locks.request(viewingKey(user.id, path), { mode: 'shared' }, () => pending).catch(() => {})
    }
    update()
    window.addEventListener('focus', update)
    window.addEventListener('blur', update)
    document.addEventListener('visibilitychange', update)
    return () => {
      release?.()
      window.removeEventListener('focus', update)
      window.removeEventListener('blur', update)
      document.removeEventListener('visibilitychange', update)
    }
  }, [path, user.id])

  useEffect(() => {
    const clicked = (event) => {
      const data = event.data || event.detail
      if (data?.account !== user.id || !validRoute(data.path)) return
      if (data.action === 'decline') {
        if (data.path.startsWith('/meetings/')) void api.post(data.path + '/dismiss-call').catch(() => {})
      } else navigate(data.path)
    }
    navigator.serviceWorker?.addEventListener('message', clicked)
    window.addEventListener('relay-notification-click', clicked)
    return () => {
      navigator.serviceWorker?.removeEventListener('message', clicked)
      window.removeEventListener('relay-notification-click', clicked)
    }
  }, [navigate, user.id])

  function deliver({ tag, category, target, title, body, at, call = false }) {
    if (!enabled || !prefs[category] || !navigator.locks || (target === path && focused())) return
    const desktop = prefs.desktop && currentPermission() === 'granted'
    const sound = prefs.sound && audio.current?.state === 'running'
    if (!desktop && !sound) return
    const key = 'relay:delivered:' + user.id
    void navigator.locks.request(key, async () => {
      const delivered = JSON.parse(localStorage.getItem(key) || '[]')
      const canShow = desktop && !delivered.includes(tag)
      const soundTag = 'sound:' + tag
      const canPlay = sound && !delivered.includes(soundTag)
      if (!canShow && !canPlay) return
      if ((await navigator.locks.query()).held.some((lock) => lock.name === viewingKey(user.id, target))) return
      const timestamp = Date.parse(at) || Date.now()
      const age = Date.now() - timestamp
      if (age > (call ? 35_000 : 120_000)) return
      localStorage.setItem(key, JSON.stringify([...delivered.slice(-198), ...(canShow ? [tag] : []), ...(canPlay ? [soundTag] : [])]))
      if (canPlay) play()
      if (canShow) await showDesktop(title, {
        body, tag, timestamp, silent: true, data: { path: target, account: user.id, ...(call && { expiresAt: timestamp + 35_000 }) },
        ...(call && { actions: [{ action: 'accept', title: 'Open call' }, { action: 'decline', title: 'Decline' }] }),
      })
      if (call && canShow) deadlines.current.set(tag, setTimeout(() => {
        deadlines.current.delete(tag)
        void closeDesktop(tag).catch(() => {})
      }, 35_000 - Math.max(0, age)))
    }).catch(() => {})
  }

  useEvent('new-message', (event) => {
    const mention = event.mention
    deliver({
      tag: 'message-' + event.message, category: mention ? 'mention' : event.kind || 'direct',
      target: '/chat/' + event.id, title: mention ? 'Relay \u2014 Mention' : 'Relay \u2014 New message', at: event.at,
      body: [event.sender, event.title, prefs.preview ? event.preview || 'Sent an attachment' : 'Sent you a message'].filter(Boolean).join('\n'),
    })
  })
  useEvent('incoming-call', (event) => deliver({
    tag: 'call-' + event.id, category: event.video ? 'video' : 'audio', target: '/meetings/' + event.id,
    title: 'Relay \u2014 Incoming ' + (event.video ? 'video' : 'audio') + ' call', body: event.caller, call: true, at: event.at,
  }))
  useEvent('call-dismissed', ({ id }) => {
    const tag = 'call-' + id
    clearTimeout(deadlines.current.get(tag))
    deadlines.current.delete(tag)
    if (prefs.desktop && navigator.locks) void navigator.locks.request('relay:delivered:' + user.id, () => closeDesktop(tag)).catch(() => {})
  })
  useEvent('activity', (event) => {
    if (!event?.alert) return
    const category = ['meeting', 'reminder'].includes(event.kind) ? event.kind : 'activity'
    deliver({ tag: 'activity-' + event.id, category, target: event.target || '/activity',
      title: 'Relay \u2014 ' + (category === 'reminder' ? 'Calendar reminder' : category === 'meeting' ? 'Meeting update' : 'Activity'),
      body: prefs.preview ? event.text : 'Open Relay to view this update.', at: event.at })
  })
  useEvent('read', (event) => {
    if (prefs.desktop && event.user === user.id && event.message && navigator.locks) {
      void navigator.locks.request('relay:delivered:' + user.id, () => closeMatchingDesktop((notice) =>
        notice.tag === 'message-' + event.message || (notice.data?.account === user.id &&
          notice.data.path === '/chat/' + event.id && notice.timestamp <= Date.parse(event.at)))).catch(() => {})
    }
  })
  useEvent('retention', (cutoff) => {
    if (prefs.desktop && cutoff) void closeMatchingDesktop((notice) => notice.tag.startsWith('message-') &&
      notice.data?.account === user.id && notice.timestamp <= Date.parse(cutoff)).catch(() => {})
  })
}
