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

// View registrations are ephemeral. Ask live pages on every click, including
// after the browser has stopped and restarted this worker.
function probe(client, account) {
  return new Promise((resolve) => {
    const { port1, port2 } = new worker.MessageChannel()
    let pending = false
    function finish(match) {
      worker.clearTimeout(timer)
      port1.close()
      resolve(match)
    }
    const timer = worker.setTimeout(() => finish(pending), 1800)
    port1.onmessage = ({ data }) => {
      if (data === 'pending') pending = true
      else finish(data === true)
    }
    try { client.postMessage({ type: 'relay-probe', account }, [port2]) }
    catch { finish(false) }
  })
}

const signIns = new Map()
async function route(data, decline) {
  // matchAll returns windows in most recently focused order.
  const windows = (await worker.clients.matchAll({ type: 'window', includeUncontrolled: true }))
    .filter(client => client.frameType !== 'nested' && new worker.URL(client.url).origin === worker.location.origin)
  const matches = windows.map(client => probe(client, data.account))
  for (const [index, candidate] of windows.entries()) {
    if (!await matches[index]) continue
    const client = await worker.clients.get(candidate.id)
    if (!client) continue
    try {
      if (!decline) {
        // Focus can be denied even though the tab can still navigate.
        try { await client.focus() }
        catch { if (!await worker.clients.get(client.id)) continue }
      }
      client.postMessage({ ...data, action: decline ? 'decline' : 'open' })
      return
    } catch { /* Tab closed during dispatch. */ }
  }
  if (decline || (data.expiresAt && Date.now() >= data.expiresAt)) return
  const path = data.path + (data.message ? '?message=' + data.message : '')
  // Repeated clicks while the sign-in screen loads should reuse that window.
  const previous = signIns.get(data.account)
  if (previous && previous.path === path) {
    const tab = await worker.clients.get(previous.id)
    if (tab && new worker.URL(tab.url).pathname === '/login') {
      await tab.focus().catch(() => {})
      return
    }
  }
  const opened = await worker.clients.openWindow(path)
  if (opened) signIns.set(data.account, { id: opened.id, path })
}

const clicks = new Map()
worker.addEventListener('notificationclick', (event) => {
  const { data, tag } = event.notification
  event.notification.close()
  if (!validRoute(data?.path) || !/^[a-f\d]{24}$/i.test(data.account) ||
      (data.expiresAt && Date.now() >= data.expiresAt)) return
  const message = /^message-([a-f\d]{24})$/i.exec(tag)?.[1]
  const key = [data.account, data.path, message, event.action].join(':')
  if (!clicks.has(key)) {
    clicks.set(key, route({ ...data, message }, event.action === 'decline')
      .finally(() => clicks.delete(key)))
  }
  event.waitUntil(clicks.get(key))
})
