import { test } from 'node:test'
import { equal } from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { fixture } from '../test-support/fixture.js'

test('notification clicks select the most recent matching Relay session without a cached view', { timeout: 150000 }, async t => {
  const frontend = fileURLToPath(new URL('../../client/dist/', import.meta.url))
  const { base, call } = await fixture(t, { frontend })
  async function create(path, body, token) {
    const response = await call(path, { method: 'POST', body, token })
    equal(response.status, 201, path)
    return response.json()
  }
  async function register(name) {
    const account = await create('/auth/register', { name, email: name + '@click.example', password: 'local-notification-tests' })
    await call('/auth/me', { token: account.token, method: 'PATCH', body: { onboarded: true } })
    return account
  }
  const reader = await register('Reader')
  const sender = await register('Sender')
  const members = [reader.user.id]
  const chats = [
    await create('/conversations', { members }, sender.token),
    await create('/conversations', { members, title: 'Group' }, sender.token),
    await create('/channels', { members, title: 'Channel' }, sender.token),
  ]
  const channel = process.env.RELAY_CLICK_BROWSER
  const browser = await chromium.launch({ channel: channel || 'msedge' })
  t.after(() => browser.close())
  const context = await browser.newContext({ permissions: ['notifications'] })
  async function open(account) {
    const page = await context.newPage()
    await page.goto(base + '/login')
    await page.evaluate(token => sessionStorage.setItem('relay.session', token), account.token)
    await page.goto(base + '/activity')
    await page.locator('#workspace-rail').waitFor()
    return page
  }
  const older = await open(reader)
  const target = await open(reader)
  const other = await open(sender)
  await target.bringToFront()
  await other.bringToFront()
  await other.evaluate(async () => {
    await navigator.serviceWorker.register('/notification-worker.js')
    await navigator.serviceWorker.ready
  })
  const worker = context.serviceWorkers()[0]
  const route = (path, message, repeats = 1) => worker.evaluate(async ({ data, tag, repeats }) => {
    const pending = []
    for (let i = 0; i < repeats; i++) {
      const click = new Event('notificationclick')
      click.notification = { data, tag, close() {} }
      click.waitUntil = promise => pending.push(promise)
      globalThis.dispatchEvent(click)
    }
    await Promise.all(pending)
  }, { data: { path, account: reader.user.id }, tag: message && 'message-' + message, repeats })
  for (const chat of chats) {
    const path = '/chat/' + chat._id
    const message = await create('/conversations/' + chat._id + '/messages', { body: 'Click target' }, sender.token)
    await route(path, message._id)
    await target.waitForURL(base + path)
    await target.locator('[data-message-id="' + message._id + '"]').waitFor()
    const label = chat === chats[0] ? 'Sender \u00b7 Chat' : chat === chats[1] ? 'Group \u00b7 Group' : '#Channel \u00b7 Channel'
    await target.waitForFunction(text => document.title.endsWith(text + ' | Relay'), label)
    equal(context.pages().length, 3)
    equal(older.url(), base + '/activity')
    equal(other.url(), base + '/activity')
    await other.bringToFront()
  }
  const direct = '/chat/' + chats[0]._id
  await route(direct, 'ffffffffffffffffffffffff')
  await target.getByText('This message is no longer available.').waitFor()
  await route('/chat/ffffffffffffffffffffffff')
  await target.waitForURL(base + '/activity')
  await target.bringToFront()
  await target.evaluate(() => sessionStorage.setItem('relay.session', 'expired'))
  await route(direct)
  await target.waitForURL(base + '/login')
  await older.waitForURL(base + direct)
  equal(context.pages().length, 3)
  await older.close()
  await worker.evaluate(() => {
    globalThis.opened = []
    globalThis.clients.openWindow = async path => { globalThis.opened.push(path) }
  })
  await route('https://example.invalid/')
  await route('//example.invalid/')
  await route(direct, undefined, 3)
  equal(await worker.evaluate(() => globalThis.opened.join()), direct)
  await browser.close()
})
