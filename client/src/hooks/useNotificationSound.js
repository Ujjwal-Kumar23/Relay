import { priorityLabels } from '../components/MessagePriority.jsx'
import { useEffect, useRef } from 'react'
import { api, getToken } from '../services/api.js'
import { closeDesktop, closeMatchingDesktop, currentPermission, logNotificationFailure, notificationDiagnostic, setNotificationView, showDesktop, useNotificationPreferences, validRoute } from '../services/notifications.js'
import { useEvent } from '../context/realtime.jsx'

const tones = { soft: [440, 587], chime: [523, 659, 784] }

const focused = () => document.visibilityState === 'visible' && document.hasFocus()

const recent = new Map()
function delivered(account) {
  let values
  try { values = JSON.parse(localStorage.getItem('relay:delivered:' + account) || '[]') }
  catch { values = [] }
  return new Set([...(Array.isArray(values) ? values : []), ...(recent.get(account) || [])])
}

function remember(account, tag) {
  const values = [...delivered(account), tag].slice(-200)
  recent.set(account, values)
  try { localStorage.setItem('relay:delivered:' + account, JSON.stringify(values)) }
  catch { return }
}

async function exclusive(key, task) {
  if (!navigator.locks) return task()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 12_000)
  try { return await navigator.locks.request(key, { signal: controller.signal }, task) }
  catch (error) {
    if (!controller.signal.aborted || error.name !== 'AbortError') throw error
    notificationDiagnostic('lock-timeout', {}, true)
    return task()
  } finally { clearTimeout(timer) }
}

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

  useEffect(() => {
    if (prefs.desktop) return setNotificationView(user.id, path)
  }, [prefs.desktop, path, user.id])

  useEffect(() => {
    let sequence = 0
    const clicked = async (event) => {
      const data = event.data || event.detail
      if (data?.type === 'relay-probe' && event.ports?.[0]) {
        const port = event.ports[0]
        const token = getToken()
        if (!token || data.account !== user.id) return port.postMessage(false)
        port.postMessage('pending')
        // Keep the local session eligible during a temporary network outage.
        const valid = await api.get('/auth/me', { timeout: 1400 })
          .then(response => response.data.id === user.id)
          .catch(error => error.response?.status !== 401 && error.response?.status !== 403)
        port.postMessage(valid && token === getToken())
        return
      }
      if (data?.account !== user.id || !getToken() || !validRoute(data.path) ||
          (data.expiresAt && Date.now() >= data.expiresAt)) return
      if (data.action === 'decline') {
        if (data.path.startsWith('/meetings/')) void api.post(data.path + '/dismiss-call').catch(() => {})
        return
      }
      const request = ++sequence
      if (data.path.startsWith('/chat/')) {
        const allowed = await api.get('/conversations/' + data.path.split('/')[2])
          .then(() => true).catch(() => false)
        if (request !== sequence || !getToken()) return
        if (!allowed) return navigate('/activity')
      }
      navigate(data.path, { state: { notificationMessage: data.message } })
    }
    navigator.serviceWorker?.addEventListener('message', clicked)
    window.addEventListener('relay-notification-click', clicked)
    return () => {
      sequence++
      navigator.serviceWorker?.removeEventListener('message', clicked)
      window.removeEventListener('relay-notification-click', clicked)
    }
  }, [navigate, user.id])

  function deliver({ tag, category, target, title, body, at, call = false, attention = false }) {
    const permission = currentPermission()
    notificationDiagnostic('socket-alert', { category, permission, visibility: document.visibilityState, focused: focused() })
    if (!enabled || !prefs[category]) {
      notificationDiagnostic('suppressed', { reason: !enabled ? 'master-or-status' : 'category' })
      return
    }
    const desktop = prefs.desktop && permission === 'granted'
    const sound = prefs.sound && audio.current?.state === 'running'
    if (!desktop && !sound) {
      notificationDiagnostic('suppressed', { reason: !prefs.desktop ? 'desktop-disabled' : 'permission-or-audio-unavailable' })
      return
    }
    const timestamp = Date.parse(at) || Date.now()
    const maxAge = call ? 35_000 : 300_000
    const lock = 'relay:notification:' + user.id + ':' + tag
    void exclusive(lock, async () => {
      if (Date.now() - timestamp > maxAge || (!desktop && target === path && focused())) {
        notificationDiagnostic('suppressed', { reason: 'expired-or-active-view' })
        return
      }
      const sent = delivered(user.id)
      const soundTag = 'sound:' + tag
      if (call && sent.has('dismissed:' + tag)) return
      const playOnce = () => {
        if (!sound || delivered(user.id).has(soundTag)) return
        play()
        remember(user.id, soundTag)
      }
      if (!desktop || sent.has(tag)) {
        playOnce()
        if (desktop) notificationDiagnostic('suppressed', { reason: 'already-submitted' })
        return
      }
      const result = await showDesktop(title, {
        body, tag, timestamp, ...(!prefs.sound && { silent: true }), ...(attention && { requireInteraction: true }),
        data: { path: target, account: user.id, ...(call && { expiresAt: timestamp + maxAge }) },
        ...(call && { actions: [{ action: 'accept', title: 'Open call' }, { action: 'decline', title: 'Decline' }] }),
      }, { suppressWhileViewing: true }).catch((error) => {
        playOnce()
        throw error
      })
      if (result !== 'submitted') return
      remember(user.id, tag)
      playOnce()
      if (call) deadlines.current.set(tag, setTimeout(() => {
        deadlines.current.delete(tag)
        void closeDesktop(tag).catch((error) => logNotificationFailure('call-close', error))
      }, Math.max(0, timestamp + maxAge - Date.now())))
    }).catch((error) => logNotificationFailure('delivery-failed', error))
  }

  useEvent('new-message', (event) => {
    const mention = event.mention
    const priority = !['normal', 'fyi'].includes(event.priority) && priorityLabels[event.priority]
    const type = priority || (mention ? 'Mention' : 'New message')
    deliver({
      tag: 'message-' + event.message, category: mention ? 'mention' : event.kind || 'direct',
      target: '/chat/' + event.id, title: 'Relay \u2014 ' + type, at: event.at,
      attention: ['urgent', 'alert'].includes(event.priority),
      body: [event.sender, event.title, event.mentionAll && 'Mentioned everyone',
        prefs.preview ? event.preview || 'Sent an attachment' : 'Sent you a message'].filter(Boolean).join('\n'),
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
    remember(user.id, 'dismissed:' + tag)
    if (prefs.desktop) void exclusive('relay:notification:' + user.id + ':' + tag, () => closeDesktop(tag))
      .catch((error) => logNotificationFailure('call-close', error))
  })
  useEvent('activity', (event) => {
    if (!event?.alert) return
    const category = ['meeting', 'reminder'].includes(event.kind) ? event.kind : 'activity'
    deliver({ tag: 'activity-' + event.id, category, target: event.target || '/activity',
      title: 'Relay \u2014 ' + (category === 'reminder' ? 'Calendar reminder' : category === 'meeting' ? 'Meeting update' : 'Activity'),
      body: prefs.preview ? event.text : 'Open Relay to view this update.', at: event.at })
  })
  useEvent('read', (event) => {
    if (prefs.desktop && event.user === user.id && event.message) {
      void exclusive('relay:notification:' + user.id + ':message-' + event.message, () => closeMatchingDesktop((notice) =>
        notice.tag === 'message-' + event.message || (notice.data?.account === user.id &&
          notice.data.path === '/chat/' + event.id && notice.timestamp <= Date.parse(event.at)))).catch(() => {})
    }
  })
  useEvent('conversation', (event) => {
    if (prefs.desktop && (event.removed || event.clearedAt)) void closeMatchingDesktop((notice) =>
      notice.data?.account === user.id && notice.data.path === '/chat/' + event.id &&
      (event.removed || notice.timestamp <= Date.parse(event.clearedAt))).catch(() => {})
  })
  useEvent('retention', (cutoff) => {
    if (prefs.desktop && cutoff) void closeMatchingDesktop((notice) => notice.tag.startsWith('message-') &&
      notice.data?.account === user.id && notice.timestamp <= Date.parse(cutoff)).catch(() => {})
  })
}
