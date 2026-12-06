import { useEffect, useState, useSyncExternalStore } from 'react'

export const categories = {
  direct: 'Direct messages', group: 'Group messages', channel: 'Team channel messages', mention: 'Mentions',
  audio: 'Incoming audio calls', video: 'Incoming video calls', meeting: 'Meeting notifications',
  reminder: 'Calendar reminders', activity: 'Important activity',
}
export const allNotifications = {
  ...Object.fromEntries(Object.keys(categories).map((key) => [key, true])),
  master: true, desktop: true, sound: true, preview: true,
}
const change = 'relay-notification-settings'
const read = (storage, key) => { try { return storage.getItem(key) } catch { return null } }
const write = (storage, key, value) => {
  try { storage.setItem(key, value) } catch { return }
  window.dispatchEvent(new Event(change))
}
const subscribe = (listener) => {
  window.addEventListener(change, listener)
  window.addEventListener('storage', listener)
  return () => {
    window.removeEventListener(change, listener)
    window.removeEventListener('storage', listener)
  }
}
export const setNotificationPreferences = (user, prefs) => write(localStorage, 'relay:notification-options:' + user, JSON.stringify(prefs))
export function useNotificationPreferences(user) {
  const permission = useNotificationPermission()
  const saved = useSyncExternalStore(subscribe, () => read(localStorage, 'relay:notification-options:' + user.id))
  const legacy = read(localStorage, 'relay:desktop:' + user.id)
  try {
    return { ...allNotifications, desktop: Boolean(legacy) || permission === 'granted', preview: legacy !== 'sender',
      sound: Boolean(user.sound && user.sound !== 'off') || (!legacy && permission === 'granted'), ...JSON.parse(saved || '{}') }
  } catch { return { ...allNotifications, desktop: false, sound: false } }
}
const permissionKey = 'relay:desktop-permission-requested'
export const currentPermission = () => window.Notification?.permission || 'unsupported'
export function useNotificationPermission() {
  const [permission, setPermission] = useState(currentPermission)
  useEffect(() => {
    let alive = true
    let status
    const refresh = () => setPermission(currentPermission())
    window.addEventListener('focus', refresh)
    window.addEventListener(change, refresh)
    navigator.permissions?.query({ name: 'notifications' }).then((result) => {
      if (!alive) return
      status = result
      status.addEventListener('change', refresh)
      refresh()
    }).catch(() => {})
    return () => {
      alive = false
      status?.removeEventListener('change', refresh)
      window.removeEventListener('focus', refresh)
      window.removeEventListener(change, refresh)
    }
  }, [])
  return permission
}
export async function requestDesktopPermission() {
  if (currentPermission() !== 'default' || read(localStorage, permissionKey)) return currentPermission()
  write(localStorage, permissionKey, '1')
  try { return await Notification.requestPermission() } catch { return currentPermission() }
  finally { window.dispatchEvent(new Event(change)) }
}
export function usePermissionBanner() {
  const never = useSyncExternalStore(subscribe, () => read(localStorage, 'relay:notification-banner-hidden'))
  const dismissed = useSyncExternalStore(subscribe, () => read(sessionStorage, 'relay:notification-banner-dismissed'))
  return {
    never, dismissed,
    hide: (permanent) => write(permanent ? localStorage : sessionStorage,
      permanent ? 'relay:notification-banner-hidden' : 'relay:notification-banner-dismissed', '1'),
    reset: () => write(localStorage, 'relay:notification-banner-hidden', ''),
  }
}
export const validRoute = (path) => typeof path === 'string' &&
  /^\/(?:chat\/[a-f\d]{24}|meetings(?:\/[a-f\d]{24})?|teams(?:\/[a-f\d]{24})?|activity)?$/i.test(path)
let workerPromise
function worker() {
  if (!('serviceWorker' in navigator)) return Promise.resolve(null)
  workerPromise ??= navigator.serviceWorker.register('/notification-worker.js')
    .then(() => navigator.serviceWorker.ready).catch(() => { workerPromise = null; return null })
  return workerPromise
}
export function prepareNotifications() { void worker() }
export async function closeDesktop(tag) {
  const registration = await worker()
  const notices = await registration?.getNotifications({ tag })
  notices?.forEach((notice) => notice.close())
}
export async function closeMatchingDesktop(matches) {
  const registration = await worker()
  const notices = await registration?.getNotifications()
  notices?.filter(matches).forEach((notice) => notice.close())
}
export async function showDesktop(title, options) {
  const registration = await worker()
  const wire = { ...options, icon: '/relay-180.png', badge: '/relay-32.png' }
  if (registration?.active) {
    const accepted = await new Promise((resolve) => {
      const channel = new MessageChannel()
      const finish = (result) => { clearTimeout(timer); channel.port1.close(); resolve(result) }
      const timer = setTimeout(() => finish(false), 3000)
      channel.port1.onmessage = ({ data }) => finish(data === true)
      registration.active.postMessage({ type: 'show-notification', title, options: wire }, [channel.port2])
    })
    if (accepted) return
  }
  const basic = { ...wire }
  delete basic.actions
  const notice = new Notification(title, basic)
  notice.onclick = () => {
    window.focus()
    window.dispatchEvent(new CustomEvent('relay-notification-click', { detail: wire.data }))
    notice.close()
  }
}
