import { test } from 'node:test'
import { deepEqual, equal, ok } from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { createResetMailer } from '../src/services/mail.js'
import { fixture } from '../test-support/fixture.js'
import { User } from '../src/models/index.js'

const password = 'relay-browser-test-password'

function samplePdf() {
  const content = '0 0 100 100 re S'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R >>',
    '<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream',
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = objects.map((object, index) => {
    const offset = pdf.length
    pdf += (index + 1) + ' 0 obj\n' + object + '\nendobj\n'
    return String(offset).padStart(10, '0') + ' 00000 n \n'
  })
  return Buffer.from(pdf + 'xref\n0 5\n0000000000 65535 f \n' + offsets.join('') +
    'trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n' + pdf.length + '\n%%EOF\n')
}
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j1cQAAAAASUVORK5CYII=', 'base64')

async function register(page, base, name, landing = 'Chat') {
  await page.goto(base + '/register')
  await page.getByLabel('Name', { exact: true }).fill(name)
  await page.getByLabel('Email', { exact: true }).fill(name.toLowerCase() + '@example.test')
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Create account' }).click()
  await page.getByRole('heading', { name: landing, exact: true }).waitFor()
}

async function waitForVideo(page, label, width) {
  const video = page.locator('figure').filter({ has: page.getByText(label, { exact: true }) }).locator('video')
  await video.waitFor()
  await page.waitForFunction(({ label, width }) => {
    const item = [...document.querySelectorAll('figure')].find((figure) => figure.querySelector('figcaption')?.textContent === label)
    const media = item?.querySelector('video')
    return (width ? media?.videoWidth === width : media?.videoWidth > 0) && media?.readyState >= 2
  }, { label, width }, { timeout: 15_000 })
}

test('Relay workspace in desktop and mobile browsers with realtime and WebRTC', { timeout: 210_000 }, async (context) => {
  const frontend = fileURLToPath(new URL('../../client/dist/', import.meta.url))
  const rateLimited = []
  const requests = new Map()
  context.after(() => {
    if (rateLimited.length) {
      context.diagnostic(JSON.stringify([...requests].sort((first, second) => second[1] - first[1]).slice(0, 12)))
      context.diagnostic('Workspace rate limits: ' + rateLimited.join(', '))
    }
  })
  const inbox = process.env.RELAY_TEST_MAILPIT
  let origin
  let resetLink
  const { base, call, io } = await fixture(context, { frontend, sendReset: inbox && (async (to, token) => {
    const mailer = createResetMailer({ smtpUrl: 'smtp://127.0.0.1:1025', from: 'Relay <relay@example.test>', clientOrigin: origin })
    const info = await mailer(to, token)
    const result = await fetch(inbox + '/api/v1/messages')
    const list = await result.json()
    const entry = list.messages.find((message) => message.MessageID === info.messageId.replace(/^<|>$/g, ''))
    ok(entry, 'Password reset message reached Mailpit')
    const message = await fetch(inbox + '/api/v1/message/' + entry.ID).then((response) => response.json())
    resetLink = message.Text.match(/https?:\/\/\S+/)?.[0]
  }) })
  origin = base
  const mode = process.env.RELAY_TEST_NATIVE_SCREEN
  const nativeScreen = ['1', 'window', 'screen'].includes(mode)
  const pickerFlag = {
    1: '--auto-select-tab-capture-source-by-title=Relay Native Capture',
    window: '--auto-select-window-capture-source-by-title=Relay Native Capture',
    screen: '--auto-select-screen-capture-source',
  }[mode]
  const executablePath = process.env.RELAY_TEST_BROWSER
  const browser = await chromium.launch({
    headless: process.env.RELAY_TEST_HEADED !== '1',
    ...(executablePath ? { executablePath } : { channel: 'msedge' }),
    args: ['--use-fake-device-for-media-stream', ...(!mode || mode === '1' ? ['--use-fake-ui-for-media-stream'] : []), '--autoplay-policy=no-user-gesture-required', ...(pickerFlag ? [pickerFlag] : [])],
  })
  context.after(() => browser.close())
  const desktop = await browser.newContext({ permissions: ['microphone', 'camera'], viewport: { width: 1200, height: 800 } })
  const mobile = await browser.newContext({ permissions: ['microphone', 'camera'], viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  if (mode === 'window' || mode === 'screen') await desktop.addInitScript(() => {
    const pick = navigator.mediaDevices.getDisplayMedia.bind(navigator.mediaDevices)
    navigator.mediaDevices.getDisplayMedia = async (options) => {
      const stream = await pick(options)
      const track = stream.getVideoTracks()[0]
      window.relayCaptureSurface = track.getSettings().displaySurface
      window.relayCaptureTrack = track.id
      return stream
    }
  })
  if (!nativeScreen) await desktop.addInitScript(() => {
    if (!navigator.mediaDevices) return
    navigator.mediaDevices.getDisplayMedia = async () => {
      const canvas = document.createElement('canvas')
      canvas.width = 800
      canvas.height = 450
      const context = canvas.getContext('2d')
      const stream = canvas.captureStream(8)
      const timer = setInterval(() => {
        if (stream.getVideoTracks()[0].readyState === 'ended') return clearInterval(timer)
        context.fillStyle = '#369677'
        context.fillRect(0, 0, canvas.width, canvas.height)
      }, 100)
      return stream
    }
  })
  for (const browserContext of [desktop, mobile]) await browserContext.addInitScript(() => {
    const Original = window.RTCPeerConnection
    window.relayTestPeers = []
    window.RTCPeerConnection = class extends Original {
      constructor(...args) { super(...args); window.relayTestPeers.push(this) }
    }
  })
  await desktop.addInitScript(() => {
    const Original = window.MediaRecorder
    window.relayRecordedVideo = 0
    window.MediaRecorder = class extends Original {
      constructor(...args) {
        super(...args)
        if (args[0].getVideoTracks().length) this.addEventListener('dataavailable', ({ data }) => {
          window.relayRecordedVideo += data.size
        })
      }
    }
  })
  await desktop.addInitScript(() => {
    const track = MediaStreamTrack.prototype
    const getCapabilities = track.getCapabilities
    const getSettings = track.getSettings
    const applyConstraints = track.applyConstraints
    const blur = new WeakMap()
    track.getCapabilities = function () {
      const capabilities = getCapabilities.call(this)
      return this.kind === 'video' ? { ...capabilities, backgroundBlur: [false, true] } : capabilities
    }
    track.getSettings = function () {
      const settings = getSettings.call(this)
      return this.kind === 'video' ? { ...settings, backgroundBlur: blur.get(this) || false } : settings
    }
    track.applyConstraints = function ({ backgroundBlur, ...constraints } = {}) {
      if (typeof backgroundBlur?.exact === 'boolean') blur.set(this, backgroundBlur.exact)
      return applyConstraints.call(this, constraints)
    }
  })
  const alex = await desktop.newPage()
  const jordan = await mobile.newPage()
  const errors = []
  for (const page of [alex, jordan]) {
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('response', (response) => {
      const path = new URL(response.url()).pathname
      if (!path.startsWith('/api/')) return
      const request = response.request().method() + ' ' + path.replace(/\/[a-f\d]{24}(?=\/|$)/gi, '/:id')
      requests.set(request, (requests.get(request) ?? 0) + 1)
      if (response.status() === 429) rateLimited.push(request + ' (' + (response.headers()['ratelimit'] || 'no rate-limit header') + ')')
    })
  }
  await alex.goto(base + '/teams')
  await alex.waitForURL('**/login')
  await register(alex, base, 'Alex', 'Teams')
  await register(jordan, base, 'Jordan')
  await User.updateOne({ email: 'alex@example.test' }, { role: 'admin' })
  await alex.route('**/api/auth/me', (route) => route.abort())
  await alex.goto(base)
  await alex.getByRole('heading', { name: 'Couldn’t restore your session' }).waitFor()
  await alex.unroute('**/api/auth/me')
  await alex.getByRole('button', { name: 'Retry connection' }).click()
  await alex.getByRole('link', { name: 'Admin', exact: true }).waitFor()
  await alex.getByText('Getting started with Relay', { exact: true }).click()
  await alex.getByRole('button', { name: 'Dismiss guide' }).click()
  await alex.getByText('Getting started with Relay', { exact: true }).waitFor({ state: 'hidden' })
  await alex.keyboard.press('Control+Shift+K')
  equal(await alex.getByRole('searchbox', { name: 'Search workspace' }).evaluate((element) => document.activeElement === element), true)
  await alex.keyboard.press('Tab')
  await alex.getByRole('link', { name: 'Skip to content' }).focus()
  await alex.keyboard.press('Enter')
  equal(await alex.locator('#content').evaluate((element) => element === element.ownerDocument.activeElement), true)
  equal(await jordan.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
  const rail = alex.locator('#workspace-rail')
  const divider = alex.locator('.inbox-list')
  equal(await rail.evaluate((element) => getComputedStyle(element).borderRightWidth), '0px')
  const lightDivider = await divider.evaluate((element) => getComputedStyle(element).borderInlineEndColor)
  equal(await divider.evaluate((element) => getComputedStyle(element).borderInlineEndWidth), '1px')
  equal(await alex.locator('.topbar').evaluate((element) => getComputedStyle(element).backdropFilter), 'blur(12px)')
  const contentWidth = (await alex.locator('#content').boundingBox()).width
  await alex.getByRole('button', { name: 'Hide navigation' }).click()
  await alex.waitForFunction(() => document.getElementById('workspace-rail').getBoundingClientRect().width === 0)
  ok((await alex.locator('#content').boundingBox()).width > contentWidth)
  equal(await alex.getByRole('navigation', { name: 'Workspace' }).count(), 0)
  await alex.reload()
  await alex.getByRole('button', { name: 'Show navigation' }).click()
  await alex.waitForFunction(() => document.getElementById('workspace-rail').getBoundingClientRect().width > 80)
  equal(await alex.getByRole('button', { name: 'Hide navigation' }).getAttribute('aria-expanded'), 'true')
  equal(await jordan.getByRole('button', { name: 'Hide navigation' }).count(), 0)
  equal(await jordan.locator('.inbox-list').evaluate((element) => getComputedStyle(element).borderInlineEndWidth), '0px')

  await alex.getByRole('button', { name: 'New conversation', exact: true }).first().click()
  await alex.getByRole('checkbox', { name: /Jordan/ }).check()
  await alex.getByRole('button', { name: 'Start conversation' }).click()
  await alex.waitForURL('**/chat/*')
  const chat = new URL(alex.url()).pathname
  await jordan.getByRole('link', { name: /Alex/ }).click()
  await jordan.waitForURL('**/chat/*')
  await alex.locator('.thread-header').getByText('Online', { exact: true }).waitFor()
  const desktopAvatar = alex.locator('.thread-header .desktop-thread-avatar')
  equal(await desktopAvatar.innerText(), 'J')
  const avatarBounds = await desktopAvatar.boundingBox()
  equal(avatarBounds.width, 40)
  equal(avatarBounds.height, 40)
  equal(await jordan.locator('.thread-header .desktop-thread-avatar').count(), 0)
  ok(Math.abs((await jordan.locator('.thread-header .thread-avatar').boundingBox()).width - 34.4) < 1)

  const jordanToken = await jordan.evaluate(() => sessionStorage.getItem('relay.session'))
  await alex.bringToFront()
  for (const [bytes, type] of [[png, 'image/png'], [Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'), 'image/gif']]) {
    equal((await call('/auth/me/avatar', { method: 'PUT', token: jordanToken, body: new Blob([bytes], { type }) })).status, 200)
    await alex.evaluate(() => window.dispatchEvent(new Event('focus')))
    await alex.waitForFunction(async (mime) => {
      const image = document.querySelector('.desktop-thread-avatar img')
      if (!image?.naturalWidth) return false
      const response = await fetch(image.src).catch(() => null)
      return response?.headers.get('content-type') === mime
    }, type)
  }
  const alexSocket = () => [...io.sockets.sockets.values()].find((socket) => socket.data.name === 'Alex')
  await alex.getByLabel('Message', { exact: true }).fill('Retained while offline')
  await desktop.setOffline(true)
  alexSocket()?.conn.close()
  await alex.getByText('You’re offline.', { exact: false }).waitFor()
  equal(await alex.getByLabel('Message', { exact: true }).inputValue(), 'Retained while offline')
  await desktop.setOffline(false)
  await alex.locator('.connection-banner').waitFor({ state: 'hidden' })
  await alex.getByLabel('Message', { exact: true }).fill('Hello from the live Relay workspace')
  await alex.getByLabel('Message', { exact: true }).press('Space')
  await jordan.locator('.typing-bubble').waitFor()
  equal(await jordan.locator('.chat-presence').innerText(), 'Online')
  await alex.getByRole('button', { name: 'Send message' }).click()
  await jordan.locator('.message-list').getByText('Hello from the live Relay workspace', { exact: true }).waitFor()
  await jordan.bringToFront()
  await alex.getByText('Seen', { exact: true }).waitFor()
  const sentBubble = alex.locator('.sent-message').filter({ hasText: 'Hello from the live Relay workspace' })
  const receivedBubble = jordan.locator('.received-message').filter({ hasText: 'Hello from the live Relay workspace' })
  const sentBody = sentBubble.locator('.message-main')
  // Compare final dimensions after the 240 ms message arrival scale finishes.
  await sentBody.evaluate((body) => Promise.all(body.closest('[data-message-id]').getAnimations().map((animation) => animation.finished)))
  const original = await sentBody.boundingBox()
  const thumb = '\u{1f44d}'
  const heart = '\u2764\ufe0f'
  async function react(bubble, owner, emoji) {
    await bubble.getByRole('button', { name: 'Choose reaction' }).press('Enter')
    await owner.getByRole('group', { name: 'Reactions', exact: true }).getByRole('button', { name: 'React ' + emoji, exact: true }).click()
  }
  await react(receivedBubble, jordan, thumb)
  const sentBadge = sentBubble.getByRole('button', { name: 'View reactions, 1 reaction', exact: true })
  await sentBadge.waitFor()
  equal(await sentBadge.innerText(), thumb)
  const after = await sentBody.boundingBox()
  equal(after.height, original.height)
  equal(after.width, original.width)
  const sentBadgeBox = await sentBadge.boundingBox()
  ok(sentBadgeBox.x + sentBadgeBox.width <= after.x + after.width && sentBadgeBox.x > after.x)
  ok(sentBadgeBox.y < after.y + after.height && sentBadgeBox.y + sentBadgeBox.height > after.y + after.height)
  const receivedBadge = receivedBubble.getByRole('button', { name: 'View reactions, 1 reaction', exact: true })
  await receivedBadge.waitFor()
  const receivedBody = await receivedBubble.locator('.message-main').boundingBox()
  const receivedBadgeBox = await receivedBadge.boundingBox()
  ok(receivedBadgeBox.x >= receivedBody.x && receivedBadgeBox.x - receivedBody.x < 12)
  await react(sentBubble, alex, thumb)
  await react(sentBubble, alex, heart)
  const combined = sentBubble.getByRole('button', { name: 'View reactions, 3 reactions', exact: true })
  await combined.waitFor()
  equal((await combined.innerText()).replace(/\s/g, ''), thumb + '2' + heart)
  await combined.click()
  const reactors = alex.getByRole('dialog', { name: 'Message reactions' })
  await reactors.getByText('Jordan', { exact: true }).waitFor()
  await reactors.getByRole('button', { name: 'Remove your ' + thumb + ' reaction' }).click()
  await receivedBubble.getByRole('button', { name: 'View reactions, 2 reactions', exact: true }).waitFor()
  await reactors.waitFor({ state: 'detached' })
  await alex.getByRole('button', { name: 'Search conversation', exact: true }).click()
  await alex.getByRole('searchbox', { name: 'Find messages in this conversation' }).fill('live Relay')
  await alex.getByRole('button', { name: 'Find', exact: true }).click()
  await alex.locator('.chat-search').getByText('Hello from the live Relay workspace', { exact: true }).waitFor()
  await alex.getByRole('button', { name: 'Search conversation', exact: true }).click()
  const options = alex.locator('.desktop-thread-actions').getByLabel('Conversation options')
  await options.click()
  await alex.getByRole('button', { name: 'Pin chat' }).click()
  await alex.locator('.inbox-list h1').hover()
  await alex.getByRole('button', { name: 'Pinned', exact: true }).first().click()
  await alex.getByRole('link', { name: /Jordan/ }).waitFor()
  await options.click()
  await alex.getByRole('button', { name: 'Archive chat' }).click()
  await alex.getByText('No pinned conversations').waitFor()
  await alex.locator('.inbox-list h1').hover()
  await alex.getByRole('button', { name: 'Archived', exact: true }).click()
  await alex.getByRole('link', { name: /Jordan/ }).waitFor()
  await options.click()
  await alex.getByRole('button', { name: 'Restore chat' }).click()
  await alex.locator('.inbox-list h1').hover()
  await alex.getByRole('button', { name: 'Chats', exact: true }).click()
  equal(await jordan.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
  await jordan.locator('.mobile-thread-menu').getByLabel('Conversation options').click()
  await jordan.getByRole('button', { name: 'Conversation information' }).click()
  await jordan.getByRole('button', { name: 'Close information' }).click()
  await jordan.getByRole('button', { name: 'Bold', exact: true }).waitFor()
  await jordan.getByLabel('Attachments', { exact: true }).click()
  await jordan.getByLabel('Upload images', { exact: true }).waitFor()
  await jordan.keyboard.press('Escape')
  for (const width of [320, 360, 375, 390, 414, 480]) {
    await jordan.setViewportSize({ width, height: 844 })
    equal(await jordan.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, width + 'px chat fits')
    equal(await jordan.locator('.rail').isVisible(), false)
    equal(await jordan.getByRole('group', { name: 'Composer tools' }).isVisible(), true)
    const [bold, priority] = await Promise.all([
      jordan.getByRole('button', { name: 'Bold', exact: true }).boundingBox(),
      jordan.getByRole('button', { name: /^Message priority:/ }).boundingBox(),
    ])
    ok(Math.abs(bold.y - priority.y) < 1, width + 'px toolbar stays on one line')
  }
  await jordan.setViewportSize({ width: 390, height: 440 })
  const mobileEditor = jordan.getByLabel('Message', { exact: true })
  const compact = await mobileEditor.boundingBox()
  await mobileEditor.fill(['A longer mobile draft', 'Second line', 'Third line', 'Fourth line'].join('\n'))
  const expanded = await mobileEditor.boundingBox()
  ok(expanded.height > compact.height && expanded.y + expanded.height <= 440, 'composer grows and stays inside a shortened viewport')
  await mobileEditor.fill('')
  await jordan.setViewportSize({ width: 390, height: 844 })
  await jordan.getByRole('button', { name: 'Message actions', exact: true }).click()
  await jordan.getByRole('button', { name: 'Reply', exact: true }).click()
  await jordan.getByLabel('Message', { exact: true }).fill('Received on mobile')
  await jordan.getByRole('button', { name: 'Send message' }).click()
  await alex.locator('.message-list').getByText('Received on mobile', { exact: true }).waitFor()

  await alex.locator('.composer').evaluate((form, bytes) => {
    const transfer = new DataTransfer()
    transfer.items.add(new File([new Uint8Array(bytes)], 'sample.png', { type: 'image/png' }))
    form.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: transfer }))
  }, [...png])
  await alex.getByRole('button', { name: 'Send message' }).click()
  await jordan.getByRole('button', { name: 'Preview sample.png' }).click()
  const preview = jordan.getByRole('dialog')
  await preview.waitFor()
  await preview.getByRole('img', { name: 'sample.png' }).waitFor()
  await preview.getByRole('button', { name: 'Close preview' }).click()
  const downloadPromise = jordan.waitForEvent('download')
  await jordan.getByRole('button', { name: 'Download sample.png' }).click()
  equal((await downloadPromise).suggestedFilename(), 'sample.png')
  await jordan.getByLabel('Open navigation').click()
  await jordan.getByRole('navigation', { name: 'Workspace' }).getByRole('link', { name: 'Files' }).click()
  await jordan.getByRole('searchbox', { name: 'Search files' }).fill('sample')
  await jordan.getByText('sample.png', { exact: true }).waitFor()
  await alex.getByRole('button', { name: 'Record voice note' }).click()
  await alex.getByRole('button', { name: 'Stop voice note' }).click()
  await alex.getByText(/Voice message\./).waitFor()
  await alex.getByRole('button', { name: 'Send message' }).click()
  await jordan.getByRole('searchbox', { name: 'Search files' }).fill('Voice message')
  await jordan.getByRole('button', { name: /Preview Voice message/ }).click()
  await jordan.locator('dialog audio').waitFor()
  await jordan.getByRole('button', { name: 'Close preview' }).click()
  await alex.getByLabel('Message', { exact: true }).fill('**Formatted note**')
  await alex.getByLabel('Insert emoji', { exact: true }).click()
  await alex.getByRole('button', { name: 'Insert 👍' }).click()
  await alex.getByLabel('Message', { exact: true }).press('Control+Enter')
  await alex.locator('.message-main p strong').getByText('Formatted note', { exact: true }).waitFor()
  await alex.getByLabel('Attach files').setInputFiles({ name: 'notes.pdf', mimeType: 'application/pdf', buffer: samplePdf() })
  await alex.getByRole('button', { name: 'Send message' }).click()
  await jordan.getByRole('searchbox', { name: 'Search files' }).fill('notes')
  await jordan.getByRole('button', { name: 'Preview notes.pdf' }).click()
  const documentPreview = jordan.getByRole('dialog')
  await documentPreview.locator('iframe[title="notes.pdf"][src^="blob:"]').waitFor()
  await documentPreview.getByRole('button', { name: 'Close preview' }).click()

  await jordan.goto(base + chat)
  await jordan.getByRole('heading', { name: 'Alex', exact: true }).waitFor()
  await alex.getByRole('button', { name: 'Video call', exact: true }).click()
  await jordan.getByText('Alex is calling', { exact: true }).waitFor()
  await jordan.getByRole('link', { name: 'Open call' }).click()
  await alex.getByRole('button', { name: 'Join video call' }).click()
  await jordan.getByRole('button', { name: 'Join video call' }).click()
  await Promise.all([waitForVideo(alex, 'Jordan'), waitForVideo(jordan, 'Alex')])
  const centers = await alex.locator('.room footer button').evaluateAll((buttons) => buttons.map((button) => {
    const box = button.getBoundingClientRect()
    return Math.round(box.top + box.height / 2)
  }))
  equal(centers.length, 10)
  equal(new Set(centers).size, 1)
  await alex.getByRole('button', { name: 'Raise hand' }).click()
  await jordan.locator('.room-tile .raised').waitFor()
  await alex.getByRole('button', { name: 'Lower hand' }).click()
  await jordan.locator('.room-tile .raised').waitFor({ state: 'hidden' })
  await alex.getByRole('button', { name: 'Chat', exact: true }).click()
  await alex.locator('.room input[name=message]').fill('Hello from the call')
  await alex.getByRole('button', { name: 'Send', exact: true }).click()
  await jordan.locator('.room [aria-label="Unread messages"]:visible').waitFor()
  await jordan.getByRole('button', { name: 'Chat', exact: true }).click()
  await jordan.getByText('Hello from the call').waitFor()
  for (const page of [alex, jordan]) await page.getByRole('button', { name: 'Close panel' }).click()
  await alex.getByRole('button', { name: 'Reactions' }).click()
  await alex.getByRole('button', { name: '🎉' }).click()
  await jordan.locator('.room-reaction').waitFor()
  const jordanSocket = [...io.sockets.sockets.values()].find((socket) => socket.data.name === 'Jordan')
  ok(jordanSocket, 'Jordan is connected before interrupting the call')
  await mobile.setOffline(true)
  if (jordanSocket.connected) jordanSocket.conn.close()
  await jordan.getByText('You’re offline.', { exact: false }).waitFor()
  await mobile.setOffline(false)
  await jordan.locator('.connection-banner').waitFor({ state: 'hidden' })
  await Promise.all([waitForVideo(alex, 'Jordan'), waitForVideo(jordan, 'Alex')])
  await alex.getByRole('button', { name: 'Mute', exact: true }).click()
  await alex.getByRole('button', { name: 'Unmute', exact: true }).waitFor()
  await alex.getByRole('button', { name: 'More options' }).click()
  await alex.getByLabel('Layout', { exact: true }).selectOption('Speaker')
  await alex.locator('.room-stage[data-strip=true]').waitFor()
  await alex.getByLabel('Layout', { exact: true }).selectOption('Grid')
  await alex.getByRole('button', { name: 'Blur background', exact: true }).click()
  await alex.getByRole('button', { name: 'Turn blur off', exact: true }).waitFor()
  await alex.getByRole('button', { name: 'Turn blur off', exact: true }).click()
  await alex.getByRole('button', { name: 'Blur background', exact: true }).waitFor()
  await alex.getByRole('button', { name: 'Turn camera off', exact: true }).click()
  await alex.getByRole('button', { name: 'Turn camera on', exact: true }).waitFor()
  if (nativeScreen) await alex.evaluate(() => {
    document.title = 'Relay Native Capture'
    const surface = document.createElement('div')
    surface.id = 'native-capture-color'
    Object.assign(surface.style, { position: 'fixed', inset: '0', zIndex: '10000', background: 'rgb(30, 200, 70)', pointerEvents: 'none' })
    document.body.append(surface)
  })
  await alex.getByRole('button', { name: 'Share screen', exact: true }).click()
  await alex.getByRole('button', { name: 'Stop sharing', exact: true }).waitFor()
  await jordan.locator('.room-stage[data-strip=true]').waitFor()
  if (mode === 'window' || mode === 'screen') {
    equal(await alex.evaluate(() => window.relayCaptureSurface), mode === 'screen' ? 'monitor' : 'window')
    await alex.waitForFunction(() => window.relayTestPeers.some((peer) =>
      peer.connectionState === 'connected' && peer.getSenders().some((sender) => sender.track?.id === window.relayCaptureTrack)))
    const remoteVideo = jordan.locator('figure').filter({ has: jordan.getByText('Alex', { exact: true }) }).locator('video')
    const before = await remoteVideo.evaluate((video) => video.getVideoPlaybackQuality().totalVideoFrames)
    await jordan.waitForFunction((frames) => {
      const figure = [...document.querySelectorAll('figure')].find((item) => item.querySelector('figcaption')?.textContent === 'Alex')
      return figure?.querySelector('video')?.getVideoPlaybackQuality().totalVideoFrames > frames
    }, before, { timeout: 15_000 })
    await waitForVideo(jordan, 'Alex')
    await alex.evaluate(() => document.querySelector('#native-capture-color').remove())
  } else if (nativeScreen) {
    await jordan.waitForFunction(() => {
      const tile = [...document.querySelectorAll('figure')].find((figure) => figure.querySelector('figcaption')?.textContent === 'Alex')
      const video = tile?.querySelector('video')
      if (!video?.videoWidth || video.readyState < 2) return false
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 1
      const ctx = canvas.getContext('2d')
      ctx.drawImage(video, 0, 0, 1, 1)
      const [red, green, blue] = ctx.getImageData(0, 0, 1, 1).data
      return green > 150 && red < 75 && blue < 120
    }, undefined, { timeout: 15_000 })
    await alex.evaluate(() => document.querySelector('#native-capture-color').remove())
  } else await waitForVideo(jordan, 'Alex', 800)
  await alex.getByRole('button', { name: 'Stop sharing', exact: true }).click()
  await jordan.locator('.room-stage[data-strip=false]').waitFor()
  await alex.getByRole('button', { name: 'More options' }).click()
  await alex.getByRole('button', { name: 'Request recording' }).click()
  await alex.getByRole('button', { name: 'Consent to recording', exact: true }).click()
  await alex.getByText('Waiting for all participants to consent.').waitFor()
  await jordan.getByRole('button', { name: 'Consent to recording', exact: true }).click()
  await alex.getByText('Recording enabled with everyone', { exact: false }).waitFor()
  await alex.waitForFunction(() => window.relayRecordedVideo > 0, undefined, { timeout: 15_000 })
  await jordan.getByRole('button', { name: 'Withdraw consent', exact: true }).click()
  const recording = alex.getByRole('link', { name: 'Download recording' })
  await recording.waitFor()
  ok(await recording.evaluate(async (element) => (await (await fetch(element.href)).blob()).size > 0))
  // Exercise the grid independently of the six-member signaling limit.
  const viewer = [...io.sockets.sockets.values()].find((socket) => socket.data.name === 'Alex' && socket.data.meeting)
  for (let i = 0; i < 8; i++) viewer.emit('meeting:peer-joined', { id: 'sample-' + i, name: 'Guest ' + i })
  await alex.locator('.room-tile').nth(9).waitFor()
  await alex.locator('.room-stage').evaluate((grid) =>
    Promise.all(grid.getAnimations({ subtree: true }).filter((animation) => animation.animationName === 'room-in').map((animation) => animation.finished)))
  if (process.env.RELAY_GRID_SCREENSHOT) await alex.screenshot({ path: process.env.RELAY_GRID_SCREENSHOT })
  const tiles = await alex.locator('.room-tile').evaluateAll((items) => items.map((item) => item.getBoundingClientRect().toJSON()))
  deepEqual(tiles.map(({ y }) => tiles.filter((tile) => tile.y === y).length), [4,4,4,4,4,4,4,4,2,2])
  equal(tiles[8].x, tiles[1].x)
  equal(tiles[9].x, tiles[2].x)
  for (let i = 0; i < 8; i++) viewer.emit('meeting:peer-left', { id: 'sample-' + i })
  await alex.getByRole('button', { name: 'Leave', exact: true }).click()
  await alex.getByText('You’ve left the meeting.').waitFor()
  if (mode === 'window' || mode === 'screen') return
  await jordan.getByRole('button', { name: 'Leave', exact: true }).click()

  await jordan.goto(base + chat)
  await jordan.getByRole('heading', { name: 'Alex', exact: true }).waitFor()
  await alex.goto(base + chat)
  await alex.getByRole('button', { name: 'Audio call', exact: true }).click()
  await jordan.getByRole('link', { name: 'Open call' }).click()
  await alex.getByRole('button', { name: 'Join audio call' }).click()
  await jordan.getByRole('button', { name: 'Join audio call' }).click()
  await Promise.all([alex, jordan].map((page) => page.waitForFunction(async () => {
    for (const peer of window.relayTestPeers) {
      if (peer.connectionState !== 'connected') continue
      const stats = await peer.getStats()
      if ([...stats.values()].some((stat) => stat.type === 'inbound-rtp' && stat.kind === 'audio' && stat.packetsReceived > 0 && stat.totalAudioEnergy > 0)) return true
    }
    return false
  })))
  await alex.getByRole('button', { name: 'Leave', exact: true }).click()
  await jordan.getByRole('button', { name: 'Leave', exact: true }).click()

  await alex.goto(base)
  await jordan.goto(base)
  const third = await browser.newContext()
  const casey = await third.newPage()
  casey.on('pageerror', (error) => errors.push(error.message))
  await register(casey, base, 'Casey')
  await alex.getByRole('button', { name: 'New conversation', exact: true }).first().click()
  await alex.getByLabel('Group name').fill('Browser group')
  await alex.getByRole('checkbox', { name: /Casey/ }).check()
  await alex.getByRole('checkbox', { name: /Jordan/ }).check()
  await alex.getByRole('button', { name: 'Start conversation' }).click()
  await jordan.getByRole('link', { name: /Browser group/ }).click()
  await casey.getByRole('link', { name: /Browser group/ }).click()
  await alex.getByLabel('Message', { exact: true }).fill('Group delivery')
  await alex.getByRole('button', { name: 'Send message' }).click()
  await jordan.locator('.message-list').getByText('Group delivery', { exact: true }).waitFor()
  await casey.locator('.message-list').getByText('Group delivery', { exact: true }).waitFor()
  await jordan.bringToFront()
  await casey.bringToFront()
  await alex.getByRole('button', { name: 'Seen by 2' }).waitFor()
  await alex.getByRole('button', { name: 'Seen by 2' }).click()
  const receipt = alex.getByRole('dialog', { name: 'Read by' })
  await receipt.getByText('Jordan', { exact: true }).waitFor()
  await receipt.getByText('Casey', { exact: true }).waitFor()
  equal(await receipt.locator('time').count(), 2)
  await alex.keyboard.press('Escape')
  await alex.getByRole('button', { name: '3 members', exact: true }).click()
  const groupInfo = alex.getByRole('dialog', { name: 'Group information' })
  await groupInfo.getByText('Owner', { exact: true }).waitFor()
  equal(await desktopAvatar.innerText(), 'BG')
  await groupInfo.getByLabel('Group profile picture').setInputFiles({ name: 'group.png', mimeType: 'image/png', buffer: png })
  await desktopAvatar.locator('img').waitFor()
  equal(await jordan.locator('.thread-header .desktop-thread-avatar').count(), 0)
  await alex.keyboard.press('Escape')
  await alex.goto(base + chat)
  await alex.locator('#startup-splash').waitFor({ state: 'detached' })
  await alex.locator('article.message').filter({ hasText: 'Hello from the live Relay workspace' }).first()
    .getByRole('button', { name: 'Message actions', exact: true }).press('Enter')
  await alex.getByRole('button', { name: 'Forward', exact: true }).click()
  await alex.getByLabel('Forward to').selectOption({ label: 'Browser group' })
  await casey.getByText('Forwarded', { exact: true }).waitFor()
  await third.close()

  const nav = alex.getByRole('navigation', { name: 'Workspace' })
  await nav.getByRole('link', { name: 'Teams', exact: true }).click()
  await alex.getByRole('button', { name: 'Create team', exact: true }).click()
  const createTeam = alex.getByRole('dialog', { name: 'Create team' })
  await createTeam.getByLabel('Team name', { exact: true }).fill('Product Studio')
  await createTeam.getByRole('button', { name: 'Create team', exact: true }).click()
  await alex.getByRole('link', { name: 'General', exact: true }).waitFor()
  await alex.getByRole('button', { name: '1 member', exact: true }).click()
  const teamMembers = alex.getByRole('dialog', { name: 'View Members' })
  await teamMembers.getByRole('button', { name: 'Invite people' }).click()
  const invitePeople = alex.getByRole('dialog', { name: 'Invite people' })
  await invitePeople.getByRole('checkbox', { name: /Jordan/ }).check()
  await invitePeople.getByRole('button', { name: 'Send invitations' }).click()
  await teamMembers.getByRole('button', { name: 'Close view members' }).click()
  await jordan.getByLabel('Open navigation').click()
  await jordan.getByRole('navigation', { name: 'Workspace' }).getByRole('link', { name: 'Teams' }).click()
  await jordan.getByRole('button', { name: 'Accept', exact: true }).click()
  await jordan.getByRole('link', { name: 'Product Studio', exact: true }).click()
  await jordan.getByRole('link', { name: 'General', exact: true }).click()
  await alex.getByRole('link', { name: 'General', exact: true }).click()
  await alex.locator('.thread-header').getByRole('link', { name: 'Product Studio' }).waitFor()
  await alex.locator('.thread-header').getByRole('button', { name: '2 members' }).click()
  await alex.getByRole('dialog', { name: 'Product Studio members' }).getByText('Jordan', { exact: true }).waitFor()
  await alex.getByRole('button', { name: 'Close information' }).click()
  await alex.getByLabel('Message', { exact: true }).fill('Channel delivery')
  await alex.getByRole('button', { name: 'Send message' }).click()
  await jordan.locator('.message-list').getByText('Channel delivery', { exact: true }).waitFor()

  await nav.getByRole('link', { name: 'Calendar' }).click()
  await alex.getByRole('button', { name: 'Week', exact: true }).click()
  await alex.getByRole('button', { name: 'Day', exact: true }).click()
  await alex.getByRole('button', { name: 'Month', exact: true }).click()
  await alex.getByRole('button', { name: 'Schedule meeting' }).click()
  await alex.getByLabel('Title', { exact: true }).fill('Design sync')
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)
  await alex.getByLabel('Starts', { exact: true }).fill(tomorrow + 'T10:00')
  await alex.getByLabel('Ends', { exact: true }).fill(tomorrow + 'T10:30')
  await alex.getByRole('button', { name: 'Save meeting' }).click()
  await alex.getByRole('link', { name: /Design sync/ }).first().waitFor()
  await alex.locator('.card').filter({ has: alex.getByRole('link', { name: 'Design sync', exact: true }) })
    .getByRole('button', { name: 'Edit', exact: true }).click()
  await alex.getByLabel('Title', { exact: true }).fill('Design review')
  await alex.getByRole('button', { name: 'Save meeting' }).click()
  await alex.getByRole('link', { name: /Design review/ }).first().waitFor()

  await jordan.getByLabel('Open navigation').click()
  await jordan.getByRole('navigation', { name: 'Workspace' }).getByRole('link', { name: /^Activity/ }).click()
  await jordan.getByRole('heading', { name: 'Activity', exact: true }).waitFor()
  // Earlier chat messages may already be read. Create an unread notice while Jordan is on Activity.
  const authorToken = await alex.evaluate(() => sessionStorage.getItem('relay.session'))
  equal((await call('/conversations/' + chat.split('/').at(-1) + '/messages', {
    method: 'POST', token: authorToken, body: { body: 'Unread activity check' },
  })).status, 201)
  await jordan.getByRole('button', { name: 'Mark all read' }).click()
  await jordan.getByRole('button', { name: 'Mark all read' }).waitFor({ state: 'hidden' })
  await nav.getByRole('link', { name: 'Admin', exact: true }).click()
  await alex.getByRole('heading', { name: 'Administration' }).waitFor()
  await alex.getByText('jordan@example.test', { exact: true }).waitFor()
  await alex.getByRole('button', { name: 'Analytics', exact: true }).click()
  await alex.getByRole('table').getByRole('columnheader', { name: 'Registrations' }).waitFor()
  await alex.getByRole('button', { name: 'Organization', exact: true }).click()
  await alex.getByLabel('New department').fill('Engineering')
  await alex.getByLabel('New department').locator('..').locator('..').getByRole('button', { name: 'Save' }).click()
  await alex.getByLabel('Department name', { exact: true }).waitFor()
  await alex.getByLabel('Account menu').click()
  await alex.getByRole('link', { name: 'Settings' }).click()
  await alex.getByRole('button', { name: 'Dark', exact: true }).click()
  await alex.getByRole('button', { name: 'Save Changes' }).click()
  await alex.locator('.settings-window').waitFor({ state: 'hidden' })
  await alex.locator('[data-theme="dark"]').waitFor()
  equal(await alex.locator('.topbar').evaluate((element) => getComputedStyle(element).backdropFilter), 'blur(12px)')
  await alex.getByLabel('Account menu').click()
  equal(await alex.locator('.profile-menu').evaluate((element) => getComputedStyle(element).backdropFilter), 'none')
  await alex.locator('.relay-veil').waitFor()
  equal(await alex.locator('.relay-veil').evaluate(element => getComputedStyle(element).backdropFilter), 'blur(4px) saturate(1.15)')
  await alex.getByLabel('Account menu').click()
  await alex.getByRole('searchbox', { name: 'Search workspace' }).fill('live Relay')
  await alex.getByRole('searchbox', { name: 'Search workspace' }).press('Enter')
  await alex.getByRole('link', { name: /Hello from the live Relay workspace/ }).and(alex.locator('a[href=' + JSON.stringify(chat) + ']')).waitFor()
  await alex.goto(base + chat)
  await alex.locator('.thread-header').getByText('Online', { exact: true }).waitFor()
  equal(await divider.evaluate((element) => getComputedStyle(element).borderInlineEndWidth), '1px')
  ok(await divider.evaluate((element) => getComputedStyle(element).borderInlineEndColor) !== lightDivider)
  await desktopAvatar.locator('img').waitFor()
  equal((await desktopAvatar.boundingBox()).width, 40)
  for (const [path, heading] of [['/calendar', 'Calendar'], ['/meetings', 'Meetings'], ['/files', 'Files'], ['/settings', 'Settings']]) {
    await jordan.goto(base + path)
    await jordan.getByRole('heading', { name: heading, exact: true }).waitFor()
    equal(await jordan.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, path + ' fits a narrow viewport')
  }
  await alex.bringToFront()
  const token = await alex.evaluate(() => sessionStorage.getItem('relay.session'))
  const second = await desktop.newPage()
  await second.addInitScript((session) => sessionStorage.setItem('relay.session', session), token)
  await second.goto(base)
  await second.getByRole('heading', { name: 'Chat', exact: true }).waitFor()
  const background = await desktop.newCDPSession(alex)
  await background.send('Emulation.setFocusEmulationEnabled', { enabled: false })
  await second.bringToFront()
  await alex.waitForFunction(() => !document.hasFocus(), undefined, { polling: 100 })
  await jordan.goto(base + chat)
  await jordan.locator('#startup-splash').waitFor({ state: 'detached' })
  const composer = jordan.getByLabel('Message', { exact: true })
  await composer.fill('@Al')
  await jordan.getByRole('option', { name: 'Alex' }).waitFor()
  await composer.press('Tab')
  equal(await composer.inputValue(), '@Alex ')
  await composer.press('End')
  await composer.press('Shift+Enter')
  await composer.press('End')
  await composer.type('https://example.com/review?from=relay&next=chat')
  await composer.press('Enter')
  const link = alex.locator('.message-list').getByRole('link', { name: 'https://example.com/review?from=relay&next=chat' })
  await link.waitFor()
  equal(await link.getAttribute('target'), '_blank')
  equal(await link.getAttribute('rel'), 'noopener noreferrer')
  await alex.locator('.message-list .mention').getByText('@Alex', { exact: true }).waitFor()
  await second.waitForFunction(() => /^\(\d+\) Chat \| Relay$/.test(document.title) &&
    document.querySelector('#relay-favicon').href.startsWith('data:image/svg+xml,'), undefined, { polling: 100 })
  await alex.waitForFunction((title) => document.title === title, (await second.title()).replace('Chat | Relay', 'Jordan \u00b7 Chat | Relay'), { polling: 100 })
  await alex.bringToFront()
  await background.send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await second.waitForFunction(() => document.title === 'Chat | Relay' && document.querySelector('#relay-favicon').href.endsWith('/relay.svg'), undefined, { polling: 100 })
  await second.close()
  await jordan.bringToFront()
  await jordan.locator('.mobile-thread-menu').getByLabel('Conversation options').click()
  await jordan.getByRole('button', { name: 'Delete chat', exact: true }).click()
  await jordan.locator('dialog.decision').getByRole('button', { name: 'Delete', exact: true }).click()
  await jordan.waitForURL(base + '/')
  await jordan.getByRole('link', { name: /Alex/ }).waitFor({ state: 'hidden' })
  await alex.locator('.message-list').getByRole('link', { name: 'https://example.com/review?from=relay&next=chat' }).waitFor()
  await alex.getByLabel('Message', { exact: true }).fill('New history after clear')
  await alex.getByRole('button', { name: 'Send message' }).click()
  await jordan.getByRole('link', { name: /Alex/ }).click()
  await jordan.locator('.message-list').getByText('New history after clear', { exact: true }).waitFor()
  equal(await jordan.locator('.message-list article.message').count(), 1)
  await mobile.close()
  await alex.locator('.thread-header .chat-presence').getByText(/^Last seen today at /).waitFor({ timeout: 55_000 })
  if (inbox) {
    await alex.goto(base + '/forgot')
    await alex.getByLabel('Email', { exact: true }).fill('alex@example.test')
    await alex.getByRole('button', { name: 'Send reset link' }).click()
    await alex.getByText('If the account exists, a reset link will be sent.').waitFor()
    ok(resetLink?.startsWith(base + '/reset#token='), 'Reset token is in the link fragment')
    await alex.goto(resetLink)
    await alex.getByLabel('Password', { exact: true }).fill('new-password-through-mailpit')
    await alex.getByRole('button', { name: 'Choose a new password' }).click()
    await alex.waitForURL('**/login')
  }
  equal(rateLimited.length, 0, 'Workspace requests must stay within the API rate limits')
  ok(errors.length === 0, errors.join('\n'))
})
