import { equal } from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { nameTaken } from '../../shared/user-name.mjs'
import { fixture } from '../test-support/fixture.js'

test('name feedback and submission gating work on desktop and mobile', { timeout: 60_000 }, async (context) => {
  let browser
  context.after(() => browser?.close())
  const frontend = fileURLToPath(new URL('../../client/dist/', import.meta.url))
  const { base, call } = await fixture(context, { frontend })
  const password = 'browser-test-password'
  const register = (name, email) => call('/auth/register', { method: 'POST', body: { name, email, password } })
  const occupied = await register('First User', 'first@example.test')
  equal(occupied.status, 201)
  browser = await chromium.launch(process.env.RELAY_TEST_BROWSER
    ? { executablePath: process.env.RELAY_TEST_BROWSER } : { channel: 'msedge' })
  const desktop = await browser.newPage({ viewport: { width: 1360, height: 900 } })
  await desktop.goto(base + '/register')
  const name = desktop.getByLabel('Name', { exact: true })
  const submit = desktop.getByRole('button', { name: 'Create account', exact: true })
  await name.fill('  fIRst   USER ')
  await desktop.getByText(nameTaken, { exact: true }).waitFor()
  equal(await submit.isDisabled(), true)
  await name.fill('  Second   User  ')
  equal(await submit.isDisabled(), true)
  await desktop.getByText('Name is available', { exact: true }).waitFor()
  equal(await submit.isEnabled(), true)
  await desktop.getByLabel('Email', { exact: true }).fill('second@example.test')
  await desktop.getByLabel('Password', { exact: true }).fill(password)

  // Another signup can claim an available name before the form is submitted.
  equal((await register('second user', 'winner@example.test')).status, 201)
  await submit.click()
  await desktop.getByText(nameTaken, { exact: true }).waitFor()
  equal(await submit.isDisabled(), true)
  await name.fill('  Third   User ')
  await desktop.getByText('Name is available', { exact: true }).waitFor()
  await submit.click()
  await desktop.getByRole('heading', { name: 'Chat', exact: true }).waitFor()

  const authenticated = await call('/auth/login', { method: 'POST', body: { email: 'second@example.test', password } })
  equal(authenticated.status, 200)
  const { token, user } = await authenticated.json()
  equal(user.name, 'Third User')
  const updated = await call('/auth/me', { method: 'PATCH', token, body: { theme: 'dark', onboarded: true } })
  equal(updated.status, 200)

  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  await mobile.addInitScript((session) => sessionStorage.setItem('relay.session', session), token)
  await mobile.goto(base + '/settings#profile')
  const profileName = mobile.getByLabel('Display name', { exact: true })
  const save = mobile.getByRole('button', { name: 'Save Changes' })
  equal(await profileName.inputValue(), 'Third User')
  equal(await save.isDisabled(), true)
  await profileName.fill('first   user')
  await mobile.getByText(nameTaken, { exact: true }).waitFor()
  equal(await save.isDisabled(), true)
  await profileName.fill('  Third    Updated ')
  await mobile.getByText('Name is available', { exact: true }).waitFor()
  await save.click()
  await mobile.getByText('Preferences saved', { exact: true }).waitFor()
  await mobile.goto(base + '/settings#profile')
  equal(await profileName.inputValue(), 'Third Updated')
})
