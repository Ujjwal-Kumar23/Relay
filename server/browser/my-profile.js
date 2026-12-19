import { test } from 'node:test'
import { equal, ok } from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { fixture } from '../test-support/fixture.js'

test('My Profile preserves the thread, validates edits and syncs photos and timed status', { timeout: 240000 }, async t => {
  const frontend = fileURLToPath(new URL('../../client/dist/', import.meta.url))
  const { base, call } = await fixture(t, { frontend })
  const credentials = { email: 'maya@example.test', password: 'test-only-pass-8294' }
  const register = async body => (await call('/auth/register', { method: 'POST', body })).json()
  const { token } = await register({ ...credentials, name: 'Maya Chen' })
  const peer = await register({ ...credentials, name: 'Alex Morgan', email: 'alex@example.test' })
  const patch = async body => (await call('/auth/me', { method: 'PATCH', token, body })).json()
  const initial = await patch({ onboarded: true, status: 'Busy', workLocation: 'Remote',
    statusMessage: 'Reviewing the new designs', statusMessageDuration: 'hour', theme: 'light' })
  const post = async (path, body) => (await call(path, { method: 'POST', token, body })).json()
  const chat = await post('/conversations', { members: [peer.user.id] })
  const route = base + '/chat/' + chat._id
  await post('/conversations/' + chat._id + '/messages', { body: 'Design notes\n'.repeat(60) })
  const browser = await chromium.launch({ channel: process.env.PROFILE_BROWSER || 'msedge' })
  t.after(() => browser.close())
  const login = async () => (await call('/auth/login', { method: 'POST', body: credentials })).json()
  async function open(key, width) {
    const page = await browser.newPage({ viewport: { width, height: 820 }, isMobile: width < 600, hasTouch: width < 600 })
    page.setDefaultTimeout(18000)
    await page.addInitScript(value => sessionStorage.setItem('relay.session', value), key)
    await page.goto(route)
    await page.locator('#startup-splash').waitFor({ state: 'hidden' })
    return page
  }
  const other = await open((await login()).token, 1200)
  for (const [theme, width] of [['light', 1280], ['dark', 390], ['dark', 1280], ['light', 390]]) {
    await patch({ theme })
    const page = await open(token, width)
    const editor = page.getByLabel('Message', { exact: true })
    await editor.fill('Unsent draft')
    const list = page.locator('.message-list')
    const scroll = await list.evaluate(el => { el.scrollTop = 45; return el.scrollTop })
    const menu = page.getByLabel('Account menu')
    const dialog = page.locator('dialog.my-profile')
    const button = name => dialog.getByRole('button', { name, exact: true })
    const shot = async mode => {
      if (process.env.PROFILE_SHOTS) await page.screenshot({ path: process.env.PROFILE_SHOTS + '/' + theme + '-' + width + '-' + mode + '.png' })
    }
    const show = async () => {
      await menu.click()
      await page.locator('.profile-menu .myProfile').click()
      await dialog.waitFor()
      await page.waitForFunction(() => getComputedStyle(document.querySelector('.relay-veil')).opacity === '1')
      await dialog.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)))
      equal(page.url(), route)
      equal(await dialog.locator('.presence-dot').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(239, 68, 89)')
      equal(await page.locator('.relay-veil').count(), 1)
      equal(await page.locator('.relay-veil').evaluate(el => getComputedStyle(el).backdropFilter), 'blur(4px) saturate(1.15)')
      equal(await dialog.evaluate(el => getComputedStyle(el).color), theme === 'dark' ? 'rgb(240, 242, 252)' : 'rgb(41, 51, 75)')
      ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth && el.matches(':modal')))
      for (const text of [credentials.email, 'Busy', 'Remote', 'Workspace member']) await dialog.getByText(text, { exact: true }).waitFor()
    }
    await show()
    await shot('view')
    await page.keyboard.press('Shift+Tab')
    ok(await dialog.evaluate(el => el.contains(document.activeElement)))
    await button('Edit Profile').click()
    const name = dialog.getByLabel('Display name')
    const message = dialog.getByLabel('Status message')
    await shot('edit')
    await name.fill('Alex Morgan')
    await dialog.locator('[aria-invalid=true]').waitFor()
    ok(await button('Save changes').isDisabled())
    await button('Cancel').click()
    await page.locator('dialog.decision').getByText('Discard', { exact: true }).click()
    await button('Edit Profile').click()
    equal(await name.inputValue(), 'Maya Chen')
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    ok(await menu.evaluate(el => el === document.activeElement))
    equal(await editor.inputValue(), 'Unsent draft')
    equal(await list.evaluate(el => el.scrollTop), scroll)
    await show()
    if (theme === 'light' && width === 390) {
      await button('Edit Profile').click()
      await name.fill('Maya Rivera')
      await message.fill('Planning the next release')
      const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j1cQAAAAASUVORK5CYII=', 'base64')
      const upload = async () => {
        await dialog.locator('input[type=file]').setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: png })
        await dialog.getByAltText('Profile photo preview').waitFor()
        await button('Save changes').click()
        await dialog.getByText('Profile saved').waitFor()
      }
      await upload()
      await other.locator('.profile summary').getByText('Maya Rivera').waitFor()
      const image = other.locator('.profile summary img')
      await image.waitFor()
      const src = await image.getAttribute('src')
      const saved = (await login()).user
      equal(saved.statusMessageUntil, initial.statusMessageUntil)
      equal(saved.statusMessage, 'Planning the next release')
      equal(saved.name, 'Maya Rivera')
      ok(saved.avatar)
      await button('Edit Profile').click()
      await message.fill('')
      await upload()
      await other.waitForFunction(old => document.querySelector('.profile summary img')?.src !== old && document.querySelector('.profile summary img')?.naturalWidth, src)
      equal((await login()).user.statusMessage, '')
      await page.reload()
      await page.locator('#startup-splash').waitFor({ state: 'hidden' })
      await show()
      await dialog.getByText('Maya Rivera').waitFor()
    }
    if (width === 390) {
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.setViewportSize({ width: 320, height: 390 })
      ok(await dialog.evaluate(el => el.scrollHeight > el.clientHeight && el.scrollWidth <= el.clientWidth))
      equal(await dialog.evaluate(el => getComputedStyle(el).animationName), 'none')
    }
    await page.mouse.click(3, 3)
    await dialog.waitFor({ state: 'hidden' })
    await page.setViewportSize({ width, height: 820 })
    await menu.click()
    await page.locator('.profile-menu a[href="/settings"]').click()
    await page.getByRole('heading', { name: 'Settings', exact: true }).waitFor()
    console.log(theme, width, 'profile passed')
    await page.close()
  }
})
