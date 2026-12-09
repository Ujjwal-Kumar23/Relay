import { equal, ok } from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { fixture } from '../test-support/fixture.js'

test('Team and independent channel columns work on desktop and stack on mobile', { timeout: 75_000 }, async (context) => {
  const frontend = fileURLToPath(new URL('../../client/dist/', import.meta.url))
  const { base, call } = await fixture(context, { frontend })
  async function register(name, theme) {
    const response = await call('/auth/register', { method: 'POST', body: {
      name, email: name.toLowerCase() + '@example.test', password: 'channel-browser-test',
    } })
    equal(response.status, 201)
    const { token } = await response.json()
    equal((await call('/auth/me', { method: 'PATCH', token, body: { theme, onboarded: true } })).status, 200)
    return token
  }
  const [ownerToken, memberToken] = await Promise.all([register('Alex', 'dark'), register('Jordan', 'light')])
  const team = await call('/teams', { token: ownerToken, method: 'POST', body: { name: 'Engineering' } })
  equal(team.status, 201)
  const browser = await chromium.launch(process.env.RELAY_TEST_BROWSER
    ? { executablePath: process.env.RELAY_TEST_BROWSER } : { channel: 'msedge' })
  context.after(() => browser.close())
  async function open(token, width) {
    const mobile = width < 700
    const page = await browser.newPage({ viewport: { width, height: 844 }, isMobile: mobile, hasTouch: mobile })
    await page.addInitScript((value) => sessionStorage.setItem('relay.session', value), token)
    await page.goto(base + '/teams')
    await page.getByRole('heading', { name: 'Your Channels' }).waitFor()
    ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    return page
  }
  const owner = await open(ownerToken, 1200)
  const member = await open(memberToken, 390)
  const teams = await owner.getByRole('region', { name: 'Teams', exact: true }).boundingBox()
  const channels = await owner.getByRole('region', { name: 'Your Channels', exact: true }).boundingBox()
  ok(teams.x + teams.width < channels.x)
  equal(teams.y, channels.y)
  ok(Math.abs(teams.width - channels.width) <= 1)
  const mobileTeams = await member.getByRole('region', { name: 'Teams', exact: true }).boundingBox()
  const mobileChannels = await member.getByRole('region', { name: 'Your Channels', exact: true }).boundingBox()
  ok(mobileChannels.y >= mobileTeams.y + mobileTeams.height)
  equal(mobileTeams.x, mobileChannels.x)
  await owner.getByRole('button', { name: 'Create Channel', exact: true }).click()
  const create = owner.getByRole('dialog', { name: 'Create Channel', exact: true })
  await create.getByLabel('Channel name', { exact: true }).fill('Project Sync')
  await create.getByLabel('Description (optional)').fill('Shared workspace')
  await create.getByRole('checkbox', { name: /Jordan/ }).check()
  await create.getByRole('button', { name: 'Create Channel', exact: true }).click()
  await member.getByRole('link', { name: 'Project Sync', exact: true }).waitFor()
  await member.getByRole('heading', { name: 'No teams yet', exact: true }).waitFor()
  await owner.getByRole('button', { name: '2 members', exact: true }).click()
  const roster = owner.getByRole('dialog', { name: 'View Members' })
  await roster.getByText('Jordan', { exact: true }).waitFor()
  await roster.getByRole('button', { name: 'Close view members' }).click()
  await member.getByLabel('Options for channel Project Sync').tap()
  await member.getByRole('button', { name: 'Leave Channel', exact: true }).waitFor()
  equal(await member.getByRole('button', { name: 'Delete Channel', exact: true }).count(), 0)
  await member.getByLabel('Options for channel Project Sync').tap()
  await owner.getByRole('link', { name: 'Project Sync', exact: true }).click()
  await owner.getByLabel('Message', { exact: true }).fill('Channel message across teams')
  await owner.getByRole('button', { name: 'Send message' }).click()
  await member.getByLabel('1 unread', { exact: true }).last().waitFor()
  await member.getByRole('link', { name: 'Project Sync', exact: true }).tap()
  await member.locator('.message-list').getByText('Channel message across teams', { exact: true }).waitFor()
  await owner.locator('.thread-header').getByRole('link', { name: 'Your Channels' }).click()
  await owner.getByLabel('Options for channel Project Sync').click()
  await owner.getByRole('button', { name: 'Delete Channel', exact: true }).click()
  const deletion = owner.getByRole('dialog', { name: 'Delete Channel', exact: true })
  await deletion.getByRole('button', { name: 'Cancel', exact: true }).click()
  await owner.getByLabel('Options for channel Project Sync').click()
  await owner.getByRole('button', { name: 'Delete Channel', exact: true }).click()
  await deletion.getByRole('button', { name: 'Delete', exact: true }).click()
  await owner.getByRole('link', { name: 'Project Sync', exact: true }).waitFor({ state: 'detached' })
  await member.waitForURL(base + '/')
  await owner.getByRole('link', { name: 'Engineering', exact: true }).waitFor()
})
