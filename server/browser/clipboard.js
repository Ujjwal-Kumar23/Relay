import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { fixture } from '../test-support/fixture.js'

const native = process.env.RELAY_WINDOWS_CLIPBOARD === '1'

async function paste(editor, { count = 1, type = 'image/png', size = 0, offset = 0 } = {}) {
  return editor.evaluate(async (element, options) => {
    const data = new DataTransfer()
    for (let i = 0; i < options.count; i++) {
      const canvas = document.createElement('canvas')
      canvas.width = 80 + i + options.offset
      canvas.height = 56
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = 'teal'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      const blob = await new Promise(resolve => canvas.toBlob(resolve))
      data.items.add(new File([options.size ? new Uint8Array(options.size) : blob], 'image.png', { type: options.type }))
    }
    return element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  }, { count, type, size, offset })
}

test('Clipboard attachments in personal, group, team and independent chats', { timeout: 200_000 }, async context => {
  const frontend = fileURLToPath(new URL('../../client/dist/', import.meta.url))
  const { base, call } = await fixture(context, { frontend })
  async function register(name, theme) {
    const account = await (await call('/auth/register', { method: 'POST', body: {
      name, email: name + '@example.test', password: 'clipboard-browser-test',
    } })).json()
    await call('/auth/me', { method: 'PATCH', token: account.token, body: { theme, onboarded: true } })
    return account
  }
  const [a, b, outsider] = await Promise.all([register('Sky', 'light'), register('Lake', 'dark'), register('Hill', 'light')])
  const members = [b.user.id]
  const create = async (path, body) => {
    const response = await call(path, { token: a.token, method: 'POST', body })
    assert.equal(response.status, 201, path)
    return response.json()
  }
  const direct = await create('/conversations', { members })
  const group = await create('/conversations', { members, title: 'Photo group' })
  const independent = await create('/channels', { members, title: 'Photo channel' })
  const team = await create('/teams', { members, name: 'Photo team' })
  const { channels } = await (await call('/teams/' + team._id, { token: a.token })).json()
  const paths = [direct._id, group._id, channels[0].conversation, independent._id]
  const browser = await chromium.launch({ headless: !native, ...(process.env.RELAY_TEST_BROWSER
    ? { executablePath: process.env.RELAY_TEST_BROWSER } : { channel: process.env.RELAY_BROWSER_CHANNEL || 'msedge' }) })
  context.after(() => browser.close())
  async function open(account, mobile) {
    const page = await browser.newPage({ viewport: { width: mobile ? 375 : 1280, height: 820 }, isMobile: mobile, hasTouch: mobile })
    await page.addInitScript(token => sessionStorage.setItem('relay.session', token), account.token)
    return page
  }
  const desktop = await open(a, false)
  const phone = await open(b, true)
  let uploads = 0
  for (const page of [desktop, phone]) page.on('request', r => {
    if (r.method() === 'POST' && r.url().includes('/api/files/')) uploads++
  })
  for (const [index, id] of paths.entries()) {
    const [sender, recipient] = index % 2 ? [phone, desktop] : [desktop, phone]
    await Promise.all([sender, recipient].map(async page => {
      await page.goto(base + '/chat/' + id)
      await page.locator('#root:not([inert])').waitFor()
      await page.getByLabel('Message', { exact: true }).waitFor()
    }))
    await sender.bringToFront()
    const editor = sender.getByLabel('Message', { exact: true })
    await editor.focus()
    const previews = sender.locator('.attachment-previews img')
    const before = uploads
    if (!index && native) {
      await editor.press('Control+v')
      await previews.first().waitFor()
      const dimensions = await previews.first().evaluate(async img => {
        await img.decode()
        return [img.naturalWidth, img.naturalHeight]
      })
      assert.deepEqual(dimensions, [320, 180])
      console.log('Windows screenshot pasted via Ctrl+V', dimensions)
    } else assert.equal(await paste(editor), false)
    await previews.first().waitFor()
    assert.equal(await previews.count(), 1)
    if (!index) {
      if (native) await editor.press('Control+v')
      else await paste(editor)
      await sender.getByText('This image is already attached.').waitFor()
      assert.equal(await previews.count(), 1)
      await paste(editor, { count: 5, offset: 1 })
      await previews.nth(4).waitFor()
      assert.equal(await previews.count(), 5)
      await sender.getByText('You can attach up to five files per message.').waitFor()
      for (let i = 0; i < 3; i++) await sender.locator('.attachment-previews button').last().click()
      assert.equal(await previews.count(), 2)
      await paste(editor, { type: 'image/svg+xml' })
      await sender.getByText('Choose a PNG, JPEG, WebP or GIF image.').waitFor()
      await paste(editor, { size: 8 * 1024 * 1024 + 1 })
      await sender.getByText('Choose an image up to 8 MB.').waitFor()
      await sender.route('**/api/conversations/*/messages', route => route.request().method() === 'POST'
        ? route.fulfill({ status: 503, json: { error: 'Retry upload test' } }) : route.continue(), { times: 1 })
    }
    const caption = 'Image caption https://example.test/' + index
    if (index !== 2) {
      if (!native) {
        await sender.context().grantPermissions(['clipboard-read', 'clipboard-write'])
        await sender.evaluate(text => navigator.clipboard.writeText(text), caption)
        await editor.press('Control+v')
      } else await editor.fill(caption)
      assert.equal(await editor.inputValue(), caption)
    }
    assert.equal(uploads, before)
    assert.ok(await sender.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    const send = sender.getByRole('button', { name: 'Send message' })
    if (!index) {
      await send.click()
      await sender.getByText('Retry upload test').waitFor()
      assert.equal(uploads - before, 2)
    }
    const sent = sender.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/messages'))
    if (index % 2) await editor.press('Enter')
    else await send.click()
    const result = await sent
    assert.equal(result.status(), 201)
    const message = await result.json()
    assert.equal(message.attachments.length, index ? 1 : 2)
    assert.equal(uploads - before, message.attachments.length)
    await previews.first().waitFor({ state: 'detached' })
    const file = message.attachments[0]
    const preview = recipient.getByRole('button', { name: 'Preview ' + file.name, exact: true })
    await preview.waitFor()
    if (index !== 2) await recipient.locator('.message-list').getByText('Image caption', { exact: false }).first().waitFor()
    await preview.click()
    await recipient.locator('dialog.file-preview img').evaluate(img => img.decode())
    await recipient.getByRole('button', { name: 'Close preview' }).click()
    const downloaded = recipient.waitForEvent('download')
    await recipient.getByRole('button', { name: 'Download ' + file.name, exact: true }).click()
    const bytes = await readFile(await (await downloaded).path())
    const url = '/files/' + file._id + '/content'
    const original = await call(url, { token: a.token })
    assert.deepEqual(bytes, Buffer.from(await original.arrayBuffer()))
    assert.ok([403, 404].includes((await call(url, { token: outsider.token })).status))
    console.log('Verified send, receive, preview, download and access control', index)
  }
})
