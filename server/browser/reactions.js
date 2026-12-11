import { equal } from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { Conversation, Team } from '../src/models/index.js'
import { fixture } from '../test-support/fixture.js'

test('reaction menus close immediately and reactions stay synchronized on desktop and touch', { timeout: 90_000 }, async (context) => {
  let browser
  context.after(() => browser?.close())
  const frontend = fileURLToPath(new URL('../../client/dist/', import.meta.url))
  const { base, call } = await fixture(context, { frontend })
  async function register(name) {
    const response = await call('/auth/register', { method: 'POST',
      body: { name, email: name.toLowerCase() + '@example.test', password: 'browser-test-password' } })
    equal(response.status, 201)
    const account = await response.json()
    const updated = await call('/auth/me', { method: 'PATCH', token: account.token, body: { onboarded: true } })
    equal(updated.status, 200)
    return account
  }
  const [sender, recipient] = await Promise.all([register('Sender'), register('Recipient')])
  async function post(path, body) {
    const response = await call(path, { method: 'POST', token: sender.token, body })
    equal(response.status, 201)
    return response.json()
  }
  const direct = await post('/conversations', { members: [recipient.user.id] })
  const group = await post('/conversations', { title: 'Reaction group', members: [recipient.user.id] })
  const independent = await post('/channels', { title: 'Independent reactions', members: [recipient.user.id] })
  const team = await post('/teams', { name: 'Reaction team' })
  await Team.updateOne({ _id: team._id }, { $push: { members: { user: recipient.user.id, role: 'member' } } })
  const channel = await post('/teams/' + team._id + '/channels', { name: 'Reaction channel' })
  const room = await Conversation.findOne({ channel: channel._id })

  browser = await chromium.launch(process.env.RELAY_TEST_BROWSER
    ? { executablePath: process.env.RELAY_TEST_BROWSER } : { channel: 'msedge' })
  const desktop = await browser.newPage({ viewport: { width: 1360, height: 900 } })
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  await desktop.addInitScript((token) => sessionStorage.setItem('relay.session', token), sender.token)
  await mobile.addInitScript((token) => sessionStorage.setItem('relay.session', token), recipient.token)
  const picker = (page) => page.getByRole('group', { name: 'Reactions', exact: true })
  const tools = (row) => row.locator('.message-tools')
  const badge = (row) => row.getByRole('button', { name: /View reactions/ })
  const rowFor = (page, body) => page.locator('.message').filter({ hasText: body })

  async function openConversation(conversation, body) {
    await post('/conversations/' + conversation + '/messages', { body })
    await Promise.all([desktop, mobile].map(async (page) => {
      await page.goto(base + '/chat/' + conversation)
      await rowFor(page, body).waitFor()
    }))
    return [rowFor(desktop, body), rowFor(mobile, body)]
  }

  async function checkDismissed(page, row) {
    await picker(page).waitFor({ state: 'detached' })
    equal(await row.getAttribute('data-reaction-dismissed'), 'true')
    equal(await tools(row).evaluate((el) => getComputedStyle(el).opacity), '0')
    equal(await row.evaluate((el) => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)')
  }

  const [directDesktop, directMobile] = await openConversation(direct._id, 'Personal chat reaction')
  await directDesktop.hover()
  const quick = directDesktop.getByRole('button', { name: 'React 👍', exact: true })
  let releaseReaction
  const release = new Promise((resolve) => { releaseReaction = resolve })
  await desktop.route('**/api/conversations/' + direct._id + '/messages/*', async (route) => {
    await release
    await route.continue()
  }, { times: 1 })
  await quick.click()
  try {
    await checkDismissed(desktop, directDesktop)
  } finally {
    releaseReaction()
  }
  await badge(directMobile).waitFor()
  await directDesktop.locator('.message-main p').hover()
  await checkDismissed(desktop, directDesktop)
  await desktop.locator('.thread-header').hover()
  equal(await tools(directDesktop).evaluate((el) => getComputedStyle(el).opacity), '0')
  await directDesktop.hover()
  equal(await tools(directDesktop).evaluate((el) => getComputedStyle(el).opacity), '1')
  await directDesktop.getByRole('button', { name: 'Choose reaction' }).click()
  await picker(desktop).getByRole('button', { name: 'React 👏', exact: true }).click()
  await checkDismissed(desktop, directDesktop)
  await directMobile.getByRole('button', { name: 'View reactions, 2 reactions' }).waitFor()
  await badge(directDesktop).click()
  const roster = desktop.getByRole('dialog', { name: 'Message reactions' })
  await roster.getByRole('button', { name: 'Remove your 👏 reaction' }).click()
  await roster.waitFor({ state: 'detached' })
  await checkDismissed(desktop, directDesktop)
  await directMobile.getByRole('button', { name: 'View reactions, 1 reaction' }).waitFor()

  for (const [conversation, label] of [[group._id, 'Group'], [room.id, 'Team channel'], [independent._id, 'Independent channel']]) {
    const [senderRow, recipientRow] = await openConversation(conversation, label + ' reaction check')
    const choose = recipientRow.getByRole('button', { name: 'Choose reaction' })
    await choose.tap()
    await picker(mobile).getByRole('button', { name: 'React ❤️', exact: true }).tap()
    await checkDismissed(mobile, recipientRow)
    await badge(senderRow).waitFor()
    await recipientRow.locator('.message-main p').tap()
    await choose.tap()
    await picker(mobile).getByRole('button', { name: 'React ❤️', exact: true }).tap()
    await checkDismissed(mobile, recipientRow)
    await badge(senderRow).waitFor({ state: 'detached' })
  }
})
