import { test } from 'node:test'
import { equal, ok } from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { fixture } from '../test-support/fixture.js'
import { Conversation } from '../src/models/index.js'

test('tab titles track routes, metadata, popups and shared unread totals', { timeout: 240000 }, async t => {
  const frontend = fileURLToPath(new URL('../../client/dist/', import.meta.url))
  const { base, call, events } = await fixture(t, { frontend })
  async function request(path, body, token, method = 'POST') {
    const response = await call(path, { method, body, token })
    ok(response.ok, path + ' returned ' + response.status)
    return response.status === 204 ? null : response.json()
  }
  async function register(name) {
    const account = await request('/auth/register', { name, email: name + '@tab.example', password: 'local-title-test-password' })
    await request('/auth/me', { onboarded: true }, account.token, 'PATCH')
    return account
  }
  const owner = await register('Rowan')
  const peer = await register('Mira')
  const members = [peer.user.id]
  const personal = await request('/conversations', { members }, owner.token)
  const group = await request('/conversations', { members, title: 'Design Studio' }, owner.token)
  const channel = await request('/channels', { members, title: 'News' }, owner.token)
  const team = await request('/teams', { name: 'Operations' }, owner.token)
  const meeting = await request('/meetings', { title: 'Launch Review', participants: members,
    startsAt: new Date(Date.now() + 3600000), endsAt: new Date(Date.now() + 7200000) }, owner.token)
  const browser = await chromium.launch({ channel: process.env.RELAY_TITLE_BROWSER || 'msedge', headless: !process.env.RELAY_TITLE_HEADED })
  t.after(() => browser.close())
  const page = await browser.newPage()
  async function title(label, tab = page) {
    const expected = label + ' | Relay'
    await tab.waitForFunction(value => document.title === value, expected, { timeout: 15000 })
      .catch(() => tab.title().then(actual => equal(actual, expected)))
  }
  async function go(path, label) {
    await page.goto(base + path)
    await title(label)
  }
  await go('/register', 'Create account')
  await go('/login', 'Sign in')
  await page.evaluate(token => sessionStorage.setItem('relay.session', token), owner.token)
  for (const section of ['Teams', 'Meetings', 'Activity', 'Calendar', 'Files', 'Settings', 'Search']) {
    await go('/' + section.toLowerCase(), section)
  }
  await page.goto(base + '/unknown-section')
  await page.getByText('Page unavailable', { exact: true }).waitFor()
  equal(await page.title(), 'Relay')
  await go('/', 'Chat')
  const direct = '/chat/' + personal._id
  const room = '/chat/' + group._id
  await go(direct, 'Mira \u00b7 Chat')
  await page.reload()
  await title('Mira \u00b7 Chat')
  await page.getByLabel('Account menu').click()
  await page.locator('.profile-menu a[href="/settings"]').click()
  await page.locator('dialog.settings-window').waitFor()
  equal(await page.title(), 'Mira \u00b7 Chat | Relay')
  await page.keyboard.press('Escape')
  await page.locator('dialog.settings-window').waitFor({ state: 'hidden' })
  await title('Mira \u00b7 Chat')
  await page.locator('a[href="' + room + '"]').first().click()
  await title('Design Studio \u00b7 Group')
  await page.goBack()
  await title('Mira \u00b7 Chat')
  await page.goForward()
  await title('Design Studio \u00b7 Group')
  // Relay has no public group rename endpoint. Exercise its metadata event in the isolated fixture.
  await Conversation.updateOne({ _id: group._id }, { title: 'Design Guild' })
  events.publish([owner.user.id], 'conversation', { id: group._id })
  await title('Design Guild \u00b7 Group')
  await request('/conversations/' + group._id + '/group', undefined, owner.token, 'DELETE')
  await title('Chat')
  await go(room, 'Chat')
  await page.waitForLoadState('networkidle')
  equal(await page.title(), 'Chat | Relay')
  await go('/teams/' + team._id, 'Operations \u00b7 Team')
  await request('/teams/' + team._id, { name: 'Support' }, owner.token, 'PATCH')
  await title('Support \u00b7 Team')
  const teamData = await request('/teams/' + team._id, undefined, owner.token, 'GET')
  const general = teamData.channels.find(item => item.general)
  await go('/chat/' + general.conversation, '#General \u00b7 Channel')
  await go('/chat/' + channel._id, '#News \u00b7 Channel')
  await request('/channels/' + channel._id, { title: 'Updates' }, owner.token, 'PATCH')
  await title('#Updates \u00b7 Channel')
  await go('/meetings/' + meeting._id, 'Launch Review \u00b7 Meeting')
  await go(direct, 'Mira \u00b7 Chat')
  await request('/auth/me', { name: 'Mira Lee' }, peer.token, 'PATCH')
  await title('Mira Lee \u00b7 Chat')
  await go('/activity', 'Activity')
  const second = await browser.newPage()
  await second.goto(base + '/login')
  await second.evaluate(token => sessionStorage.setItem('relay.session', token), owner.token)
  await second.goto(base + '/files')
  await title('Files', second)
  for (const n of [1, 2]) {
    await request('/conversations/' + personal._id + '/messages', { body: 'Message ' + n }, peer.token)
    await title('(' + n + ') Activity')
    await title('(' + n + ') Files', second)
  }
  await page.bringToFront()
  await go(direct, 'Mira Lee \u00b7 Chat')
  await title('Files', second)
  equal(await page.locator('#relay-favicon').getAttribute('href'), '/relay.svg')
  await second.close()
  await page.getByLabel('Account menu').click()
  await page.locator('.profile-menu').getByText('Sign out', { exact: true }).click()
  await page.locator('dialog.decision').getByRole('button', { name: 'Sign out' }).click()
  await title('Sign in')
  await browser.close()
})
