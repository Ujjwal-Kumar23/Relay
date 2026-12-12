import { equal, ok } from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { fixture } from '../test-support/fixture.js'

test('menus dismiss consistently across desktop and touch in both themes', { timeout: 100_000 }, async (context) => {
  const frontend = fileURLToPath(new URL('../../client/dist/', import.meta.url))
  const { base, call } = await fixture(context, { frontend })
  async function register(name) {
    const response = await call('/auth/register', { method: 'POST',
      body: { name, email: name.toLowerCase() + '@menus.example', password: 'relay-menu-browser-password' } })
    equal(response.status, 201)
    return response.json()
  }
  const [owner, member] = await Promise.all([register('Alex'), register('Jordan')])
  const room = await call('/conversations', { token: owner.token, method: 'POST',
    body: { members: [member.user.id] } }).then((response) => response.json())
  equal((await call('/conversations/' + room._id + '/messages', { token: owner.token, method: 'POST',
    body: { body: 'Menu test message' } })).status, 201)
  const browser = await chromium.launch(process.env.RELAY_TEST_BROWSER
    ? { executablePath: process.env.RELAY_TEST_BROWSER } : { channel: 'msedge' })
  context.after(() => browser.close())
  for (const theme of ['light', 'dark']) {
    await call('/auth/me', { token: owner.token, method: 'PATCH', body: { theme, onboarded: true } })
    for (const width of [1440, 390]) {
      const mobile = width < 700
      const page = await browser.newPage({ viewport: { width, height: 900 }, isMobile: mobile, hasTouch: mobile })
      await page.addInitScript((token) => sessionStorage.setItem('relay.session', token), owner.token)
      await page.goto(base + '/chat/' + room._id)
      await page.locator('#startup-splash').waitFor({ state: 'detached' })
      await page.locator('.workspace[data-theme="' + theme + '"]').waitFor()
      const press = (locator) => mobile ? locator.tap() : locator.click()
      const profile = page.getByLabel('Account menu')
      const profilePanel = page.locator('.profile-menu')
      const conversation = page.locator(mobile ? '.mobile-thread-menu' : '.desktop-thread-actions').getByLabel('Conversation options')
      const pin = page.getByRole('button', { name: 'Pin chat', exact: true })
      const priority = page.getByRole('button', { name: /^Message priority:/ })
      const priorityPanel = page.getByRole('menu', { name: 'Message priority' })
      await press(profile)
      await press(profilePanel.locator('strong'))
      await profilePanel.waitFor()
      const editor = page.getByRole('textbox', { name: 'Message', exact: true })
      await press(editor)
      await profilePanel.waitFor({ state: 'hidden' })
      await press(conversation)
      await pin.waitFor()
      await press(page.getByRole('heading', { name: 'Jordan', exact: true }))
      await pin.waitFor({ state: 'hidden' })
      await press(profile)
      if (mobile) await press(priority)
      else await priority.press('Enter')
      await priorityPanel.waitFor()
      await profilePanel.waitFor({ state: 'hidden' })
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('Escape')
      await priorityPanel.waitFor({ state: 'hidden' })
      equal(await priority.evaluate((button) => button === document.activeElement), true)
      await press(priority)
      await press(page.getByRole('menuitemradio', { name: 'FYI', exact: true }))
      await priorityPanel.waitFor({ state: 'hidden' })
      equal(await priority.getAttribute('aria-label'), 'Message priority: FYI')
      const emoji = page.getByLabel('Insert emoji', { exact: true })
      const emojiPanel = page.locator('.emoji-picker > div')
      await press(emoji)
      await press(page.getByLabel('Attachments', { exact: true }))
      await emojiPanel.waitFor({ state: 'hidden' })
      await page.getByLabel('Upload images', { exact: true }).waitFor()
      await press(editor)
      await page.getByLabel('Upload images', { exact: true }).waitFor({ state: 'hidden' })
      const row = page.locator('article.message').filter({ hasText: 'Menu test message' })
      if (!mobile) await row.hover()
      await press(row.getByRole('button', { name: 'Message actions', exact: true }))
      const actions = page.getByRole('group', { name: 'Message actions', exact: true })
      await actions.waitFor()
      await press(row.getByRole('button', { name: 'Choose reaction', exact: true }))
      await actions.waitFor({ state: 'hidden' })
      const reactionPanel = page.getByRole('group', { name: 'Reactions', exact: true })
      await reactionPanel.waitFor()
      await press(page.getByRole('heading', { name: 'Jordan', exact: true }))
      await reactionPanel.waitFor({ state: 'hidden' })
      equal(await row.count(), 1)
      await page.close()
    }
  }
})

test('Priority composer and @all work on desktop and mobile', { timeout: 75_000 }, async (context) => {
  const frontend = fileURLToPath(new URL('../../client/dist/', import.meta.url))
  const { base, call } = await fixture(context, { frontend })
  async function register(name, theme) {
    const response = await call('/auth/register', { method: 'POST', body: {
      name, email: name.toLowerCase() + '@example.test', password: 'relay-priority-browser-password',
    } })
    equal(response.status, 201)
    const result = await response.json()
    await call('/auth/me', { token: result.token, method: 'PATCH', body: { theme, onboarded: true } })
    return result
  }
  const [owner, member] = await Promise.all([register('Alex', 'light'), register('Jordan', 'dark')])
  const direct = await call('/conversations', { token: owner.token, method: 'POST', body: { members: [member.user.id] } }).then((response) => response.json())
  const group = await call('/conversations', { token: owner.token, method: 'POST', body: { title: 'Project group', members: [member.user.id] } }).then((response) => response.json())
  const browser = await chromium.launch(process.env.RELAY_TEST_BROWSER
    ? { executablePath: process.env.RELAY_TEST_BROWSER } : { channel: 'msedge' })
  context.after(() => browser.close())
  async function open(token, width, conversation) {
    const mobile = width < 700
    const page = await browser.newPage({ viewport: { width, height: 844 }, isMobile: mobile, hasTouch: mobile })
    await page.addInitScript((value) => sessionStorage.setItem('relay.session', value), token)
    await page.goto(base + '/chat/' + conversation)
    await page.getByRole('textbox', { name: 'Message', exact: true }).waitFor()
    return page
  }
  const desktop = await open(owner.token, 1440, direct._id)
  const phone = await open(member.token, 390, group._id)
  const priorityButton = (page) => page.getByRole('button', { name: /^Message priority:/ })
  const priorityOption = (page, name) => page.getByRole('menuitemradio', { name, exact: true })
  await priorityButton(desktop).click()
  await priorityOption(desktop, 'Normal').waitFor()
  equal(await priorityOption(desktop, 'Announcement').count(), 0)
  equal(await priorityOption(desktop, 'Action Needed').count(), 0)
  for (const [token, conversation] of [[owner.token, direct], [member.token, group]]) {
    const denied = await call('/conversations/' + conversation._id + '/messages', {
      token, method: 'POST', body: { body: 'Unauthorized action', priority: 'action-needed' },
    })
    equal(denied.status, 403)
  }
  const menu = desktop.getByRole('menu', { name: 'Message priority' })
  await menu.evaluate((element) => Promise.allSettled(element.getAnimations().map((animation) => animation.finished)))
  const [menuBox, buttonBox] = await Promise.all([menu.boundingBox(), priorityButton(desktop).boundingBox()])
  ok(menuBox.y + menuBox.height <= buttonBox.y)
  equal(menuBox.width, buttonBox.width)
  await menu.locator('[aria-checked="true"]:focus').waitFor()
  await desktop.keyboard.press('ArrowUp')
  equal(await priorityOption(desktop, 'FYI').evaluate((element) => element === document.activeElement), true)
  await desktop.keyboard.press('Escape')
  await menu.waitFor({ state: 'hidden' })
  await priorityButton(desktop).click()
  await desktop.keyboard.press('Escape')
  await menu.waitFor({ state: 'hidden' })
  const directInput = desktop.getByRole('textbox', { name: 'Message', exact: true })
  await directInput.fill('@')
  await desktop.getByRole('option', { name: 'Jordan', exact: true }).waitFor()
  equal(await desktop.getByRole('option', { name: '@all', exact: true }).count(), 0)
  await desktop.goto(base + '/chat/' + group._id)
  const input = desktop.getByRole('textbox', { name: 'Message', exact: true })
  const selector = priorityButton(desktop)
  const send = desktop.getByRole('button', { name: 'Send message' })
  await desktop.locator('.thread-header').getByRole('heading', { name: 'Project group' }).waitFor()
  for (const priority of ['Normal', 'FYI', 'Urgent', 'Important', 'Alert', 'Warning', 'Announcement', 'Action Needed']) {
    await selector.click()
    await priorityOption(desktop, priority).click()
    await input.fill('Sample ' + priority)
    await send.click()
    const received = phone.locator('.received-message').filter({ hasText: 'Sample ' + priority })
    await received.waitFor()
    const sent = desktop.locator('.sent-message').filter({ hasText: 'Sample ' + priority })
    for (const row of [sent, received]) {
      await row.evaluate((element) => Promise.allSettled(element.getAnimations().map((animation) => animation.finished)))
      const tag = row.locator('.message-priority-tag')
      const layout = await row.locator('.message-main > p').evaluate((paragraph) => {
        const delivery = paragraph.querySelector('.message-delivery')
        const text = document.createRange()
        text.selectNode(paragraph.firstChild)
        const lastWord = text.getBoundingClientRect()
        const timestamp = delivery.querySelector('time').getBoundingClientRect()
        const receipt = delivery.lastElementChild
        const bubble = getComputedStyle(paragraph.parentElement)
        return {
          textGap: timestamp.left - lastWord.right,
          receiptGap: receipt === delivery.firstElementChild ? null : receipt.getBoundingClientRect().left - timestamp.right,
          fontSize: getComputedStyle(delivery).fontSize,
          priorityBorder: bubble.borderTopColor.startsWith('color(srgb'),
          tagBackground: paragraph.parentElement.querySelector('.message-priority-tag')?.computedStyleMap().get('background-color').toString(),
        }
      })
      ok(Math.abs(layout.textGap - 4) < .05)
      if (row === sent) ok(Math.abs(layout.receiptGap - 6) < .05)
      else equal(layout.receiptGap, null)
      equal(layout.fontSize, '11px')
      equal(layout.priorityBorder, priority !== 'Normal')
      if (priority === 'Normal') equal(await tag.count(), 0)
      else {
        ok(layout.tagBackground.startsWith('rgb('), 'Priority capsule background is opaque')
        equal(await tag.innerText(), priority)
        const [tagBox, bubbleBox, bodyBox] = await Promise.all([
          tag.boundingBox(), row.locator('.message-main').boundingBox(), row.locator('.message-main > p').boundingBox(),
        ])
        ok(Math.abs(tagBox.y + tagBox.height / 2 - bubbleBox.y - .5) < 1)
        ok(bodyBox.y - tagBox.y - tagBox.height >= 4.99)
      }
    }
    equal(await selector.getAttribute('aria-label'), 'Message priority: Normal')
  }
  const longMessage = 'Long message '.repeat(18) + 'ends here.'
  await input.fill(longMessage)
  await send.click()
  const wrapped = phone.locator('.received-message').filter({ hasText: longMessage }).locator('.message-main > p')
  await wrapped.waitFor()
  ok(await wrapped.evaluate((paragraph) => {
    const bounds = paragraph.getBoundingClientRect()
    const delivery = paragraph.querySelector('.message-delivery').getBoundingClientRect()
    return bounds.height > 2 * parseFloat(getComputedStyle(paragraph).fontSize) &&
      delivery.left >= bounds.left && delivery.right <= bounds.right + 0.5
  }))
  await input.fill('@')
  await desktop.getByRole('option', { name: '@all', exact: true }).click()
  await input.press('End')
  await input.pressSequentially('check this update')
  await send.click()
  await phone.locator('.message-list .mention').getByText('@all', { exact: true }).waitFor()
  const phoneInput = phone.getByRole('textbox', { name: 'Message', exact: true })
  await phoneInput.fill('@')
  await phone.getByRole('option', { name: 'Alex', exact: true }).waitFor()
  equal(await phone.getByRole('option', { name: '@all', exact: true }).count(), 0)
  await phoneInput.fill('Mobile FYI')
  const editor = phone.getByRole('textbox', { name: 'Message', exact: true })
  const capsule = phone.locator('.composer-row')
  const toolbar = phone.getByRole('group', { name: 'Composer tools' })
  const sendButton = phone.getByRole('button', { name: 'Send message' })
  const [editorBox, capsuleBox, toolbarBox, sendBox] = await Promise.all(
    [editor, capsule, toolbar, sendButton].map((element) => element.boundingBox()),
  )
  equal(sendBox.width, 32)
  equal(sendBox.height, 32)
  ok(sendBox.x > editorBox.x && sendBox.x + sendBox.width < capsuleBox.x + capsuleBox.width)
  ok(Math.abs(editorBox.y - sendBox.y) <= 1)
  ok(toolbarBox.y >= capsuleBox.y + capsuleBox.height)
  await priorityButton(phone).tap()
  await priorityOption(phone, 'Normal').waitFor()
  equal(await priorityOption(phone, 'Announcement').count(), 0)
  equal(await priorityOption(phone, 'Action Needed').count(), 0)
  equal(await phone.getByRole('menu', { name: 'Message priority' }).evaluate((element) => element.offsetWidth),
    await priorityButton(phone).evaluate((element) => element.offsetWidth))
  await priorityOption(phone, 'FYI').tap()
  equal(await priorityButton(phone).getAttribute('aria-label'), 'Message priority: FYI')
  await phone.getByRole('button', { name: 'Send message' }).tap()
  await desktop.locator('.received-message').filter({ hasText: 'Mobile FYI' }).getByText('FYI', { exact: true }).waitFor()
  ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
})
