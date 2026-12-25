import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'

declare global { interface Window { __sgTiles?: { drawn: number }; __sgRenders?: number } }

const pins = (p: import('@playwright/test').Page) => p.getByRole('img', { name: /^(acme\/fernhill|fernhill\.example|copperleaf\.example): / })

test('the map loads with its pins and the status strip', async ({ page }) => {
  await page.goto('/')
  await expect(pins(page)).toHaveCount(3)
  await expect(page.getByRole('navigation', { name: 'Estates' })).toContainText('fernhill')
  await expect(page.locator('.strip')).toContainText(/all well|checked/)
})

test('a node gets a status from the server within 10 s', async ({ page }) => {
  await page.goto('/')
  await expect(pins(page).first()).toBeVisible()
  await expect(page.getByRole('img', { name: /^fernhill\.example: (ok|degraded|down|working)$/ })).toBeVisible({ timeout: 10_000 })
})

test('Check now posts /api/refresh and a newer check comes back', async ({ page, request }) => {
  const last = async () => (await (await request.get('/api/status')).json()).nodes['fernhill-site'].lastChecked as number
  await page.goto('/?select=fernhill-site')
  const before = await last()
  const refresh = page.waitForRequest((r) => r.url().endsWith('/api/refresh') && r.method() === 'POST')
  await page.getByRole('complementary', { name: 'fernhill.example details' }).getByRole('button', { name: 'Check now' }).click()
  expect(JSON.parse((await refresh).postData() ?? '{}')).toEqual({ node: 'fernhill-site' })
  await expect.poll(last, { timeout: 10_000 }).toBeGreaterThan(before)
})

test('a node without a mock block opens its details', async ({ page }) => {
  await page.goto('/?select=fernhill-repo')
  await expect(page.getByRole('complementary', { name: 'acme/fernhill details' })).toBeVisible()
})

test('the hero menu opens the Checks tab from the essentials web plugin', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('navigation', { name: 'Estates' }).getByRole('button', { name: 'Checks →' }).click()
  const sheet = page.getByRole('region', { name: 'Checks' })
  await expect(sheet.getByRole('button', { name: /fernhill\.example mock/ })).toContainText(/ok|degraded|down/, { timeout: 10_000 })
})

test('Settings opens from the button beside Refresh with the version and plugins, Esc returns to the map, and the map has no mock tab', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('button', { name: /^mock/ })).toHaveCount(0)
  await page.getByRole('button', { name: 'Settings' }).click()
  const s = page.getByRole('region', { name: 'Settings' })
  await expect(page).toHaveURL(/\/settings$/)
  await expect(s).toContainText(JSON.parse(readFileSync('package.json', 'utf8')).version)
  await s.getByRole('link', { name: /^Integrations/ }).click()
  await expect(s.locator('.irow', { hasText: 'essentials' })).toContainText('loaded')
  await s.getByRole('link', { name: /^Advanced/ }).click()
  await expect(s.getByRole('button', { name: 'deploy now' })).toBeVisible() // the fixture loads the mock plugin: demo mode
  await page.keyboard.press('Escape')
  await expect(s).toHaveCount(0)
  await expect(page).toHaveURL(/\/$/)
})

test('the look is switched in Settings, which stays open, also from the plain view; the map has no sound button', async ({ page }) => {
  await page.goto('/?theme=night')
  await expect(page.getByRole('button', { name: 'Theme: dark' })).toBeVisible()
  await expect(page.getByRole('button', { name: /sound/i })).toHaveCount(0)
  const s = page.getByRole('region', { name: 'Settings' }), gear = page.getByRole('button', { name: 'Settings' })
  await gear.click()
  await s.getByRole('button', { name: 'Boring' }).click()
  await expect(s.getByRole('button', { name: 'Boring' })).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')
  await expect(page.locator('.b-app')).toBeVisible()
  await expect(gear).toBeFocused()
  await gear.click()
  await s.getByRole('button', { name: 'Fun' }).click()
  await page.keyboard.press('Escape')
  await expect(page.locator('.mapbox')).toBeVisible()
  await expect(gear).toBeFocused()
})

test('a site that goes down while Settings is pressed or has the focus does not turn that button into another one', async ({ page }) => {
  await page.addInitScript(() => {
    window.EventSource = class extends EventTarget {
      static OPEN = 1; static CLOSED = 2
      readyState = 1; onopen?: () => void
      constructor() { super(); Object.assign(window, { __stream: this }); setTimeout(() => this.onopen?.()) }
      close() { this.readyState = 2 }
    } as never
  })
  await page.route('**/api/status', async (route) => {
    const r = await route.fetch(), j = await r.json()
    for (const n of Object.values(j.nodes) as { status: string }[]) n.status = 'ok'
    await route.fulfill({ json: { ...j, demo: false } })
  })
  let id = 1e9
  const gear = page.getByRole('button', { name: 'Settings', exact: true }), settings = page.getByRole('region', { name: 'Settings' }), dots = page.locator('.strip .dots')
  const down = async () => {
    await page.evaluate((lastEventId) => { (window as unknown as { __stream: EventTarget }).__stream.dispatchEvent(new MessageEvent('node.status', { data: '{"node":"fernhill-site","status":"down"}', lastEventId })) }, String(++id))
    await expect(dots).toBeVisible()
  }
  await page.goto('/')
  await expect(page.locator('.strip')).toContainText('all well')
  await gear.focus()
  await down()
  await expect(gear).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(settings).toBeVisible()

  await page.goto('/')
  await expect(page.locator('.strip')).toContainText('all well')
  await gear.hover()
  await page.mouse.down()
  await down()
  await page.mouse.up()
  await expect(settings).toBeVisible()
})

// The engine pushes the centre pixel's alpha into window.__sgAlpha after every draw (paper, preview and tiles are opaque); a WebGL canvas cannot be read between frames.

test('the tile canvas draws tiles, and zooming in and out never leaves the pane blank, with the DOM layers in the canvas\'s view every frame', async ({ page }) => {
  test.setTimeout(150_000)
  await page.goto('/')
  await expect(page.locator('canvas.tiles')).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__sgTiles?.drawn ?? 0), { timeout: 60_000 }).toBeGreaterThan(0)
  await page.evaluate(`window.__sgAlpha = []; window.__bad = []; (function f() {
    const t = window.__sgTiles, w = document.querySelector('.world').style.transform, p = document.querySelector('.pane .viewport').style.transform
    const n = (s) => s.match(/-?[\\d.]+(e-?\\d+)?/g).map(Number), want = [t.view.x, t.view.y, t.view.zoom] // the style rounds to 6 digits
    if (![w, p].every((s) => n(s).every((v, i) => Math.abs(v - want[i]) < 1e-2))) window.__bad.push([w, p, want])
    requestAnimationFrame(f)
  })()`)
  await page.mouse.move(900, 400) // right of the hero panel
  const wheel = async (dy: number, n: number) => { for (let i = 0; i < n; i++) { await page.mouse.wheel(0, dy); await page.waitForTimeout(40) } }
  await wheel(-300, 8) // in
  await page.waitForTimeout(500)
  await wheel(300, 12) // all the way out
  await page.waitForTimeout(300)
  const { alpha, bad } = await page.evaluate(() => { const w = window as unknown as { __sgAlpha: number[]; __bad: unknown[] }; return { alpha: w.__sgAlpha, bad: w.__bad } })
  expect(alpha.length).toBeGreaterThan(20)
  expect(alpha.filter((a) => a !== 255)).toEqual([])
  expect(bad).toEqual([])
})

test('a pan and a zoom render no map component until the zoom has rested', async ({ page }) => {
  await page.goto('/?still=1')
  await expect.poll(() => page.evaluate(() => window.__sgTiles?.drawn ?? 0), { timeout: 60_000 }).toBeGreaterThan(0)
  await page.route('**/api/release', (route) => route.fulfill({ status: 503 }))
  await page.waitForTimeout(500)
  const renders = () => page.evaluate(() => window.__sgRenders!)
  const transform = () => page.locator('.pane .viewport').evaluate((el) => el.style.transform)
  const [before, start] = [await renders(), await transform()]
  await page.mouse.move(1000, 450)
  await page.mouse.down()
  for (let i = 1; i <= 40; i++) { await page.mouse.move(1000 - i * 12, 450 + (i % 20) * 8); await page.waitForTimeout(16) }
  await page.mouse.up()
  expect(await transform()).not.toBe(start)
  expect(await renders()).toBe(before)

  const wheels = await page.evaluate(async () => {
    const pane = document.querySelector('.pane')!, first = window.__sgRenders!
    for (let i = 0; i < 40; i++) {
      pane.dispatchEvent(new WheelEvent('wheel', { deltaY: i < 20 ? -30 : 20, clientX: 1000, clientY: 450, bubbles: true, cancelable: true }))
      await new Promise(requestAnimationFrame)
    }
    return window.__sgRenders! - first
  })
  expect(wheels).toBe(0)
  await expect.poll(renders).toBeGreaterThan(before)
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const menu = (page: import('@playwright/test').Page) => page.getByRole('region', { name: 'Menu' })
  const top = async (page: import('@playwright/test').Page) => Math.round((await menu(page).boundingBox())!.y)

  const resting = async (page: import('@playwright/test').Page) => {
    await menu(page).evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
    return top(page)
  }

  test('the map fills the screen and the menu opens from the bottom by tap, swipe, scrim and Esc', async ({ page }) => {
    await page.goto('/')
    const show = page.getByRole('button', { name: 'Show the menu' }), hide = page.getByRole('button', { name: 'Hide the menu' })
    await expect(show).toBeVisible()
    expect(await page.locator('.pane').boundingBox()).toEqual({ x: 0, y: 0, width: 390, height: 844 })
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(844)
    await expect.poll(() => top(page)).toBe(780)

    await show.tap()
    await expect(hide).toHaveAttribute('aria-expanded', 'true')
    await expect.poll(() => top(page)).toBeLessThan(300)
    await page.touchscreen.tap(195, 20)
    await expect.poll(() => top(page)).toBe(780)

    const swipe = async (from: number, to: number) => {
      const cdp = await page.context().newCDPSession(page)
      const at = (y: number) => [{ x: 195, y }]
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(from) })
      for (let i = 1; i <= 8; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(from + (to - from) * i / 8) })
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    }
    await swipe(815, 500)
    await expect(hide).toBeVisible()
    await expect.poll(() => top(page)).toBeLessThan(300)
    const opened = await resting(page)
    await swipe(opened + 30, opened + 50)
    await expect.poll(() => top(page)).toBe(opened)
    await swipe(opened + 30, opened + 300)
    await expect(show).toBeVisible()
    await expect.poll(() => top(page)).toBe(780)

    await show.focus()
    await page.keyboard.press('Enter')
    await expect(hide).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(show).toBeVisible()
  })

  test('picking an estate or a list closes the menu, and node details cover it', async ({ page }) => {
    await page.goto('/')
    const show = page.getByRole('button', { name: 'Show the menu' })
    await show.tap()
    await menu(page).getByRole('button', { name: /^copperleaf/ }).tap()
    await expect(show).toBeVisible()
    await show.tap()
    await menu(page).getByRole('button', { name: 'All services →' }).tap()
    const list = page.getByRole('region', { name: 'All services' })
    await list.getByRole('button', { name: /fernhill\.example/ }).tap()
    await expect(show).toBeVisible()
    await page.getByRole('complementary', { name: 'fernhill.example details' }).getByRole('button', { name: 'Check now' }).tap()
  })

  test('tapping the status dots opens the list of problems, a row opens its node', async ({ page }) => {
    await page.route('**/api/status', async (route) => {
      const body = await (await route.fetch()).json()
      for (const [id, node] of Object.entries<{ status: string }>(body.nodes)) node.status = id === 'copperleaf-site' ? 'down' : 'ok'
      await route.fulfill({ json: body })
    })
    await page.goto('/?still=1')
    await page.getByRole('button', { name: '1 need attention' }).tap()
    await page.getByRole('menuitem', { name: /copperleaf\.example/ }).tap()
    await expect(page.getByRole('complementary', { name: 'copperleaf.example details' })).toBeVisible()
  })
})

test('Settings offers an update, asks for it, follows it, and tells about a rollback', async ({ page }) => {
  const own = (await (await page.request.get('/api/health')).json()).version as string
  const info = { enabled: true, current: own, latest: '1.3.0', checkedAt: Date.now(), failed: false, available: true, auto: false, agent: false, last: null as { state: string; version: string } | null }
  const sent: [string, unknown][] = []
  await page.route('**/api/update', async (route) => {
    const request = route.request()
    if (request.method() === 'GET') return route.fulfill({ json: info })
    sent.push([request.method(), request.postDataJSON()])
    if (request.method() === 'POST') info.last = { state: 'requested', version: '1.3.0' }
    else info.auto = request.postDataJSON().auto
    return route.fulfill({ json: { ok: true } })
  })
  await page.goto('/settings')
  const settings = page.getByRole('region', { name: 'Settings' }), button = settings.getByRole('button', { name: 'Update to 1.3.0' })
  await expect(settings).toContainText('Version 1.3.0 is available.')
  await expect(settings).toContainText('sudo ./deploy/update.sh install')
  await expect(button).toHaveCount(0)

  info.agent = true
  await page.reload()
  const auto = settings.getByRole('checkbox', { name: /Update automatically/ })
  await auto.click()
  await expect(auto).toBeChecked()
  await expect(settings).not.toContainText('paused')
  Object.assign(info, { readOnly: true })
  await page.reload()
  await expect(settings).toContainText('Read-only mode is on, so automatic updates are paused and nothing can be updated from here.')
  Object.assign(info, { readOnly: false })
  await page.reload()
  await button.click()
  await expect(settings).toContainText('Updating to 1.3.0.')
  await expect(button).toHaveCount(0)
  expect(sent).toEqual([['PUT', { auto: true }], ['POST', { version: '1.3.0' }]])

  info.last = { state: 'rolledback', version: '1.3.0' }
  await expect(settings).toContainText('1.3.0 did not start, so the previous version and its data were brought back.', { timeout: 10_000 })

  // The new version: its page names other files.
  await page.route((u) => u.pathname === '/' || u.pathname.startsWith('/settings'), async (route) => { const r = await route.fetch(); await route.fulfill({ response: r, body: (await r.text()).replace('/assets/index-', '/assets/next-') }) })
  await page.route('**/assets/next-*', async (route) => route.fulfill({ response: await route.fetch({ url: route.request().url().replace('/assets/next-', '/assets/index-') }) }))
  await page.route('**/api/status', async (route) => { const r = await route.fetch(), s = await r.json(); s.server.version = info.current; await route.fulfill({ response: r, json: s }) })
  const reloaded = page.waitForEvent('load')
  await button.click()
  Object.assign(info, { current: '1.3.0', available: false, last: { state: 'done', version: '1.3.0' } })
  await reloaded
  await expect(page.locator('script[src*="/assets/next-"]')).toHaveCount(1)
  await expect(settings).toContainText('This is the newest version.')
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

test('a check that GitHub holds up is over for the person at once; what it finds shows up later', async ({ page }) => {
  await page.clock.install()
  const info = { enabled: true, current: '1.2.0', latest: '1.2.0', checkedAt: Date.now(), checking: false, failed: false, available: false, auto: false, agent: true, last: null }
  let reads = 0
  await page.route('**/api/update', (route) => { if (++reads === 4) Object.assign(info, { checking: false, latest: '1.3.0', available: true }); return route.fulfill({ json: info }) })
  await page.route('**/api/update/check', (route) => { info.checking = true; return route.fulfill({ json: { ok: true, pending: true } }) })
  await page.goto('/settings')
  const settings = page.getByRole('region', { name: 'Settings' })
  await settings.getByRole('button', { name: 'Check for updates' }).click()
  await expect(settings).toContainText('Still checking…')
  for (const n of [3, 4]) { await page.clock.fastForward(3100); await expect.poll(() => reads).toBeGreaterThanOrEqual(n) }
  await expect(settings.getByRole('button', { name: 'Update to 1.3.0' })).toBeVisible()
  info.checking = true
  await page.clock.fastForward(31_000)
  await settings.getByRole('button', { name: 'Check for updates' }).click()
  await expect(settings).toContainText('Version 1.3.0 is available.')
})

test('Check for updates asks the server, shows what it found, and rests for 30 seconds', async ({ page }) => {
  await page.clock.install()
  const info = { enabled: true, current: '1.2.0', latest: '1.2.0', checkedAt: Date.now(), failed: false, available: false, auto: false, agent: true, last: null }
  let checks = 0
  await page.route('**/api/update', (route) => route.fulfill({ json: info }))
  await page.route('**/api/update/check', (route) => { checks++; Object.assign(info, checks === 1 ? { latest: '1.3.0', available: true } : { latest: '1.2.0', available: false, failed: true }); return route.fulfill({ json: { ok: true } }) })
  await page.goto('/settings')
  const settings = page.getByRole('region', { name: 'Settings' }), check = settings.getByRole('button', { name: 'Check for updates' })
  await expect(settings).toContainText('This is the newest version.')
  await expect(settings).toContainText('Last checked')
  await expect(settings.locator('.btn:not(.primary, .ghost)')).toHaveCount(0) // without a colour of its own a button is light on light at night
  await check.click()
  await expect(settings.getByRole('button', { name: 'Update to 1.3.0' })).toBeVisible()
  await expect(check).toHaveAttribute('aria-disabled', 'true')
  await check.click({ force: true })
  expect(checks).toBe(1)
  await page.clock.fastForward(31_000)
  await expect(check).toHaveAttribute('aria-disabled', 'false')
  await check.click()
  await expect(settings).toContainText('Could not check for a new version')
  expect(checks).toBe(2)
})

test('Settings recovers from failed and hung requests, and offers to try again when they keep failing', async ({ page }) => {
  let mode: 'once' | 'down' | 'up' = 'once'
  const calls: Record<string, number> = {}
  const own = (await (await page.request.get('/api/health')).json()).version, update = { enabled: true, current: own, latest: own, available: false, auto: false, agent: true, last: null }
  await page.route(/\/api\/(settings|tokens|update)$/, async (route) => {
    const name = route.request().url().split('/').pop()!, n = (calls[name] = (calls[name] ?? 0) + 1)
    if (mode === 'down') return route.fulfill({ status: 502, body: 'bad gateway' })
    if (mode === 'once' && n === 1) return name === 'settings' ? undefined : route.abort() // the settings request is never answered
    return name === 'update' ? route.fulfill({ json: update }) : name === 'tokens' ? route.fulfill({ json: [{ id: 1, name: 'ci', created: 1000, last_used: null }] }) : route.continue()
  })
  await page.goto('/settings')
  const settings = page.getByRole('region', { name: 'Settings' }), again = settings.getByRole('button', { name: 'Try again' }), to = (name: string) => settings.getByRole('link', { name: new RegExp(`^${name}`) }).click()
  const all = async () => {
    await to('General')
    await expect(settings).toContainText('This is the newest version.')
    await expect(again).toHaveCount(0)
    await to('Advanced')
    await expect(settings).toContainText('Demo mode')
    await to('Security')
    await expect(settings.locator('.irow', { hasText: 'ci' })).toContainText('last used never')
    await expect(again).toHaveCount(0)
  }
  await all()
  expect(calls).toEqual({ settings: 2, tokens: 2, update: 2 })

  mode = 'down'
  await page.reload()
  await expect(again).toHaveCount(2)
  await expect(settings).toContainText('Could not load the list of tokens.')
  await expect(settings.locator('.panel')).not.toContainText('Loading…')
  await expect(settings.locator('.log')).toContainText(/Nothing yet\.|All of it is in Activity/) // what did load is there
  mode = 'up'
  await settings.getByLabel('Token name').fill('kept') // trying one part again leaves the others alone
  for (let left = 2; left > 0; left--) { await again.first().click(); await expect(again).toHaveCount(left - 1) }
  await expect(settings.getByLabel('Token name')).toHaveValue('kept')
  await to('General')
  await again.click()
  await all()
})

test('a page that gets no statuses at first draws the map and fills them in without a reload', async ({ page }) => {
  let refused = 0
  await page.route('**/api/events', (route) => route.abort()) // only the snapshot can bring a status
  await page.route('**/api/status', (route) => refused++ < 2 ? route.fulfill({ status: 503, json: { pending: true } }) : route.continue())
  await page.goto('/')
  await expect(page.getByRole('img', { name: /^fernhill\.example: unknown$/ })).toBeVisible()
  await expect(page.getByRole('img', { name: /^fernhill\.example: (ok|degraded|down|working)$/ })).toBeVisible({ timeout: 10_000 })
  expect(refused).toBe(3)
})
