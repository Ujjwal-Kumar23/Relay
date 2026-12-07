import { equal, ok } from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { fixture } from '../test-support/fixture.js'

test('startup shows one centered 2.5-second splash while the app initializes', { timeout: 40_000 }, async (context) => {
  const frontend = fileURLToPath(new URL('../../client/dist/', import.meta.url))
  const { base, call } = await fixture(context, { frontend })
  const registration = await call('/auth/register', { method: 'POST',
    body: { name: 'Startup QA', email: 'startup@example.test', password: 'startup-test-password' } })
  equal(registration.status, 201)
  const { token } = await registration.json()
  const profile = await call('/auth/me', { method: 'PATCH', token, body: { theme: 'dark', onboarded: true } })
  equal(profile.status, 200)

  const browser = await chromium.launch(process.env.RELAY_TEST_BROWSER
    ? { executablePath: process.env.RELAY_TEST_BROWSER } : { channel: 'msedge' })
  context.after(() => browser.close())
  const desktop = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await desktop.addInitScript(() => {
    document.addEventListener('animationend', (event) => {
      if (event.animationName === 'startup-exit') window.relayStartupElapsed = event.elapsedTime
    }, true)
  })

  async function checkSplash(page, size) {
    const splash = page.locator('#startup-splash')
    await splash.waitFor()
    const logo = await splash.locator('.startup-mark').boundingBox()
    equal(logo.width, 65)
    equal(logo.height, 65)
    ok(Math.abs(logo.x + logo.width / 2 - size.width / 2) <= 1)
    ok(Math.abs(logo.y + logo.height / 2 - size.height / 2) <= 1)
    equal(await splash.innerText(), '')
    equal(await page.locator('#root').evaluate((root) => root.inert), true)
    equal(await splash.evaluate((element) => getComputedStyle(element).animationDuration), '2.5s')
    return splash
  }

  await desktop.goto(base, { waitUntil: 'commit' })
  const first = await checkSplash(desktop, { width: 1440, height: 900 })
  const shapes = await first.locator('svg').evaluate(async (svg) => {
    const source = new DOMParser().parseFromString(await fetch('/relay.svg').then((response) => response.text()), 'image/svg+xml')
    const attributes = (root) => [...root.querySelectorAll('rect,path')].map((node) =>
      [...node.attributes].map(({ name, value }) => [name, value]))
    return JSON.stringify(attributes(svg)) === JSON.stringify(attributes(source))
  })
  equal(shapes, true)
  const phases = await first.evaluate((splash) => splash.getAnimations({ subtree: true }).map((animation) => {
    const { delay, duration, iterations } = animation.effect.getTiming()
    return [animation.animationName, delay, duration, iterations]
  }))
  for (const [name, delay, duration] of [
    ['startup-assemble', 0, 1100], ['startup-settle', 0, 1500], ['startup-shine', 1500, 500],
    ['startup-ripple', 1500, 500], ['startup-ripple', 1640, 360], ['startup-exit', 0, 2500],
  ]) {
    ok(phases.some(([key, start, length, iterations]) =>
      key === name && Math.abs(start - delay) < .1 && Math.abs(length - duration) < .1 && iterations === 1), name + ' has the expected timing')
  }
  await first.waitFor({ state: 'detached' })
  equal(await desktop.evaluate(() => window.relayStartupElapsed), 2.5)
  await desktop.getByRole('heading', { name: 'Sign in', exact: true }).waitFor()
  equal(await desktop.locator('#root').evaluate((root) => root.inert), false)
  await desktop.reload({ waitUntil: 'commit' })
  await desktop.locator('#startup-splash').waitFor()
  await desktop.getByRole('heading', { name: 'Sign in', exact: true }).waitFor()

  const mobile = await browser.newPage({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce', colorScheme: 'dark',
  })
  await mobile.addInitScript((session) => sessionStorage.setItem('relay.session', session), token)
  let release
  const responseReady = new Promise((resolve) => { release = resolve })
  let identify
  const profileStarted = new Promise((resolve) => { identify = resolve })
  await mobile.route((url) => url.pathname === '/api/auth/me', async (route) => {
    identify()
    await responseReady
    await route.continue()
  })
  await mobile.goto(base + '/teams', { waitUntil: 'commit' })
  const splash = await checkSplash(mobile, { width: 390, height: 844 })
  try {
    await profileStarted
    ok(await splash.isVisible(), 'Authentication request starts during the splash')
    equal(await splash.locator('.startup-logo').evaluate((element) => getComputedStyle(element).animationName), 'none')
    await splash.waitFor({ state: 'detached' })
    await mobile.getByRole('status', { name: 'Signing in', exact: true }).waitFor()
  } finally { release() }

  await mobile.getByRole('heading', { name: 'Teams', exact: true }).waitFor()
  await mobile.locator('.workspace[data-theme="dark"]').waitFor()
  await mobile.getByLabel('Open navigation').click()
  await mobile.getByRole('link', { name: 'Chat', exact: true }).click()
  await mobile.getByRole('heading', { name: 'Chat', exact: true }).waitFor()
  equal(await splash.count(), 0)
})
