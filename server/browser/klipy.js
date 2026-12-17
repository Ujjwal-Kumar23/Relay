import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { fixture } from '../test-support/fixture.js'

test('KLIPY trending, search, live GIF exchange and history on desktop and mobile', { timeout: 160_000, skip: process.env.RELAY_TEST_KLIPY !== 'live' }, async context => {
  const frontend = fileURLToPath(new URL('../../client/dist/', import.meta.url))
  const { base, call } = await fixture(context, { frontend })
  async function account(name, theme) {
    const signup = await call('/auth/register', { method: 'POST', body: {
      email: name + '@example.test', name, password: 'local-test-password',
    } })
    assert.equal(signup.status, 201)
    const data = await signup.json()
    assert.equal((await call('/auth/me', { method: 'PATCH', token: data.token, body: { theme, onboarded: true } })).status, 200)
    return data
  }
  const [a, b] = await Promise.all([account('Morning', 'light'), account('Evening', 'dark')])
  const chat = await (await call('/conversations', { method: 'POST', token: a.token, body: { members: [b.user.id] } })).json()
  const browser = await chromium.launch(process.env.RELAY_TEST_BROWSER ? { executablePath: process.env.RELAY_TEST_BROWSER } : { channel: 'msedge' })
  context.after(() => browser.close())
  async function open(user, width, theme) {
    const mobile = width < 600
    const page = await browser.newPage({ viewport: { width, height: mobile ? 812 : 900 }, isMobile: mobile, hasTouch: mobile })
    page.on('response', response => {
      const url = new URL(response.url())
      if (url.hostname === 'api.klipy.com') console.log(url.pathname, response.status())
    })
    await page.addInitScript(token => sessionStorage.setItem('relay.session', token), user.token)
    await page.goto(base + '/chat/' + chat._id)
    await page.locator('#root:not([inert])').waitFor()
    await page.getByLabel('Insert GIF').waitFor()
    assert.equal(await page.locator('.workspace').getAttribute('data-theme'), theme)
    return page
  }
  const [desktop, phone] = await Promise.all([open(a, 1360, 'light'), open(b, 375, 'dark')])
  async function picture(page, selector) {
    await page.waitForFunction(s => [...document.querySelectorAll(s)].some(img => img.naturalWidth > 0), selector, { timeout: 20000 })
  }
  async function send(page, receiver, query, count) {
    await page.getByLabel('Insert GIF').click()
    await page.getByText('Trending GIFs').waitFor()
    await picture(page, '.klipy-grid img')
    const panel = page.getByRole('dialog', { name: 'GIF picker' })
    await panel.getByText('Powered by KLIPY').waitFor()
    const box = await panel.boundingBox()
    assert.ok(box.x >= 0 && box.x + box.width <= page.viewportSize().width + 1 && box.y >= 0)
    const search = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/v2/search'))
    await panel.getByPlaceholder('Search KLIPY').fill(query)
    const first = await search
    assert.equal(first.status(), 200)
    const data = await first.json()
    if (count === 1) {
      const more = page.waitForResponse(r => new URL(r.url()).pathname === '/v2/search')
      await panel.getByText('Load more GIFs').click()
      const second = await more
      assert.equal(new URL(second.url()).searchParams.get('pos'), String(data.next))
      const extra = await second.json()
      assert.ok(extra.results.length)
      const expected = [...data.results, ...extra.results].map(g => (g.media_formats.nanogif || g.media_formats.tinygif).url)
      await panel.locator('.klipy-grid img').nth(expected.length - 1).waitFor({ state: 'attached' })
      assert.deepEqual(await panel.locator('.klipy-grid img').evaluateAll(images => images.map(img => img.src)), expected)
    }
    await picture(page, '.klipy-grid img')
    const shared = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/v2/registershare'))
    await panel.locator('.klipy-grid button').first().click()
    const registered = await shared
    assert.ok(registered.ok())
    const params = new URL(registered.url()).searchParams
    assert.equal(params.get('id'), String(data.results[0].id))
    assert.equal(params.get('q'), query)
    for (const p of [receiver, page]) {
      await p.locator('.klipy-message').nth(count - 1).getByText('Powered by KLIPY').waitFor()
      await p.waitForFunction(n => [...document.querySelectorAll('.klipy-message img')].filter(img => img.naturalWidth).length === n, count)
      assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    }
  }
  await send(desktop, phone, 'hello', 1)
  await send(phone, desktop, 'celebrate', 2)
  await phone.reload()
  await picture(phone, '.klipy-message img')
  assert.equal(await phone.locator('.klipy-message').count(), 2)
})
