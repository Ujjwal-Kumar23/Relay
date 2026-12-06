import { randomBytes } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { fixture } from '../test-support/fixture.js'
import { User } from '../src/models/index.js'

test('capture Relay portfolio screenshots with an isolated fictional workspace', { timeout: 60_000 }, async (context) => {
  const directory = fileURLToPath(new URL('../../docs/screenshots/', import.meta.url))
  const frontend = fileURLToPath(new URL('../../client/dist/', import.meta.url))
  const { base, call } = await fixture(context, { frontend })
  const password = randomBytes(24).toString('hex')
  async function request(path, method, body, token) {
    const response = await call(path, { method, body, token })
    if (!response.ok) throw new Error(path + ' returned ' + response.status)
    return response.status === 204 ? undefined : response.json()
  }
  const profile = async (name, slug) => request('/auth/register', 'POST', { name, email: slug + '@relay.example', password })
  const maya = await profile('Maya Chen', 'maya')
  const jordan = await profile('Jordan Rivera', 'jordan')
  const alex = await profile('Alex Morgan', 'alex')
  const asMaya = (path, method, body) => request(path, method, body, maya.token)
  await User.updateOne({ _id: maya.user.id }, { role: 'admin', onboarded: true, statusMessage: 'Available for design reviews' })
  const team = await asMaya('/teams', 'POST', { name: 'Product Studio', description: 'Planning, design and engineering for the spring release.' })
  await asMaya('/teams/' + team._id + '/channels', 'POST', { name: 'General' })
  await asMaya('/teams/' + team._id + '/channels', 'POST', { name: 'Project updates' })
  await asMaya('/teams/' + team._id + '/channels', 'POST', { name: 'Design reviews', private: true })
  const direct = await asMaya('/conversations', 'POST', { members: [jordan.user.id] })
  const group = await asMaya('/conversations', 'POST', { title: 'Release planning', members: [jordan.user.id, alex.user.id] })
  await asMaya('/conversations/' + direct._id + '/preferences', 'PATCH', { pinned: true })
  const messages = '/conversations/' + direct._id + '/messages'
  const note = await request(messages, 'POST', { body: 'The **navigation prototype** is ready for review. I updated the desktop and mobile layouts.' }, jordan.token)
  await asMaya(messages, 'POST', { body: 'Thanks, Jordan. I’ll check the empty states and keyboard navigation this morning.', replyTo: note._id })
  await request(messages, 'POST', { body: 'Review the notes at https://example.com/design?view=desktop&round=2 before the meeting.' }, jordan.token)
  await asMaya('/conversations/' + group._id + '/messages', 'POST', { body: 'The release checklist is ready.' })
  const tomorrow = new Date()
  tomorrow.setDate(tomorrow.getDate() + 1)
  for (const [offset, title] of [[0, 'Design review'], [2, 'Release planning'], [4, 'Studio check-in']]) {
    const start = new Date(tomorrow)
    start.setDate(start.getDate() + offset)
    start.setHours(15, 0, 0, 0)
    await asMaya('/meetings', 'POST', { title, startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 2_700_000).toISOString(), participants: [jordan.user.id] })
  }
  const department = await asMaya('/admin/organization/departments', 'POST', { name: 'Product Design' })
  await asMaya('/admin/organization/members/' + jordan.user.id, 'PUT', { department: department._id })

  await mkdir(directory, { recursive: true })
  const executablePath = process.env.RELAY_TEST_BROWSER
  const browser = await chromium.launch(executablePath ? { executablePath } : { channel: 'msedge' })
  context.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, deviceScaleFactor: 1 })
  async function capture(name) {
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: join(directory, name + '.png'), animations: 'disabled' })
  }
  await page.goto(base + '/login')
  await page.getByRole('heading', { name: 'Sign in', exact: true }).waitFor()
  await capture('sign-in')
  await page.getByLabel('Email', { exact: true }).fill('maya@relay.example')
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.getByRole('heading', { name: 'Chat', exact: true }).waitFor()
  await page.goto(base + '/chat/' + direct._id)
  await page.locator('.message-main p').getByText('navigation prototype', { exact: true }).waitFor()
  await capture('chat')
  await page.goto(base + '/calendar')
  await page.getByRole('link', { name: /Design review/ }).first().waitFor()
  await page.locator('.calendar-day').filter({ has: page.locator('.pill') }).first().click()
  await capture('calendar')
  await page.goto(base + '/admin')
  await page.getByText('jordan@relay.example', { exact: true }).waitFor()
  await capture('administration')
  await page.goto(base + '/chat/' + direct._id)
  await page.getByRole('heading', { name: 'Jordan Rivera' }).waitFor()
  await page.getByRole('button', { name: 'Message actions', exact: true }).last().focus()
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: 'Copy message' }).waitFor()
  await capture('chat-actions')
  await page.keyboard.press('Escape')
  await request('/auth/me', 'PATCH', { theme: 'dark' }, maya.token)
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  await phone.addInitScript((token) => sessionStorage.setItem('relay.session', token), maya.token)
  await phone.goto(base + '/chat/' + direct._id)
  await phone.locator('.workspace[data-theme="dark"]').waitFor()
  await phone.getByRole('heading', { name: 'Jordan Rivera' }).waitFor()
  await phone.getByRole('button', { name: 'Message actions' }).last().waitFor()
  await phone.screenshot({ path: join(directory, 'chat-mobile-dark.png'), animations: 'disabled' })
})
