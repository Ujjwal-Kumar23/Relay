const worker = globalThis
worker.addEventListener('install', (event) => event.waitUntil(worker.skipWaiting()))
worker.addEventListener('activate', (event) => event.waitUntil(worker.clients.claim()))

const validRoute = (path) => typeof path === 'string' &&
  /^\/(?:chat\/[a-f\d]{24}|meetings(?:\/[a-f\d]{24})?|teams(?:\/[a-f\d]{24})?|activity)?$/i.test(path)

const views = new Map()
worker.addEventListener('message', (event) => {
  const { type, account, path, suppressWhileViewing } = event.data || {}
  const source = event.source?.id
  if (!source || typeof account !== 'string') return
  if (type === 'relay-view') {
    if (typeof path === 'string') views.set(source, { account, path })
    else views.delete(source)
    return
  }
  if (type !== 'relay-notification-context' || !validRoute(path)) return
  event.waitUntil((async () => {
    const windows = await worker.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const open = new Set(windows.map((client) => client.id))
    for (const id of views.keys()) if (!open.has(id)) views.delete(id)
    const viewed = Boolean(suppressWhileViewing && windows.some((client) => {
      const view = views.get(client.id)
      return client.focused && client.visibilityState === 'visible' && view?.account === account && view.path === path
    }))
    event.ports[0]?.postMessage({ source, viewed })
  })())
})
worker.addEventListener('notificationclick', (event) => {
  const data = event.notification.data
  event.notification.close()
  if (!validRoute(data?.path) || (data.expiresAt && Date.now() >= data.expiresAt)) return
  event.waitUntil((async () => {
    const windows = await worker.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const source = windows.find((client) => client.id === data.source && views.get(client.id)?.account === data.account) ??
      windows.find((client) => views.get(client.id)?.account === data.account)
    if (event.action === 'decline') {
      if (source) source.postMessage({ ...data, action: 'decline' })
      else for (const client of await worker.clients.matchAll({ type: 'window' })) client.postMessage({ ...data, action: 'decline' })
      return
    }
    if (source) {
      try {
        await source.focus()
        source.postMessage(data)
        return
      } catch {
        // The originating tab may have closed while the notification was pending.
      }
    }
    await worker.clients.openWindow(data.path)
  })())
})
