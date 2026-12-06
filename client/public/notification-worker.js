const worker = globalThis
worker.addEventListener('install', (event) => event.waitUntil(worker.skipWaiting()))
worker.addEventListener('activate', (event) => event.waitUntil(worker.clients.claim()))

const validRoute = (path) => typeof path === 'string' &&
  /^\/(?:chat\/[a-f\d]{24}|meetings(?:\/[a-f\d]{24})?|teams(?:\/[a-f\d]{24})?|activity)?$/i.test(path)

worker.addEventListener('message', (event) => {
  const { type, title, options } = event.data || {}
  if (type !== 'show-notification' || !event.source?.id || !validRoute(options?.data?.path)) return
  event.waitUntil(worker.registration.showNotification(title, {
    ...options, data: { ...options.data, source: event.source.id },
  }).then(() => event.ports[0]?.postMessage(true), () => event.ports[0]?.postMessage(false)))
})
worker.addEventListener('notificationclick', (event) => {
  const data = event.notification.data
  event.notification.close()
  if (!validRoute(data?.path) || (data.expiresAt && Date.now() >= data.expiresAt)) return
  event.waitUntil((async () => {
    const source = await worker.clients.get(data.source)
    if (event.action === 'decline') {
      if (source) source.postMessage({ ...data, action: 'decline' })
      else for (const client of await worker.clients.matchAll({ type: 'window' })) client.postMessage({ ...data, action: 'decline' })
      return
    }
    if (source) {
      await source.focus()
      source.postMessage(data)
    } else await worker.clients.openWindow(data.path)
  })())
})
