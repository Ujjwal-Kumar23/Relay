import { verifySidebar } from './sidebar-checks.js'
import { deepEqual, equal, ok } from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { fixture } from '../test-support/fixture.js'

test('workspace scroll regions stay independent on desktop, mobile and short viewports', { timeout: 150000 }, async t => {
  const frontend = fileURLToPath(new URL('../../client/dist/', import.meta.url))
  const { base, call } = await fixture(t, { frontend })
  async function post(path, body, token) {
    const response = await call(path, { method: 'POST', body, token })
    equal(response.status, 201)
    return response.json()
  }
  const register = name => post('/auth/register', { name, email: name + '@example.test', password: 'browser-test-password' })
  const { token } = await register('Maya')
  const peer = await register('Alex')
  const room = await post('/conversations', { members: [peer.user.id] }, token)
  await post('/conversations/' + room._id + '/messages', { body: 'Design review' }, token)
  await post('/teams', { name: 'Design' }, token)
  const browser = await chromium.launch(process.env.RELAY_TEST_BROWSER
    ? { executablePath: process.env.RELAY_TEST_BROWSER } : { channel: 'msedge' })
  t.after(() => browser.close())
  for (const width of [1366, 390]) {
    const mobile = width < 700
    const theme = mobile ? 'dark' : 'light'
    await call('/auth/me', { method: 'PATCH', token, body: { onboarded: true, theme } })
    const page = await browser.newPage({ viewport: { width, height: 800 }, hasTouch: mobile, isMobile: mobile })
    page.setDefaultTimeout(12000)
    await page.addInitScript(value => sessionStorage.setItem('relay.session', value), token)
    const positions = () => page.evaluate(() => [...document.querySelectorAll('.topbar,.rail,.notification-banner,.thread-header,.composer')]
      .map(el => [el.className, el.getBoundingClientRect().top]))
    async function checkRoot() {
      const state = await page.evaluate(() => {
        const root = document.scrollingElement
        const main = document.querySelector('main')
        return [window.scrollY, root.scrollHeight - root.clientHeight, root.scrollWidth - root.clientWidth, main.scrollWidth - main.clientWidth]
      })
      deepEqual(state, [0, 0, 0, 0], width + ' ' + page.url())
    }
    await page.goto(base + '/settings#profile')
    await page.locator('[name=current]').waitFor()
    if (!mobile) await page.locator('.notification-banner').waitFor()
    await page.locator('#startup-splash').waitFor({ state: 'hidden' })
    const chrome = await positions()
    await page.mouse.move(width / 2 + (mobile ? 0 : 120), 450)
    if (mobile) {
      const session = await page.context().newCDPSession(page)
      const touch = (type, y) => session.send('Input.dispatchTouchEvent', {
        type, touchPoints: y ? [{ x: 180, y }] : [],
      })
      await touch('touchStart', 690)
      await touch('touchMove', 200)
      await touch('touchEnd')
      await page.waitForFunction(() => document.querySelector('.settings-content').scrollTop > 0)
      await page.locator('.settings-content').evaluate(el => { el.scrollTop = el.scrollHeight })
    } else await page.mouse.wheel(0, 4000)
    await page.waitForFunction(() => {
      const main = document.querySelector('.settings-content')
      return main.scrollTop > 0 && main.scrollHeight - main.clientHeight - main.scrollTop <= 1
    })
    deepEqual(await positions(), chrome)
    ok((await page.locator('[name=password]').boundingBox()).y < 800)
    await checkRoot()
    await page.keyboard.press('Escape')
    await page.locator('.settings-window').waitFor({ state: 'hidden' })
    await page.getByLabel('Account menu').click()
    await page.getByRole('button', { name: 'Set work location' }).click()
    await page.getByRole('button', { name: 'Save location' }).click({ trial: true })
    await page.keyboard.press('Escape')
    for (const path of ['/teams', '/meetings', '/calendar', '/files', '/activity']) {
      await page.goto(base + path)
      await page.locator('main h1').first().waitFor()
      await page.locator('#startup-splash').waitFor({ state: 'hidden' })
      if (path === '/teams') {
        const trigger = page.getByLabel('Options for Design', { exact: true })
        await trigger.waitFor()
        await trigger.evaluate(el => {
          const panel = el.closest('details')
          panel.style.top = innerHeight - panel.getBoundingClientRect().bottom - 32 + 'px'
        })
        const anchor = await trigger.boundingBox()
        console.log('Team menu trigger', width, anchor)
        await page.mouse.click(anchor.x + anchor.width / 2, anchor.y + anchor.height / 2)
        const menu = page.locator('.team-menu[open] .menu-items')
        await menu.waitFor()
        await menu.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
        console.log('Menu placement', await menu.boundingBox(), await trigger.boundingBox())
        const box = await menu.boundingBox()
        ok(box.y >= (await page.locator('main').boundingBox()).y && box.y + box.height <= 800)
        equal(await menu.getAttribute('data-opens-up'), 'true')
        await page.keyboard.press('Escape')
      }
      const fixed = await positions()
      await page.locator('main').evaluate(main => {
        const spacer = document.createElement('div')
        spacer.style.height = '1500px'
        main.append(spacer)
        main.scrollTop = 500
      })
      equal(await page.locator('main').evaluate(el => el.scrollTop), 500)
      deepEqual(await positions(), fixed)
      await checkRoot()
    }
    await page.goto(base + (mobile ? '/' : '/chat/' + room._id))
    await page.locator('.chat-row').first().waitFor()
    await verifySidebar(page, mobile)
    const heading = page.locator('.sidebar-heading')
    const before = await heading.boundingBox()
    const beforeChrome = await positions()
    const fill = element => {
      for (let i = 0; i < 40; i++) element.parentElement.append(element.cloneNode(true))
    }
    await page.locator('.chat-row').first().evaluate(fill)
    await page.locator('.conversation-list').evaluate(el => { el.scrollTop = 300 })
    equal(await page.locator('.conversation-list').evaluate(el => el.scrollTop), 300)
    await checkRoot()
    deepEqual(await heading.boundingBox(), before)
    deepEqual(await positions(), beforeChrome)
    if (mobile) await page.goto(base + '/chat/' + room._id)
    await page.locator('.message-list article').first().waitFor()
    await page.locator('.message-list article').first().evaluate(fill)
    await page.locator('.composer textarea').focus()
    for (const height of [800, 440]) {
      await page.setViewportSize({ width, height })
      await page.waitForFunction(() => Math.abs(document.querySelector('.workspace').offsetHeight - visualViewport.height) < 1)
      const fixed = await positions()
      const composer = await page.locator('.composer').boundingBox()
      ok(composer.y + composer.height <= height + 1)
      const history = page.locator('.message-list')
      ok((await history.boundingBox()).height > 0)
      await history.evaluate(el => { el.scrollTop = 200 })
      equal(await history.evaluate(el => el.scrollTop), 200)
      deepEqual(await positions(), fixed)
      if (!mobile) equal(await page.locator('.conversation-list').evaluate(el => el.scrollTop), 300)
      await checkRoot()
    }
    await page.close()
  }
})
