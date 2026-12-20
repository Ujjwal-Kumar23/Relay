import { test } from 'node:test'
import { equal, ok } from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { fixture } from '../test-support/fixture.js'

test('cold startup retries readiness only, never replays login, and cancels on navigation', { timeout: 120000 }, async t => {
  const frontend = fileURLToPath(new URL('../../client/dist/', import.meta.url))
  const { base, call } = await fixture(t, { frontend })
  const account = { name: 'Alex', email: 'alex@example.test', password: 'local-only-test' }
  equal((await call('/auth/register', { method: 'POST', body: account })).status, 201)
  const browser = await chromium.launch({ channel: 'msedge' })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true })
  let probes = 0
  let posts = 0
  let phase = 'cancel'
  await page.route('**/api/ready', async route => {
    equal(route.request().method(), 'GET')
    equal(route.request().headers().authorization, undefined)
    probes++
    if (phase === 'cancel') return route.fulfill({ status: 502, body: 'Bad Gateway' })
    if (probes === 1) return route.abort('failed')
    if (probes === 2) return route.fulfill({ status: 503, json: { status: 'unavailable' } })
    if (probes === 3) return route.fulfill({ status: 200, contentType: 'text/html', body: 'Starting' })
    return route.continue()
  })
  await page.route('**/api/auth/login', async route => {
    posts++
    if (phase === 'dropped') return route.abort('failed')
    return route.continue()
  })
  const fill = async () => {
    await page.locator('input[type=email]').fill(account.email)
    await page.getByLabel('Password', { exact: true }).fill(account.password)
    await page.locator('form').evaluate(el => { el.requestSubmit(); el.requestSubmit() })
  }
  await page.goto(base + '/login')
  await page.locator('#startup-splash').waitFor({ state: 'hidden' })
  await fill()
  await page.getByText(/The server may be starting/).waitFor()
  await page.getByText('Forgot password?').click()
  await page.getByText('Back to sign in').waitFor()
  const before = probes
  await page.waitForTimeout(2200)
  equal(probes, before)
  equal(posts, 0)
  phase = 'dropped'
  probes = 0
  await page.getByText('Back to sign in').click()
  await fill()
  await page.getByText(/The server may be starting/).waitFor()
  equal(posts, 0)
  ok(await page.locator('form button.primary').isDisabled())
  await page.getByText(/could not confirm sign-in/).waitFor()
  await page.waitForTimeout(1200)
  equal(posts, 1)
  equal(probes, 4)
  phase = 'success'
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.locator('.workspace').waitFor()
  equal(posts, 2)
  await page.reload()
  await page.locator('.workspace').waitFor()
  equal(posts, 2)
})
