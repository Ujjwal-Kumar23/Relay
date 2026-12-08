import { equal, ok } from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { fixture } from '../test-support/fixture.js'

const picture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j1cQAAAAASUVORK5CYII=', 'base64')

test('Teams management works across desktop light and mobile dark sessions', { timeout: 75_000 }, async (context) => {
  const frontend = fileURLToPath(new URL('../../client/dist/', import.meta.url))
  const { base, call } = await fixture(context, { frontend })
  async function register(name, theme) {
    const response = await call('/auth/register', { method: 'POST', body: {
      name, email: name.toLowerCase() + '@example.test', password: 'relay-teams-test-password',
    } })
    equal(response.status, 201)
    const { token } = await response.json()
    equal((await call('/auth/me', { method: 'PATCH', token, body: { theme, onboarded: true } })).status, 200)
    return token
  }
  const [ownerToken, memberToken] = await Promise.all([register('Alex', 'light'), register('Jordan', 'dark'), register('Casey', 'light')])
  const browser = await chromium.launch(process.env.RELAY_TEST_BROWSER
    ? { executablePath: process.env.RELAY_TEST_BROWSER } : { channel: 'msedge' })
  context.after(() => browser.close())
  async function open(token, width) {
    const mobile = width < 700
    const page = await browser.newPage({ viewport: { width, height: 844 }, isMobile: mobile, hasTouch: mobile })
    await page.addInitScript((value) => sessionStorage.setItem('relay.session', value), token)
    await page.goto(base + '/teams')
    await page.getByRole('heading', { name: 'Teams' }).waitFor()
    ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    return page
  }
  const owner = await open(ownerToken, 1200)
  const member = await open(memberToken, 390)
  await member.locator('.workspace[data-theme="dark"]').waitFor()
  await owner.getByRole('heading', { name: 'No teams yet' }).waitFor()
  await owner.getByRole('button', { name: 'Create team' }).click()
  const create = owner.getByRole('dialog', { name: 'Create team' })
  await create.getByLabel('Team name', { exact: true }).fill('Product Studio')
  await create.getByLabel('Team picture (optional)').setInputFiles({ name: 'studio.png', mimeType: 'image/png', buffer: picture })
  await create.getByRole('checkbox', { name: /Jordan/ }).check()
  await create.getByRole('button', { name: 'Create team', exact: true }).click()
  await owner.locator('.team-tile img').waitFor()
  const options = owner.getByLabel('Options for Product Studio')
  await options.click()
  await owner.getByRole('button', { name: 'Edit Team' }).click()
  const edit = owner.getByRole('dialog', { name: 'Edit Team' })
  await edit.getByLabel('Description (optional)').fill('Design and development')
  await edit.getByRole('button', { name: 'Save changes' }).click()
  await owner.getByText('Design and development').waitFor()
  await options.click()
  await owner.getByRole('button', { name: 'Add Members' }).click()
  const add = owner.getByRole('dialog', { name: 'Add Members' })
  await add.getByRole('checkbox', { name: /Casey/ }).check()
  await add.getByRole('button', { name: 'Add members', exact: true }).click()
  const roster = owner.getByRole('dialog', { name: 'View Members' })
  await roster.getByText('3 members').waitFor()
  owner.once('dialog', (dialog) => dialog.accept())
  await roster.getByRole('button', { name: 'Remove Casey' }).click()
  await roster.getByText('2 members').waitFor()
  await roster.getByRole('button', { name: 'Close view members' }).click()
  const search = member.getByRole('searchbox', { name: 'Search teams' })
  await member.getByRole('link', { name: 'Product Studio' }).waitFor()
  await search.fill('something else')
  await member.getByRole('heading', { name: 'No matching teams' }).waitFor()
  await search.fill('product')
  await member.getByLabel('Options for Product Studio').click()
  await member.getByRole('button', { name: 'Leave Team' }).waitFor()
  equal(await member.getByRole('button', { name: 'Edit Team' }).count(), 0)
  equal(await member.getByRole('button', { name: 'Delete Team' }).count(), 0)
  await options.click()
  await owner.getByRole('button', { name: 'Delete Team', exact: true }).click()
  const confirm = owner.getByRole('dialog', { name: 'Delete Team' })
  await confirm.getByRole('button', { name: 'Cancel', exact: true }).click()
  await owner.getByRole('heading', { name: 'Product Studio' }).waitFor()
  await options.click()
  await owner.getByRole('button', { name: 'Delete Team', exact: true }).click()
  await confirm.getByRole('button', { name: 'Delete', exact: true }).click()
  await owner.getByRole('heading', { name: 'No teams yet' }).waitFor()
  await member.getByRole('heading', { name: 'No teams yet' }).waitFor()
})
