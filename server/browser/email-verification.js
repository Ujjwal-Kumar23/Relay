import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { fixture } from '../test-support/fixture.js'
import { createRegistrationVerification } from '../src/services/registration-verification.js'

test('OTP entry, paste, resend, and email correction on desktop and mobile', { timeout: 90_000 }, async (context) => {
  let now = Date.now()
  const messages = new Map()
  const verification = createRegistrationVerification({
    secret: 'browser-only-verification-secret', clock: () => now, send: (email, code) => messages.set(email, code),
  })
  const frontend = fileURLToPath(new URL('../../client/dist/', import.meta.url))
  const { base } = await fixture(context, { frontend, verification })
  const browser = await chromium.launch(process.env.RELAY_TEST_BROWSER
    ? { executablePath: process.env.RELAY_TEST_BROWSER } : { channel: 'msedge' })
  context.after(() => browser.close())
  for (const [device, viewport] of Object.entries({ desktop: { width: 1360, height: 900 }, mobile: { width: 375, height: 780 } })) {
    const page = await browser.newPage({ viewport, isMobile: device === 'mobile', hasTouch: device === 'mobile' })
    await page.goto(base + '/register')
    const enterRegistration = async (email) => {
      await page.getByLabel('Email', { exact: true }).fill(email)
      await page.getByLabel('Password', { exact: true }).fill('browser-test-password')
      await page.getByRole('button', { name: 'Create account', exact: true }).click()
      await page.getByRole('heading', { name: 'Verify your email' }).waitFor()
    }
    await page.getByLabel('Name', { exact: true }).fill('Email test ' + device)
    await enterRegistration(device + '-typo@example.test')
    const input = page.getByLabel('Verification code')
    assert.equal(await input.getAttribute('autocomplete'), 'one-time-code')
    assert.equal(await input.getAttribute('inputmode'), 'numeric')
    assert.equal(await page.getByRole('button', { name: /Resend in/ }).isDisabled(), true)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
    await page.getByRole('button', { name: 'Edit email' }).click()
    assert.equal(await page.getByLabel('Email', { exact: true }).inputValue(), device + '-typo@example.test')
    assert.equal(await page.getByLabel('Password', { exact: true }).inputValue(), '')
    const email = device + '@example.test'
    await enterRegistration(email)
    now += 60_000
    await page.clock.setFixedTime(new Date(now))
    await page.getByRole('button', { name: 'Resend code' }).click()
    await page.getByText('A new code was sent.').waitFor()
    const code = messages.get(email)
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.evaluate((value) => navigator.clipboard.writeText(value), code.slice(0, 3) + ' ' + code.slice(3))
    await input.focus()
    await input.press('Control+v')
    assert.equal(await input.inputValue(), code)
    await page.getByRole('button', { name: 'Verify and create account' }).click()
    await page.getByRole('heading', { name: 'Chat', exact: true }).waitFor()
    await page.close()
  }
})
