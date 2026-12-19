import { test } from 'node:test'
import { equal, ok, match } from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { fixture } from '../test-support/fixture.js'

test('single glass layer, menu input, nested decisions and confirmed message deletion', { timeout: 210000 }, async t => {
  const frontend = fileURLToPath(new URL('../../client/dist/', import.meta.url))
  const { base, call } = await fixture(t, { frontend })
  const account = async name => (await call('/auth/register', { method: 'POST',
    body: { name, email: name + '@example.test', password: 'local-browser-test' } })).json()
  const { token } = await account('Maya')
  const peer = await account('Jordan')
  const post = async (path, body) => (await call(path, { method: 'POST', body, token })).json()
  const room = await post('/conversations', { title: 'Design studio', members: [peer.user.id] })
  const path = '/conversations/' + room._id + '/messages'
  await post(path, { body: 'The new sketches are ready for review.' })
  await post(path, { body: 'Let’s meet after lunch to discuss the details.' })
  const channel = process.env.GLASS_BROWSER || 'msedge'
  const browser = await chromium.launch({ channel })
  t.after(() => browser.close())
  for (const theme of ['light', 'dark']) {
    await call('/auth/me', { method: 'PATCH', token, body: { theme, onboarded: true } })
    const mobile = theme === 'dark'
    const page = await browser.newPage({ viewport: { width: mobile ? 390 : 1280, height: 844 },
      hasTouch: mobile, isMobile: mobile })
    page.setDefaultTimeout(12000)
    const message = await post(path, { body: 'I’ll share the final version here.' })
    const row = page.locator('[data-message-id="' + message._id + '"]')
    const veil = page.locator('body > .relay-veil')
    const press = locator => mobile ? locator.tap() : locator.click()
    const button = name => page.getByRole('button', { name, exact: true })
    const escape = () => page.keyboard.press('Escape')
    const hidden = () => veil.waitFor({ state: 'hidden' })
    async function visible(selector, shot) {
      const surface = page.locator(selector).last()
      await surface.waitFor()
      await page.waitForFunction(() => getComputedStyle(document.querySelector('.relay-veil')).opacity === '1')
      equal(await veil.count(), 1)
      const style = await veil.evaluate(el => getComputedStyle(el).backdropFilter)
      match(style, /blur\(4px\) saturate\(1.15\)/)
      equal(await veil.evaluate(el => getComputedStyle(el).backgroundColor),
        mobile ? 'rgba(10, 15, 30, 0.12)' : 'rgba(230, 235, 250, 0.12)')
      equal(await surface.evaluate(el => getComputedStyle(el).backdropFilter), 'none')
      equal(await surface.evaluate(el => getComputedStyle(el).backgroundColor),
        mobile ? 'rgba(38, 45, 65, 0.86)' : 'rgba(255, 255, 255, 0.86)')
      ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      if (shot && process.env.GLASS_SHOTS) {
        await surface.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished.catch(() => {}))))
        await page.screenshot({ path: process.env.GLASS_SHOTS + '/' + channel + '-' + theme + '-' + shot + '.png' })
      }
    }
    await page.addInitScript(value => sessionStorage.setItem('relay.session', value), token)
    await page.goto(base + '/chat/' + room._id)
    await page.locator('#startup-splash').waitFor({ state: 'hidden' })
    await row.waitFor()
    await hidden()
    const profile = page.getByLabel('Account menu')
    await page.evaluate(() => {
      const samples = []
      window.glassFrames = samples
      function sample(now) {
        samples.push(now)
        if (now - samples[0] < 900) requestAnimationFrame(sample)
      }
      requestAnimationFrame(sample)
    })
    await press(profile)
    await visible('.profile-menu', 'profile')
    equal(await veil.evaluate(el => getComputedStyle(el).transitionDuration.split(',')[0]), '0.26s')
    await page.locator('.profile-menu a[href="/settings#notifications"]').waitFor()
    await press(button('Appearance'))
    await visible('.profile-menu')
    await escape()
    await hidden()
    await press(profile)
    await press(button('Sign out'))
    await visible('dialog.decision')
    await press(button('Cancel'))
    await hidden()
    const editor = page.getByLabel('Message', { exact: true })
    await press(page.getByLabel('Insert emoji', { exact: true }))
    await visible('.emoji-picker > div', 'emoji')
    await press(page.locator('.thread-header'))
    await hidden()
    await editor.fill('@Jo')
    await visible('.mention-options')
    await page.keyboard.type('rd')
    equal(await editor.evaluate(el => el === document.activeElement && el.selectionStart === 5), true)
    await escape()
    await editor.fill('')
    await hidden()
    await press(page.getByRole('button', { name: /^Message priority:/ }))
    await visible('.priority-menu')
    await escape()
    await hidden()
    if (await button('Insert GIF').count()) {
      await press(button('Insert GIF'))
      await visible('.klipy-picker')
      await escape()
      await hidden()
    }
    await press(page.locator(mobile ? '.mobile-thread-menu' : '.desktop-thread-actions').getByLabel('Conversation options'))
    await visible(mobile ? '.mobile-panel' : '.desktop-thread-actions .menu-items')
    await escape()
    await hidden()
    if (mobile) {
      await press(page.locator('.mobile-thread-menu summary'))
      await press(button('Conversation information'))
      await visible('.conversation-panel')
      await escape()
      await hidden()
      await press(page.locator('.mobile-thread-menu summary'))
      await press(button('Search messages'))
      await visible('.chat-search')
      await escape()
      await hidden()
    }
    await press(button('2 members'))
    await visible('.conversation-panel')
    const remove = button('Delete group')
    await press(remove)
    await visible('dialog.decision')
    equal(await page.locator('dialog:modal').count(), 2)
    await page.keyboard.press('Tab')
    ok(await page.evaluate(() => document.activeElement.closest('dialog')?.classList.contains('decision')))
    await escape()
    await page.locator('dialog.decision').waitFor({ state: 'hidden' })
    await visible('.conversation-panel')
    equal(await remove.evaluate(el => el === document.activeElement), true)
    await escape()
    await hidden()
    async function action(name) {
      if (!mobile) await row.hover()
      await press(row.getByLabel('Message actions', { exact: true }))
      await visible('.floating-message-menu')
      await press(button(name))
      await visible('dialog.decision', name === 'Delete' ? 'confirm' : null)
    }
    await action('Report')
    await page.getByLabel('Reason').fill('Local test only')
    await escape()
    await hidden()
    await action('Delete')
    await press(button('Cancel'))
    await hidden()
    await row.waitFor()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await action('Delete')
    equal(await veil.evaluate(el => getComputedStyle(el).transitionDuration), '0s')
    await press(page.locator('dialog.decision').getByRole('button', { name: 'Delete', exact: true }))
    await row.waitFor({ state: 'detached' })
    await hidden()
    const intervals = await page.evaluate(() => window.glassFrames.slice(1).map((t, i) => t - window.glassFrames[i]))
    console.log(channel, theme, 'frames', intervals.length, 'median ms', intervals.sort((a, b) => a-b)[Math.floor(intervals.length / 2)])
    await page.close()
  }
})
