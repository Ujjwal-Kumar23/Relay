import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { Meeting } from '../src/models/index.js'
import { fixture } from '../test-support/fixture.js'

test('Meeting Hub shows live meeting data and preserves instant, scheduled, and link entry', { timeout: 95_000 }, async (context) => {
  const frontend = fileURLToPath(new URL('../../client/dist/', import.meta.url))
  const { base, call } = await fixture(context, { frontend })
  async function register(name, theme) {
    const response = await call('/auth/register', { method: 'POST', body: {
      email: name.toLowerCase().replaceAll(' ', '.') + '@example.test', name, password: 'meeting-hub-browser-test',
    } })
    assert.equal(response.status, 201)
    const account = await response.json()
    const profile = await call('/auth/me', { method: 'PATCH', token: account.token, body: { theme, onboarded: true } })
    assert.equal(profile.status, 200)
    return account
  }
  const [alex, blake] = await Promise.all([register('Alex Chen', 'light'), register('Blake Rivera', 'dark')])
  const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j1cQAAAAASUVORK5CYII=', 'base64')
  assert.equal((await call('/auth/me/avatar', {
    method: 'PUT', token: blake.token, body: new Blob([pixel], { type: 'image/png' }),
  })).status, 200)
  const now = Date.now()
  const iso = (offset) => new Date(now + offset).toISOString()
  async function schedule(title, starts, ends) {
    const response = await call('/meetings', { method: 'POST', token: alex.token, body: {
      title, startsAt: iso(starts), endsAt: iso(ends), participants: [blake.user.id], lobby: true,
    } })
    assert.equal(response.status, 201)
    return response.json()
  }
  const review = await schedule('Product review', 2 * 60_000, 50 * 60_000)
  await schedule('Design planning', 86_400_000, 90_000_000)
  const retro = await schedule('Team retrospective', 60_000, 40 * 60_000)
  await Meeting.updateOne({ _id: retro._id }, { startsAt: iso(-90 * 60_000), endsAt: iso(-60 * 60_000) })

  const browser = await chromium.launch(process.env.RELAY_TEST_BROWSER
    ? { executablePath: process.env.RELAY_TEST_BROWSER } : { channel: 'msedge' })
  context.after(() => browser.close())
  async function open(account, width, reducedMotion) {
    const mobile = width < 600
    const page = await browser.newPage({ viewport: { width, height: 900 }, isMobile: mobile, hasTouch: mobile, reducedMotion })
    await page.addInitScript((token) => sessionStorage.setItem('relay.session', token), account.token)
    await page.goto(base + '/meetings')
    await page.getByRole('heading', { name: 'Meetings', exact: true }).waitFor()
    // The app renders behind the startup splash before it accepts keyboard input.
    await page.locator('#root:not([inert])').waitFor()
    return page
  }
  const desktop = await open(alex, 1440, 'no-preference')
  const mobile = await open(blake, 390, 'no-preference')
  for (const [page, theme] of [[desktop, 'light'], [mobile, 'dark']]) {
    assert.equal(await page.locator('.workspace').getAttribute('data-theme'), theme)
    const hero = page.locator('.meeting-hub-hero')
    const callButton = await hero.getByRole('button', { name: 'Meet now' }).boundingBox()
    const camera = await hero.locator('.meeting-camera').boundingBox()
    assert.ok(callButton.x + callButton.width < camera.x || callButton.y + callButton.height < camera.y)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    const durations = await hero.locator('.meeting-camera, .meeting-orbit-track, .meeting-reflection, .meeting-art-glow, .meeting-sparkle')
      .evaluateAll((elements) => elements.map((element) => getComputedStyle(element).animationDuration).sort())
    assert.deepEqual(durations, ['12s', '18s', '5s', '5s', '7s', '7s', '7s'])
    const cards = page.locator('.meeting-hub-action')
    const [first, second] = await cards.evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().width))
    assert.ok(Math.abs(first - second) < 1)
  }
  await desktop.getByRole('link', { name: 'Join Product review' }).waitFor()
  await desktop.getByRole('link', { name: 'Details for Design planning' }).waitFor()
  const reviewCard = desktop.getByRole('listitem').filter({ has: desktop.getByRole('heading', { name: 'Product review', exact: true }) })
  await reviewCard.locator('.meeting-hub-avatars .avatar img').waitFor()
  assert.match(await reviewCard.locator('.meeting-hub-avatars').innerText(), /AC/)
  const upcoming = desktop.getByRole('tab', { name: 'Upcoming' })
  await upcoming.focus()
  await upcoming.press('ArrowRight')
  assert.equal(await desktop.getByRole('tab', { name: 'Past' }).getAttribute('aria-selected'), 'true')
  await desktop.getByRole('link', { name: 'Details for Team retrospective' }).click()
  await desktop.getByRole('heading', { name: 'Team retrospective' }).waitFor()
  await desktop.getByText('This meeting is outside its join window.').waitFor()
  await desktop.getByRole('link', { name: 'All meetings' }).click()

  await desktop.getByRole('link', { name: /Schedule meeting/ }).click()
  await desktop.getByRole('heading', { name: 'Calendar', exact: true }).waitFor()
  await desktop.getByRole('button', { name: 'Schedule meeting' }).click()
  await desktop.getByLabel('Starts', { exact: true }).waitFor()
  await desktop.goto(base + '/meetings')
  await desktop.getByRole('button', { name: 'Meet now' }).click()
  const instant = desktop.getByRole('dialog', { name: 'Start a call' })
  await instant.getByLabel('Title', { exact: true }).fill('Quick audio check')
  await instant.getByLabel('Call type').selectOption('audio')
  await instant.getByLabel('Require organizer admission').check()
  await instant.getByRole('button', { name: 'Start call' }).click()
  await desktop.getByRole('heading', { name: 'Quick audio check' }).waitFor()
  await desktop.getByRole('button', { name: 'Join audio call' }).waitFor()
  const created = await Meeting.findOne({ title: 'Quick audio check' })
  assert.equal(created.lobby, true)
  assert.equal(created.video, false)

  await mobile.getByRole('button', { name: /Join with a link/ }).tap()
  const join = mobile.getByRole('dialog', { name: 'Join with a link' })
  await join.getByLabel('Meeting link').fill('https://example.test/not-a-meeting')
  await join.getByRole('button', { name: 'Join meeting' }).tap()
  await join.getByRole('alert').waitFor()
  await join.getByLabel('Meeting link').fill(base + '/meetings/' + review._id)
  await join.getByRole('button', { name: 'Join meeting' }).tap()
  await mobile.getByRole('heading', { name: 'Product review' }).waitFor()
  await mobile.getByRole('button', { name: 'Join video call' }).waitFor()

  const empty = await register('Casey Brooks', 'dark')
  const tablet = await open(empty, 820, 'reduce')
  await tablet.getByText('No upcoming meetings', { exact: true }).waitFor()
  await tablet.getByRole('tab', { name: 'Past' }).click()
  await tablet.getByText('No past meetings', { exact: true }).waitFor()
  assert.equal(await tablet.locator('.meeting-camera').evaluate((element) => getComputedStyle(element).animationName), 'none')
})
