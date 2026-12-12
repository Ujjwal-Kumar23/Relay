import { test } from 'node:test'
import { equal, ok } from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { io } from 'socket.io-client'
import { fixture } from '../test-support/fixture.js'

test('reading a message on mobile clears Activity and badges in another session', { timeout: 75_000 }, async (context) => {
  const frontend = fileURLToPath(new URL('../../client/dist/', import.meta.url))
  const { base, call } = await fixture(context, { frontend })
  async function register(name) {
    const response = await call('/auth/register', { method: 'POST',
      body: { name, email: name.toLowerCase() + '@activity.example', password: 'activity-sync-test-password' } })
    equal(response.status, 201)
    const account = await response.json()
    await call('/auth/me', { token: account.token, method: 'PATCH', body: { onboarded: true } })
    return account
  }
  const [sender, reader, other] = await Promise.all(['Morgan', 'Jordan', 'Alex'].map(register))
  async function chat(account) {
    const response = await call('/conversations', { token: account.token, method: 'POST', body: { members: [reader.user.id] } })
    equal(response.status, 201)
    return (await response.json())._id
  }
  const [conversation, unrelated] = await Promise.all([chat(sender), chat(other)])
  const browser = await chromium.launch(process.env.RELAY_TEST_BROWSER
    ? { executablePath: process.env.RELAY_TEST_BROWSER } : { channel: 'msedge' })
  context.after(() => browser.close())
  async function open(account, path, mobile = false) {
    const page = await browser.newPage({ viewport: { width: mobile ? 390 : 1440, height: 900 }, isMobile: mobile, hasTouch: mobile })
    await page.addInitScript((token) => sessionStorage.setItem('relay.session', token), account.token)
    await page.goto(base + path)
    await page.locator('#startup-splash').waitFor({ state: 'detached' })
    return page
  }
  const activity = await open(reader, '/activity')
  const sending = await open(sender, '/chat/' + conversation)
  const nav = activity.locator('#workspace-rail')
  const activityBadge = nav.getByRole('link', { name: 'Activity', exact: true }).locator('.rail-count')
  const chatBadge = nav.getByRole('link', { name: 'Chat', exact: true }).locator('.rail-count')
  async function send(account, id, body, priority = 'normal') {
    const response = await call('/conversations/' + id + '/messages', { token: account.token, method: 'POST', body: { body, priority } })
    equal(response.status, 201)
  }
  await send(sender, conversation, 'Read this on mobile', 'urgent')
  await send(other, unrelated, 'Keep this unread')
  await activity.getByText('Urgent · Morgan sent a message', { exact: true }).waitFor()
  await activityBadge.getByText('2', { exact: true }).waitFor()
  await chatBadge.getByText('2', { exact: true }).waitFor()

  const phone = await open(reader, '/chat/' + conversation, true)
  await phone.bringToFront()
  await phone.locator('.message-list').getByText('Read this on mobile', { exact: true }).waitFor()
  await activity.getByText('Urgent · Morgan sent a message', { exact: true }).waitFor({ state: 'hidden' })
  await activityBadge.getByText('1', { exact: true }).waitFor()
  await chatBadge.getByText('1', { exact: true }).waitFor()
  await sending.locator('.sent-message').getByText('Seen', { exact: true }).waitFor()
  await activity.reload()
  await activity.getByText('Alex sent a message', { exact: true }).waitFor()
  equal(await activity.getByText('Urgent · Morgan sent a message', { exact: true }).count(), 0)
  await activity.getByRole('button', { name: 'Mark read', exact: true }).click()
  await activityBadge.waitFor({ state: 'hidden' })
  await send(other, unrelated, 'Still here')
  await activityBadge.getByText('1', { exact: true }).waitFor()
  await activity.getByRole('button', { name: 'Mark all read', exact: true }).click()
  await activityBadge.waitFor({ state: 'hidden' })
})

test('presence and service-worker notifications in two signed-in tabs', { timeout: 85_000 }, async (context) => {
  const frontend = fileURLToPath(new URL('../../client/dist/', import.meta.url))
  const { base, call, io: realtime } = await fixture(context, { frontend })
  const register = async (name) => (await call('/auth/register', { method: 'POST',
    body: { name, email: name.toLowerCase() + '@notify.example', password: 'notification-test-password' } })).json()
  const [sender, reader] = await Promise.all([register('Morgan'), register('Jordan')])
  const post = async (path, token, body) => {
    const response = await call(path, { token, body, method: 'POST' })
    ok(response.ok, path + ' HTTP ' + response.status)
    return response.status === 204 ? null : response.json()
  }
  const conversation = await post('/conversations', sender.token, { members: [reader.user.id] })
  const path = '/chat/' + conversation._id
  const headed = process.env.RELAY_TEST_NOTIFICATION_MINIMIZED === '1'
  const browser = await chromium.launch({
    headless: !headed,
    ...(headed && { ignoreDefaultArgs: ['--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'] }),
    ...(process.env.RELAY_TEST_BROWSER ? { executablePath: process.env.RELAY_TEST_BROWSER } : { channel: 'msedge' }),
  })
  context.after(() => browser.close())
  const tabGroup = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  let requests = 0
  const submitted = []
  const apiOnly = headed || process.env.RELAY_TEST_NOTIFICATION_API_ONLY === '1'
  let injectedFailure = false
  await tabGroup.exposeBinding('failFirstRelayAttempt', () => {
    if (injectedFailure) return false
    injectedFailure = true
    return true
  })
  await tabGroup.exposeBinding('recordRelaySubmission', (_source, entry) => submitted.push(entry))
  await tabGroup.exposeBinding('grantRelayNotification', async () => {
    requests++
    await tabGroup.grantPermissions(['notifications'], { origin: base })
    return 'granted'
  })
  await tabGroup.addInitScript((token) => {
    sessionStorage.setItem('relay.session', token)
    Notification.requestPermission = () => window.grantRelayNotification()
    let rejectFallback = false
    const BrowserNotification = Notification
    window.Notification = new Proxy(BrowserNotification, {
      construct(target, args) {
        if (rejectFallback) {
          rejectFallback = false
          throw new DOMException('Injected browser delivery failure', 'OperationError')
        }
        return Reflect.construct(target, args)
      },
    })
    const show = ServiceWorkerRegistration.prototype.showNotification
    ServiceWorkerRegistration.prototype.showNotification = async function (title, options) {
      if (options.body.includes('Retry desktop preview') && await window.failFirstRelayAttempt()) {
        rejectFallback = true
        throw new DOMException('Injected service worker failure', 'OperationError')
      }
      await show.call(this, title, options)
      await window.recordRelaySubmission({ title, options, permission: Notification.permission,
        scope: this.scope, state: this.active?.state, visibility: document.visibilityState })
    }
  }, reader.token)
  const page = await tabGroup.newPage()
  await page.goto(base + path)
  const status = page.locator('.chat-presence')
  await page.locator('.thread-header').getByRole('heading').waitFor()
  equal(await status.count(), 0)
  const capture = async (name) => {
    if (process.env.RELAY_NOTIFICATION_SCREENSHOTS !== '1') return
    const directory = fileURLToPath(new URL('../../docs/screenshots/', import.meta.url))
    await page.screenshot({ path: directory + 'notification-' + name + '.png', animations: 'disabled' })
  }
  await capture('offline')
  const senderSocket = io(base, { auth: { token: sender.token } })
  const otherDevice = io(base, { auth: { token: sender.token } })
  context.after(() => { senderSocket.close(); otherDevice.close() })
  await Promise.all([once(senderSocket, 'connect'), once(otherDevice, 'connect')])
  await status.getByText('Online', { exact: true }).waitFor()
  await capture('online')
  senderSocket.emit('typing', conversation._id)
  await page.locator('.typing-bubble').waitFor()
  equal(await status.innerText(), 'Online')
  await capture('typing')
  await page.locator('.typing-bubble').waitFor({ state: 'detached' })
  senderSocket.close()
  await status.getByText('Online', { exact: true }).waitFor()
  otherDevice.emit('typing', conversation._id)
  await page.locator('.typing-bubble').waitFor()
  equal(await status.innerText(), 'Online')
  await post('/conversations/' + conversation._id + '/messages', sender.token, { body: 'Typing ends at send' })
  await page.locator('.typing-bubble').waitFor({ state: 'detached' })

  const banner = page.getByRole('complementary', { name: 'Desktop notification permission' })
  ok((await banner.boundingBox()).height <= 44)
  await capture('banner')
  await banner.getByRole('button', { name: 'Enable notifications', exact: true }).click()
  await banner.waitFor({ state: 'hidden' })
  equal(requests, 1)
  const saved = await page.evaluate((id) => JSON.parse(localStorage.getItem('relay:notification-options:' + id)), reader.user.id)
  ok(Object.values(saved).every(Boolean))
  await page.goto(base + '/settings#notifications')
  await page.getByRole('button', { name: 'Send test notification' }).click()
  await page.getByText(/^Test notification sent to the browser/).waitFor()
  await capture('settings')

  const second = await tabGroup.newPage()
  await second.goto(base)
  await second.getByRole('heading', { name: 'Chat', exact: true }).waitFor()
  for (let attempt = 0; attempt < 30; attempt++) {
    const readers = [...realtime.sockets.sockets.values()].filter((socket) => socket.data.user === reader.user.id)
    if (readers.length === 2) break
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  // A stale lock from the old implementation must not suppress this message.
  await second.evaluate(({ account, path }) => new Promise((acquired) => {
    void navigator.locks.request('relay:viewing:' + account + ':' + path, { mode: 'shared' }, () => {
      acquired()
      return new Promise(() => {})
    })
  }), { account: reader.user.id, path })
  const minimized = []
  let senderPage
  if (headed) {
    const sendingContext = await browser.newContext()
    await sendingContext.addInitScript((token) => sessionStorage.setItem('relay.session', token), sender.token)
    senderPage = await sendingContext.newPage()
    await senderPage.goto(base + path)
    await senderPage.getByRole('heading', { name: 'Jordan', exact: true }).waitFor()
    await page.goto(base + path)
    await page.locator('.chat-presence').waitFor()
    const windows = new Set()
    for (const tab of [page, second]) {
      const cdp = await tabGroup.newCDPSession(tab)
      await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false })
      const { windowId } = await cdp.send('Browser.getWindowForTarget')
      if (windows.has(windowId)) continue
      windows.add(windowId)
      await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'minimized' } })
      equal((await cdp.send('Browser.getWindowBounds', { windowId })).bounds.windowState, 'minimized')
      minimized.push({ cdp, windowId })
    }
    await senderPage.bringToFront()
    for (const tab of [page, second]) {
      await tab.waitForFunction(() => !document.hasFocus() || document.visibilityState === 'hidden', null, { polling: 100, timeout: 5000 })
        .catch(async () => {
          const state = await tab.evaluate(() => ({ focus: document.hasFocus(), visibility: document.visibilityState }))
          console.log('Minimized Windows browser focus state:', state)
        })
    }
  }
  const observe = headed && process.env.RELAY_OBSERVE_WINDOWS_TOAST === '1' && observeWindowsToast()
  if (senderPage) {
    await senderPage.getByRole('textbox', { name: 'Message', exact: true }).fill('Persistent desktop preview')
    await senderPage.getByRole('button', { name: 'Send message', exact: true }).click()
  } else await post('/conversations/' + conversation._id + '/messages', sender.token, { body: 'Persistent desktop preview' })
  const waitForNotice = async (matcher) => {
    for (let attempt = 0; attempt < 50; attempt++) {
      const result = await matcher()
      if (result) return result
      await new Promise((resolve) => setTimeout(resolve, 150))
    }
    const details = await page.evaluate(async (id) => {
      const registration = await navigator.serviceWorker.ready
      return { permission: Notification.permission, delivered: localStorage.getItem('relay:delivered:' + id),
        notices: (await registration.getNotifications()).map((notice) => notice.title), title: document.title }
    }, reader.user.id)
    throw new Error('Expected service-worker notification state: ' + JSON.stringify(details))
  }
  const notification = apiOnly
    ? await waitForNotice(() => {
      const messages = submitted.filter(({ options }) => options.body.includes('Persistent desktop preview'))
      return messages.length ? { path: messages[0].options.data.path, count: messages.length } : null
    })
    : await waitForNotice(() => page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready
    const notices = await registration.getNotifications()
    const message = notices.filter((notice) => notice.body.includes('Persistent desktop preview'))
    if (message.length === 1) return { count: message.length, path: message[0].data.path, title: message[0].title }
    return null
  }))
  equal(notification.path, path)
  equal(notification.count, 1)
  const delivery = await waitForNotice(() => submitted.find(({ options }) => options.body.includes('Persistent desktop preview')))
  equal(delivery.permission, 'granted')
  equal(delivery.scope, base + '/')
  equal(delivery.state, 'activated')
  if (headed) {
    for (const { cdp, windowId } of minimized) equal((await cdp.send('Browser.getWindowBounds', { windowId })).bounds.windowState, 'minimized')
    if (observe) console.log((await observe).stdout.trim())
  }
  for (const { cdp, windowId } of minimized) {
    await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } })
  }
  if (headed) {
    await page.goto(base + '/settings#notifications')
    await page.getByRole('heading', { name: 'Notifications', exact: true }).waitFor()
  }
  await page.evaluate(({ path, account }) => window.dispatchEvent(new CustomEvent('relay-notification-click', { detail: { path, account } })),
    { path, account: reader.user.id })
  await page.waitForURL('**' + path)
  await page.goto(base + '/settings#notifications')
  await page.getByRole('heading', { name: 'Notifications', exact: true }).waitFor()
  await post('/conversations/' + conversation._id + '/messages', sender.token, { body: 'Retry desktop preview' })
  await waitForNotice(() => submitted.find(({ options }) => options.body.includes('Retry desktop preview')))
  ok(injectedFailure)
  equal(submitted.filter(({ options }) => options.body.includes('Retry desktop preview')).length, 1)
  const group = await post('/conversations', sender.token, { title: 'Announcement group', members: [reader.user.id] })
  for (const priority of ['FYI', 'Urgent', 'Important', 'Alert', 'Warning', 'Announcement']) {
    const room = priority === 'Announcement' ? group : conversation
    const message = await post('/conversations/' + room._id + '/messages', sender.token, {
      body: priority + ' desktop preview', priority: priority.toLowerCase(),
    })
    const tag = 'message-' + message._id
    const delivery = await waitForNotice(() => submitted.find(({ options }) => options.tag === tag))
    ok(delivery.title.endsWith(priority === 'FYI' ? 'New message' : priority))
    equal(Boolean(delivery.options.requireInteraction), ['Urgent', 'Alert'].includes(priority))
    equal(submitted.filter(({ options }) => options.tag === tag).length, 1)
  }
  const audio = await post('/meetings', sender.token, { title: 'Audio call', conversation: conversation._id, video: false })
  const video = await post('/meetings', sender.token, { title: 'Video call', conversation: conversation._id, video: true })
  for (const [meeting, type] of [[audio, 'audio'], [video, 'video']]) {
    const tag = 'call-' + meeting._id
    if (apiOnly) await waitForNotice(() => submitted.some(({ options, title }) => options.tag === tag && title.includes('Incoming ' + type + ' call')))
    else await waitForNotice(() => page.evaluate(async ({ tag, type }) => {
      const registration = await navigator.serviceWorker.ready
      return (await registration.getNotifications({ tag })).some((notice) => notice.title.includes('Incoming ' + type + ' call'))
    }, { tag, type }))
    await post('/meetings/' + meeting._id + '/dismiss-call', reader.token, {})
    if (!apiOnly) await waitForNotice(() => page.evaluate(async (tag) => {
      const registration = await navigator.serviceWorker.ready
      return (await registration.getNotifications({ tag })).length === 0
    }, tag))
  }
  await post('/conversations/' + conversation._id + '/messages', sender.token, { body: '@{' + reader.user.id + '} Mention desktop preview' })
  await waitForNotice(() => submitted.find(({ options, title }) => title.includes('Mention') && options.body.includes('Mention desktop preview')))
  const startsAt = new Date(Date.now() + 3_600_000).toISOString()
  const endsAt = new Date(Date.now() + 7_200_000).toISOString()
  await post('/meetings', sender.token, { title: 'Scheduled notification check', participants: [reader.user.id], startsAt, endsAt })
  await waitForNotice(() => submitted.find(({ options, title }) => title.includes('Meeting') && options.body.includes('Scheduled notification check')))
  await page.reload()
  await page.getByRole('checkbox', { name: 'Direct messages' }).waitFor()
  ok(await page.getByRole('checkbox', { name: 'Direct messages' }).isChecked())
  equal(requests, 1)

  const denied = await browser.newContext()
  await denied.addInitScript((token) => {
    sessionStorage.setItem('relay.session', token)
    let value = 'default'
    Object.defineProperty(Notification, 'permission', { get: () => value })
    Notification.requestPermission = async () => {
      value = 'denied'
      localStorage.setItem('permission-test-count', String(Number(localStorage.getItem('permission-test-count') || 0) + 1))
      return value
    }
  }, reader.token)
  const blocked = await denied.newPage()
  await blocked.goto(base)
  await blocked.getByRole('button', { name: 'Enable notifications', exact: true }).click()
  await blocked.getByText('Browser permission:').waitFor()
  await blocked.getByRole('button', { name: 'Enable all notifications' }).click()
  equal(await blocked.evaluate(() => localStorage.getItem('permission-test-count')), '1')
})

function observeWindowsToast() {
  const script = [
    'Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes',
    '$root = [System.Windows.Automation.AutomationElement]::RootElement',
    '$name = [System.Windows.Automation.AutomationElement]::NameProperty',
    '$session = (Get-Process -Id $PID).SessionId',
    '$shell = Get-Process explorer, ShellExperienceHost -ErrorAction SilentlyContinue | Where-Object SessionId -eq $session',
    '$processId = [System.Windows.Automation.AutomationElement]::ProcessIdProperty',
    'for ($attempt = 0; $attempt -lt 20; $attempt++) {',
    '  foreach ($process in $shell) {',
    '    $pidFilter = [System.Windows.Automation.PropertyCondition]::new($processId, $process.Id)',
    '    $shellNodes = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $pidFilter)',
    '    foreach ($node in $shellNodes) {',
    '      if ($node.GetCurrentPropertyValue($name) -like "*Persistent desktop preview*") { "Windows UI Automation observed the test notification text in the shell."; exit 0 }',
    '    }',
    '  }',
    '  Start-Sleep -Milliseconds 250',
    '}',
    '"The test notification text was not observed in the accessible Windows UI."',
  ].join('\n')
  return promisify(execFile)('powershell.exe', ['-NoProfile', '-Command', script], { timeout: 12_000, windowsHide: true })
    .catch(() => ({ stdout: 'Windows UI Automation could not inspect the desktop in this session.' }))
}
