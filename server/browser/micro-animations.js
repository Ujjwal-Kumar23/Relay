import { deepEqual, equal, ok } from 'node:assert/strict'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { io } from 'socket.io-client'
import { fixture } from '../test-support/fixture.js'

test('typing and micro-animations respect the conversation, theme, viewport, and motion preference', { timeout: 100_000 }, async (context) => {
  const frontend = fileURLToPath(new URL('../../client/dist/', import.meta.url))
  const { base, call } = await fixture(context, { frontend })
  async function request(path, method, token, body, status = 201) {
    const response = await call(path, { method, token, body })
    equal(response.status, status, path)
    return status === 204 ? null : response.json()
  }
  async function register(name, theme) {
    const account = await request('/auth/register', 'POST', null, {
      name, password: 'browser-only-password', email: name.toLowerCase() + '@example.test',
    })
    await request('/auth/me', 'PATCH', account.token, { theme, onboarded: true }, 200)
    return account
  }
  const [alex, blake, casey] = await Promise.all([register('Alex', 'light'), register('Blake', 'dark'), register('Casey', 'light')])
  const direct = await request('/conversations', 'POST', alex.token, { members: [blake.user.id] })
  const group = await request('/conversations', 'POST', alex.token, { title: 'Planning', members: [blake.user.id, casey.user.id] })
  const team = await request('/teams', 'POST', alex.token, { name: 'Engineering', members: [blake.user.id] })
  const { channels } = await request('/teams/' + team._id, 'GET', alex.token, undefined, 200)
  const channel = channels[0].conversation
  const independent = await request('/channels', 'POST', alex.token, { title: 'Project Sync', members: [blake.user.id] })
  const post = (id, body) => request('/conversations/' + id + '/messages', 'POST', blake.token, { body })
  await post(direct._id, 'Previously loaded')

  const browser = await chromium.launch(process.env.RELAY_TEST_BROWSER
    ? { executablePath: process.env.RELAY_TEST_BROWSER } : { channel: 'msedge' })
  const sockets = [blake, casey].map(({ token }) => io(base, { auth: { token } }))
  context.after(async () => { sockets.forEach((socket) => socket.close()); await browser.close() })
  const [sender, third] = sockets
  await Promise.all(sockets.map((socket) => once(socket, 'connect')))

  async function pageFor(account, mobile = false) {
    const page = await browser.newPage({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 },
      isMobile: mobile, hasTouch: mobile,
    })
    await page.addInitScript((token) => {
      sessionStorage.setItem('relay.session', token)
      window.motionCalls = []
      const animate = Element.prototype.animate
      Element.prototype.animate = function (frames, options) {
        if (this.matches('.message, .pill, .rail-count, .reaction-badge')) {
          window.motionCalls.push({ id: this.dataset.messageId, className: this.className, frames, options })
        }
        return animate.call(this, frames, options)
      }
    }, account.token)
    return page
  }
  const desktop = await pageFor(alex)
  const mobile = await pageFor(blake, true)
  const open = async (page, id) => {
    await page.goto(base + '/chat/' + id)
    await page.getByRole('heading', { level: 2 }).first().waitFor()
    await page.locator('.thread-identity .thread-name').waitFor()
  }
  const dots = (page) => page.locator('.typing-bubble')
  const status = (page) => page.locator('.chat-presence')
  await Promise.all([open(desktop, direct._id), open(mobile, direct._id)])
  await desktop.locator('.message-list').getByText('Previously loaded', { exact: true }).waitFor()
  await status(desktop).getByText('Online', { exact: true }).waitFor()
  equal(await desktop.locator('.workspace').getAttribute('data-theme'), 'light')
  equal(await mobile.locator('.workspace').getAttribute('data-theme'), 'dark')
  equal(await desktop.evaluate(() => window.motionCalls.filter(({ id }) => id).length), 0)
  for (const page of [desktop, mobile]) {
    await status(page).getByText('Online', { exact: true }).waitFor()
    const dot = await status(page).locator('.presence-dot').evaluate((element) => {
      const text = element.nextElementSibling.getBoundingClientRect()
      const bounds = element.getBoundingClientRect()
      const { borderRadius, filter, backgroundColor } = getComputedStyle(element)
      return {
        round: bounds.width === bounds.height && borderRadius === '50%',
        aligned: Math.abs((bounds.top + bounds.bottom) - (text.top + text.bottom)) < 1,
        gap: text.left - bounds.right,
        glow: filter.startsWith('drop-shadow('),
        color: backgroundColor,
        unclipped: ['.chat-presence', '.thread-name', '.thread-identity', '.thread-header']
          .every((selector) => getComputedStyle(element.closest(selector)).overflow === 'visible'),
      }
    })
    ok(dot.round && dot.aligned && dot.glow && dot.unclipped, JSON.stringify(dot))
    ok(dot.gap > 3 && dot.gap < 10)
    equal(dot.color, 'rgb(101, 185, 155)')
    const conversationMotion = await page.locator('.thread').evaluate((element) => {
      const { animationName, animationDuration, animationDirection, animationIterationCount } = getComputedStyle(element)
      return [animationName, animationDuration, animationDirection, animationIterationCount]
    })
    deepEqual(conversationMotion, ['relay-conversation-genie', '0.23s', 'normal', '1'])
    const profile = page.getByLabel('Account menu')
    await profile.click()
    const profilePanel = page.locator('.profile-menu')
    await profilePanel.getByRole('link', { name: 'Settings', exact: true }).waitFor()
    const transition = await profilePanel.evaluate((element) => {
      const { transitionProperty, transitionDuration } = getComputedStyle(element)
      return [transitionProperty.split(', '), transitionDuration.split(', ')]
    })
    equal(transition[1][transition[0].indexOf('clip-path')], '0.23s')
    await profile.press('Escape')
    equal(await profile.evaluate((element) => element.parentElement.open), false)
    ok(await page.locator('.workspace').evaluate((element) => getComputedStyle(element).transitionProperty.includes('--glass-base')))
  }
  await desktop.getByRole('button', { name: 'Hide navigation' }).click()
  await desktop.waitForFunction(() => document.querySelector('.rail').getBoundingClientRect().width === 0)
  await desktop.getByRole('button', { name: 'Show navigation' }).click()
  await desktop.waitForFunction(() => document.querySelector('.rail').getBoundingClientRect().width > 80)

  const editor = mobile.getByLabel('Message', { exact: true })
  await editor.fill('A draft')
  await dots(desktop).waitFor()
  equal(await status(desktop).innerText(), 'Online')
  equal(await dots(desktop).count(), 1)
  equal(await dots(mobile).count(), 0)
  deepEqual(await dots(desktop).locator('i').evaluateAll((elements) => elements.map((element) =>
    [getComputedStyle(element).animationDuration, getComputedStyle(element).animationDelay])), [
    ['1.2s', '0s'], ['1.2s', '0.15s'], ['1.2s', '0.3s'],
  ])
  await editor.fill('')
  await dots(desktop).waitFor({ state: 'detached', timeout: 1500 })
  await status(desktop).getByText('Online', { exact: true }).waitFor()

  const desktopEditor = desktop.getByLabel('Message', { exact: true })
  await desktopEditor.fill('A draft for mobile')
  await dots(mobile).waitFor()
  equal(await status(mobile).innerText(), 'Online')
  equal(await dots(mobile).locator('i').first().evaluate((element) => getComputedStyle(element).animationDuration), '1.2s')
  equal(await dots(desktop).count(), 0)
  const send = desktop.getByRole('button', { name: 'Send message', exact: true })
  const sendBox = await send.boundingBox()
  await desktop.mouse.move(sendBox.x + sendBox.width / 2, sendBox.y + sendBox.height / 2)
  await desktop.mouse.down()
  await desktop.waitForFunction(() => Number(getComputedStyle(document.querySelector('.composer-send')).scale) < .98)
  await desktop.mouse.move(sendBox.x - 12, sendBox.y - 12)
  await desktop.mouse.up()
  ok(await desktop.locator('.composer-row').evaluate((element) => getComputedStyle(element).transitionProperty.includes('box-shadow')))
  await desktopEditor.fill('')
  await dots(mobile).waitFor({ state: 'detached', timeout: 1500 })

  sender.emit('typing', direct._id)
  await dots(desktop).waitFor()
  await dots(desktop).waitFor({ state: 'detached', timeout: 3500 })
  sender.emit('typing', direct._id)
  await dots(desktop).waitFor()
  const received = await post(direct._id, 'Just arrived')
  await dots(desktop).waitFor({ state: 'detached', timeout: 1500 })
  await desktop.locator('.message-list').getByText('Just arrived', { exact: true }).waitFor()
  await desktop.waitForFunction((messageId) => window.motionCalls.some(({ id, options }) =>
    id === messageId && options.duration === 240), received._id)
  equal(await desktop.evaluate((messageId) => window.motionCalls.filter(({ id }) => id === messageId).length, received._id), 1)
  await post(group._id, 'Unread in another conversation')
  await desktop.waitForFunction(() => window.motionCalls.some(({ className }) => className === 'rail-count'))

  const message = desktop.locator('[data-message-id="' + received._id + '"]')
  await message.hover()
  await message.getByRole('button', { name: 'Choose reaction' }).click()
  const reactions = desktop.getByRole('group', { name: 'Reactions' })
  await reactions.getByRole('button', { name: 'React 👍' }).click()
  await reactions.waitFor({ state: 'hidden' })
  await message.getByRole('button', { name: /View reactions/ }).waitFor()
  await desktop.waitForFunction(() => window.motionCalls.some(({ className }) => className === 'reaction-badge'))

  await desktop.emulateMedia({ reducedMotion: 'reduce' })
  await mobile.getByLabel('Message', { exact: true }).fill('Another draft')
  await dots(desktop).waitFor()
  equal(await dots(desktop).locator('i').first().evaluate((element) => getComputedStyle(element).animationName), 'none')
  await mobile.getByRole('link', { name: 'All conversations', exact: true }).click()
  await dots(desktop).waitFor({ state: 'detached', timeout: 1500 })

  await open(desktop, group._id)
  await open(mobile, group._id)
  await desktop.getByRole('heading', { name: 'Planning' }).waitFor()
  sender.emit('typing', group._id)
  third.emit('typing', group._id)
  await dots(desktop).getByText(/(?:Blake and Casey|Casey and Blake) are typing/).waitFor({ state: 'attached' })
  await dots(mobile).waitFor()
  for (const page of [desktop, mobile]) {
    equal(await page.locator('.thread-header .group-count').innerText(), '3 members')
    equal(await status(page).count(), 0)
  }
  equal(await dots(desktop).count(), 1)
  sender.close()
  await dots(desktop).getByText('Casey is typing...', { exact: true }).waitFor({ state: 'attached' })
  third.emit('typing:stop')
  await dots(desktop).waitFor({ state: 'detached' })
  sender.connect()
  await once(sender, 'connect')
  const mobileChannelObserver = await pageFor(alex, true)
  for (const id of [channel, independent._id]) {
    const observers = [desktop, mobileChannelObserver]
    await Promise.all(observers.map(async (page) => {
      await open(page, id)
      await page.locator('.channel-team-link').waitFor()
    }))
    sender.emit('typing', id)
    await Promise.all(observers.map(async (page) => {
      await dots(page).waitFor()
      equal(await page.locator('.thread-header .group-count').innerText(), '2 members')
      equal(await status(page).count(), 0)
    }))
    sender.emit('typing:stop')
    await Promise.all(observers.map((page) => dots(page).waitFor({ state: 'detached' })))
    sender.disconnect().connect()
    await once(sender, 'connect')
  }
  ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  const observers = [desktop, mobileChannelObserver]
  await Promise.all(observers.map(async (page) => {
    await open(page, direct._id)
    await status(page).getByText('Online', { exact: true }).waitFor()
  }))
  await mobile.close()
  sender.disconnect()
  await Promise.all(observers.map(async (page) => {
    await status(page).getByText(/^Last seen today at \d{1,2}:\d{2} [AP]M$/).waitFor()
    equal(await status(page).locator('.presence-dot').count(), 0)
    await page.locator('.thread-header').getByRole('heading', { name: 'Blake', exact: true }).waitFor()
  }))
  sender.connect()
  await once(sender, 'connect')
  await Promise.all(observers.map((page) => status(page).getByText('Online', { exact: true }).waitFor()))
})
