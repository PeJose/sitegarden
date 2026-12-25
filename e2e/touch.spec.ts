import { expect, test, type CDPSession, type Page } from '@playwright/test'

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
type Pt = [number, number]

const open = async (page: Page, url = '/?still=1') => {
  await page.goto(url)
  await expect.poll(() => page.evaluate(() => window.__sgTiles?.drawn ?? 0), { timeout: 60_000 }).toBeGreaterThan(0)
  return page.context().newCDPSession(page)
}
const send = (cdp: CDPSession, type: 'touchStart' | 'touchMove' | 'touchEnd', ...points: Pt[]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x: Math.round(x), y: Math.round(y), id })) })
const tap = async (cdp: CDPSession, ...at: Pt[]) => { await send(cdp, 'touchStart', ...at); await send(cdp, 'touchEnd') }
const swipe = async (cdp: CDPSession, [x, y]: Pt, dy: number) => {
  await send(cdp, 'touchStart', [x, y])
  for (let i = 1; i <= 8; i++) await send(cdp, 'touchMove', [x, y + dy * i / 8])
  await send(cdp, 'touchEnd')
}
const view = (page: Page) => page.evaluate(() => window.__sgTiles!.view)
const still = async (page: Page) => { // the view once nothing moves it any more
  let last = ''
  await expect.poll(async () => { const now = JSON.stringify(await view(page)), same = now === last; last = now; return same }, { intervals: [300] }).toBe(true)
  return JSON.parse(last) as { x: number; y: number; zoom: number }
}
const pin = (page: Page, id: string) => page.locator(`[data-pin="${id}"] .pin`)
const centre = async (page: Page, id: string): Promise<Pt> => { const b = (await pin(page, id).boundingBox())!; return [b.x + b.width / 2, b.y + b.height / 2] }
const details = (page: Page, name = 'fernhill.example') => page.getByRole('complementary', { name: `${name} details` })
const menu = (page: Page) => page.getByRole('region', { name: 'Menu' })
const world = (v: { x: number; y: number; zoom: number }, [x, y]: Pt): Pt => [(x - v.x) / v.zoom, (y - v.y) / v.zoom]
const near = (a: Pt, b: Pt, by = 1.5) => { expect(Math.abs(a[0] - b[0])).toBeLessThan(by); expect(Math.abs(a[1] - b[1])).toBeLessThan(by) }
// A spot of the map with nothing on it and no pin within reach.
const empty = (page: Page) => page.evaluate(() => {
  const pins = [...document.querySelectorAll('.pin, .tower svg')].map((p) => p.getBoundingClientRect()).map((b) => [b.x + b.width / 2, b.y + b.height / 2])
  for (let y = 160; y < innerHeight - 100; y += 20) for (let x = 120; x < innerWidth - 100; x += 20) {
    if (document.elementFromPoint(x, y)?.closest('.pane') && pins.every(([a, b]) => Math.hypot(a - x, b - y) > 70)) return [x, y] as [number, number]
  }
  throw new Error('no empty spot')
})

test('a tap near a pin opens its details at once, and two close pins stay apart', async ({ page }) => {
  const cdp = await open(page)
  const [x, y] = await centre(page, 'fernhill-site')
  await tap(cdp, [x - 14, y + 14])
  await expect(details(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(details(page)).toBeHidden()

  await page.getByRole('button', { name: 'Zoom out' }).click()
  await still(page)
  const beside = async (id: string, other: string, px: number): Promise<Pt> => { const a = await centre(page, id), b = await centre(page, other), k = px / Math.hypot(b[0] - a[0], b[1] - a[1]); expect(k).toBeLessThan(0.5); return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k] }
  await tap(cdp, await beside('fernhill-site', 'fernhill-repo', 18))
  await expect(details(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await still(page)
  await tap(cdp, await beside('fernhill-repo', 'fernhill-site', 18))
  await expect(details(page, 'acme/fernhill')).toBeVisible()
})

test('node details close by swipe, a tap on the map, the button and Esc, and a short drag brings them back', async ({ page }) => {
  const cdp = await open(page), sheet = details(page), show = async () => { await still(page); await tap(cdp, await centre(page, 'fernhill-site')); await expect(sheet).toBeVisible(); await sheet.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished))) }
  await show()
  const box = (await sheet.boundingBox())!
  expect(Math.round(box.y + box.height)).toBe(844)
  await still(page)
  expect((await centre(page, 'fernhill-site'))[1]).toBeLessThan(box.y - 20)
  await swipe(cdp, [195, box.y + 20], 30)
  await expect.poll(async () => (await sheet.boundingBox())!.y).toBe(box.y)
  await swipe(cdp, [195, box.y + 20], 160)
  await expect(sheet).toBeHidden()

  await show()
  await swipe(cdp, [195, box.y + 180], 160) // on the content, which has nothing to scroll here
  await expect(sheet).toBeHidden()

  await show()
  const v = await still(page)
  await tap(cdp, [60, box.y - 40])
  await expect(sheet).toBeHidden()
  expect(await still(page)).toEqual(v)

  await show()
  await sheet.getByRole('button', { name: 'Close details' }).tap()
  await expect(sheet).toBeHidden()

  await show()
  await page.keyboard.press('Tab') // the sheet has the focus, and the button is the first thing in it
  await expect(sheet.getByRole('button', { name: 'Close details' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(sheet).toBeHidden()
  await expect(page.locator('[data-pin="fernhill-site"]')).toBeFocused()

  await show()
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
})

test('a pin from a list flies above the sheet, and tall details scroll inside it', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  const cdp = await open(page, '/?still=1&panel=inventory')
  await page.getByRole('region', { name: 'All services' }).getByRole('button', { name: /copperleaf\.example/ }).tap()
  const sheet = details(page, 'copperleaf.example')
  await expect(sheet).toBeVisible()
  expect((await still(page)).zoom).toBeCloseTo(1.4)
  const box = (await sheet.boundingBox())!, [x, y] = await centre(page, 'copperleaf-site')
  expect(box.y).toBeGreaterThan(200)
  expect(x).toBeGreaterThan(20); expect(x).toBeLessThan(300)
  expect(y).toBeGreaterThan(76); expect(y).toBeLessThan(box.y - 20)

  const body = sheet.locator('.body')
  await body.evaluate((el) => { el.append(Object.assign(document.createElement('div'), { style: 'height: 400px; flex: none' })) })
  await expect(body).toHaveCSS('touch-action', 'pan-y pinch-zoom')
  await swipe(cdp, [160, box.y + 280], -120)
  await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBeGreaterThan(50)
  await swipe(cdp, [160, box.y + 200], 60)
  await expect(sheet).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Close details' })).toBeInViewport()
})

test('a double tap zooms in around the finger, held and dragged it zooms with it, and a pin tapped twice only opens', async ({ page }) => {
  const cdp = await open(page), at = await empty(page), v = await still(page)
  await tap(cdp, at); await tap(cdp, at)
  const zoomed = await still(page)
  expect(zoomed.zoom).toBeCloseTo(v.zoom * 2, 3)
  near(world(zoomed, at), world(v, at))

  await tap(cdp, at)
  await send(cdp, 'touchStart', at)
  for (let i = 1; i <= 6; i++) await send(cdp, 'touchMove', [at[0], at[1] - 10 * i])
  await send(cdp, 'touchEnd')
  const dragged = await still(page)
  expect(dragged.zoom).toBeCloseTo(zoomed.zoom * 2 ** -0.5, 2)
  near(world(dragged, at), world(zoomed, at))

  await page.reload()
  await expect(pin(page, 'fernhill-site')).toBeVisible()
  const before = await still(page), p = await centre(page, 'fernhill-site')
  await tap(cdp, p); await tap(cdp, p)
  await expect(details(page)).toBeVisible()
  expect((await still(page)).zoom).toBe(before.zoom)
})

test('a tap with two fingers zooms out, a pinch zooms with the fingers, and one finger pans', async ({ page }) => {
  const cdp = await open(page), [x, y] = await empty(page), a: Pt = [x - 40, y], b: Pt = [x + 40, y]
  await tap(cdp, a); await tap(cdp, a)
  const v = await still(page)
  await tap(cdp, a, b)
  const out = await still(page)
  expect(out.zoom).toBeCloseTo(v.zoom / 2, 3)

  await send(cdp, 'touchStart', a, b)
  for (let i = 1; i <= 8; i++) await send(cdp, 'touchMove', [a[0] - 5 * i, y], [b[0] + 5 * i, y])
  await send(cdp, 'touchEnd')
  const pinched = await still(page)
  expect(pinched.zoom).toBeCloseTo(out.zoom * 2, 1)

  await send(cdp, 'touchStart', a)
  for (let i = 1; i <= 8; i++) await send(cdp, 'touchMove', [a[0] + 5 * i, y + 5 * i])
  await send(cdp, 'touchEnd')
  const panned = await still(page)
  expect(panned.zoom).toBe(pinched.zoom)
  near([panned.x - pinched.x, panned.y - pinched.y], [40, 40])
  await expect(page.getByRole('complementary')).toHaveCount(0)
})

test('with reduced motion a zoom step is there at once', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await open(page)
  const seen = await page.evaluate(async () => {
    const zooms = new Set<number>()
    document.querySelector<HTMLElement>('[aria-label="Zoom in"]')!.click()
    for (let i = 0; i < 20; i++) { await new Promise(requestAnimationFrame); zooms.add(Number(/scale\(([\d.]+)/.exec(document.querySelector<HTMLElement>('.viewport')!.style.transform)![1])) }
    return zooms.size
  })
  expect(seen).toBeLessThanOrEqual(2) // the first frame may still show the old one
})

for (const [width, height] of [[844, 390], [667, 375]]) test(`held sideways at ${width}x${height} the sheets leave the map free, clear of the notch`, async ({ page }) => {
  await page.setViewportSize({ width, height })
  await (await page.context().newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', { insets: { left: 44, right: 44, bottom: 21 } })
  const cdp = await open(page), free = width * 0.35
  expect(await page.locator('.pane').boundingBox()).toEqual({ x: 0, y: 0, width, height })
  const clear = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('button:not(.tower), a, input')].filter((e) => e.checkVisibility({ visibilityProperty: true }) && !e.closest('[inert]')).map((e) => [e.getAttribute('aria-label') ?? e.textContent, e.getBoundingClientRect()] as const).filter(([, b]) => b.left < 44 || b.right > innerWidth - 44).map(([n]) => n))
  expect(await clear()).toEqual([])
  await page.getByRole('button', { name: 'Show the menu' }).tap()
  await expect.poll(async () => (await menu(page).boundingBox())!.y).toBeLessThan(20)
  let box = (await menu(page).boundingBox())!
  expect(width - box.x - box.width).toBeGreaterThan(free)
  expect(await clear()).toEqual([])
  await menu(page).getByRole('button', { name: 'All services →' }).tap()
  const list = page.getByRole('region', { name: 'All services' })
  box = (await list.boundingBox())!
  expect(width - box.x - box.width).toBeGreaterThan(width * 0.25)
  expect(box.y + box.height).toBeLessThanOrEqual(height)
  expect(await clear()).toEqual([])
  await list.getByRole('button', { name: /fernhill\.example/ }).tap()
  await expect(details(page)).toBeVisible()
  await still(page)
  box = (await details(page).boundingBox())!
  expect(width - box.x - box.width).toBeGreaterThan(free)
  const [x, y] = await centre(page, 'fernhill-site')
  expect(x).toBeGreaterThan(box.x + box.width + 20); expect(x).toBeLessThan(width - 100)
  expect(y).toBeGreaterThan(70); expect(y).toBeLessThan(height - 20)
  expect(await clear()).toEqual([])
  await swipe(cdp, [box.x + 150, box.y + 20], 120)
  await expect(details(page)).toBeHidden()
})

test('turning the phone keeps the place, the open node and the menu', async ({ page }) => {
  const cdp = await open(page), at = await empty(page)
  await tap(cdp, at); await tap(cdp, at)
  const v = await still(page)
  await page.setViewportSize({ width: 844, height: 390 })
  const turned = await still(page)
  expect(turned.zoom).toBe(v.zoom)
  near(world(turned, [422, 195]), world(v, [195, 422]))
  await page.setViewportSize({ width: 390, height: 844 })
  near(world(await still(page), [195, 422]), world(v, [195, 422]))

  await page.getByRole('button', { name: 'Show the menu' }).tap()
  await page.setViewportSize({ width: 844, height: 390 })
  await expect(page.getByRole('button', { name: 'Hide the menu' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 390, height: 844 })

  await page.goto('/?still=1&select=copperleaf-site')
  const sheet = details(page, 'copperleaf.example')
  await expect(sheet).toBeVisible()
  await page.setViewportSize({ width: 844, height: 390 })
  await still(page)
  await expect(sheet).toBeVisible()
  const box = (await sheet.boundingBox())!, [x, y] = await centre(page, 'copperleaf-site')
  expect(x).toBeGreaterThan(box.x + box.width + 20); expect(x).toBeLessThan(844)
  expect(y).toBeGreaterThan(70); expect(y).toBeLessThan(390)
})

// What answers a finger 21 px beside the middle of each thing that can be tapped; pseudo-elements that enlarge a target count.
// Not the watchtower: like the pins it is picked by the pane, which looks for the nearest one within 22 px (lanterns.spec.ts taps beside it).
const small = (page: Page) => page.evaluate(async () => {
  const bad: string[] = []
  for (const e of document.querySelectorAll<HTMLElement>('button:not(.tower), a, input:not([type=checkbox]), label.switch')) {
    if (!e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || e.closest('[inert]')) continue
    e.scrollIntoView({ block: 'center', behavior: 'instant' })
    const b = e.getBoundingClientRect(), x = b.x + b.width / 2, y = b.y + b.height / 2, hits = (dx: number, dy: number) => { const t = document.elementFromPoint(x + dx, y + dy); return !!t && (e.contains(t)) }
    if (!hits(0, 0)) continue // behind a sheet
    if (![[-21, 0], [21, 0], [0, -21], [0, 21]].every(([dx, dy]) => hits(dx, dy))) bad.push(`${e.getAttribute('aria-label') ?? e.textContent} ${Math.round(b.width)}x${Math.round(b.height)}`)
    if (e.matches('input') && parseFloat(getComputedStyle(e).fontSize) < 16) bad.push(`${e.getAttribute('aria-label')} has small text`)
  }
  return bad
})
const cut = (page: Page) => page.evaluate(() => [document.documentElement, ...document.querySelectorAll<HTMLElement>('.sheet, .hero-body, .pop .body, .irow, .irow *, .kv dd, .btn')].filter((e) => e.checkVisibility() && (e.scrollWidth > e.clientWidth && e.clientWidth > 0 || e.getBoundingClientRect().right > innerWidth + 0.5)).map((e) => `${e.className} ${e.textContent!.slice(0, 40)}`))

for (const [width, height] of [[320, 568], [667, 375]]) test(`everything can be tapped and nothing is cut at ${width}x${height}`, async ({ page }) => {
  await page.setViewportSize({ width, height })
  await page.route('**/api/status', async (route) => {
    const body = await (await route.fetch()).json()
    for (const [id, node] of Object.entries<{ status: string }>(body.nodes)) node.status = id === 'copperleaf-site' ? 'down' : 'ok'
    await route.fulfill({ json: body })
  })
  const check = async () => { expect(await small(page)).toEqual([]); expect(await cut(page)).toEqual([]) }
  await open(page)
  await page.getByRole('button', { name: /^Theme/ }).tap()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'night')
  await check()
  await page.getByRole('button', { name: /^Theme/ }).tap() // back to light: on a slow machine the server draws the night map much later
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await page.getByRole('button', { name: '1 need attention' }).tap()
  await expect(page.getByRole('menuitem')).toHaveCount(1)
  await check()
  await page.getByRole('button', { name: '1 need attention' }).tap()
  await page.getByRole('button', { name: 'Show the menu' }).tap()
  await menu(page).evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
  await check()
  for (const panel of ['inventory', 'links', 'checks']) { await open(page, `/?still=1&panel=${panel}`); await expect(page.locator('.sheet')).toBeVisible(); await check() }
  await open(page, '/?still=1&select=fernhill-site')
  await details(page).evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
  await check()
  for (const [at, text] of [['', 'All well'], ['/general', 'What changed in it'], ['/notifications', 'Other devices'], ['/integrations', 'essentials'], ['/security', 'Who did what'], ['/advanced', 'Demo mode']]) {
    await page.goto(`/settings${at}`)
    await expect(page.getByRole('region', { name: 'Settings' })).toContainText(text)
    await check()
  }
})

const settled = (page: Page, name?: string) => details(page, name).evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
const drag = async (cdp: CDPSession, from: Pt, to: Pt) => { await send(cdp, 'touchStart', from); for (let i = 1; i <= 8; i++) await send(cdp, 'touchMove', [from[0] + (to[0] - from[0]) * i / 8, from[1] + (to[1] - from[1]) * i / 8]); await send(cdp, 'touchEnd') }
// Pans until the pin is at `to`, which zooms in first so that the edge of the map is far.
const bring = async (page: Page, cdp: CDPSession, id: string, to: Pt) => {
  const { zoom: from } = await still(page)
  while ((await still(page)).zoom < Math.min(from * 2, 2.4)) await page.getByRole('button', { name: 'Zoom in' }).click() // how far, not how often: a zoom that has not begun yet looks like one that is over
  for (let i = 0; i < 6; i++) {
    const at = await centre(page, id), dx = to[0] - at[0], dy = to[1] - at[1], k = Math.min(1, 200 / Math.hypot(dx, dy))
    if (Math.hypot(dx, dy) < 4) return
    if (Math.hypot(dx, dy) < 14) await drag(cdp, [150, 300], [150 + 40, 300]) // too short for a drag of its own
    else await drag(cdp, [195 - dx * k / 2, 430 - dy * k / 2], [195 + dx * k / 2, 430 + dy * k / 2])
    await still(page)
  }
  throw new Error('the pin did not get there')
}

test('a tap on a pin never reaches the details that open under the finger, one tap or two', async ({ page, context }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await context.route(/^https:/, (route) => route.abort())
  let opened = 0
  context.on('page', () => { opened++ })
  const cdp = await open(page)
  const clicks = () => page.evaluate(() => (window as unknown as { clicks: string[] }).clicks)
  await page.evaluate(() => { const w = window as unknown as { clicks: string[] }; w.clicks = []; addEventListener('click', (e) => w.clicks.push((e.target as HTMLElement).textContent!), true) })
  await tap(cdp, await centre(page, 'fernhill-site'))
  await expect(details(page)).toBeVisible()
  const targets: Pt[] = []
  for (const button of [details(page).getByRole('link').first(), details(page).getByRole('button', { name: 'Close details' })]) { const b = (await button.boundingBox())!; targets.push([b.x + b.width / 2, b.y + b.height / 2]) }
  await page.keyboard.press('Escape')
  for (const [i, to] of targets.entries()) {
    if (i) { await page.reload(); await expect(pin(page, 'fernhill-site')).toBeVisible(); await page.evaluate(() => { const w = window as unknown as { clicks: string[] }; w.clicks = []; addEventListener('click', (e) => w.clicks.push((e.target as HTMLElement).textContent!), true) }) }
    await bring(page, cdp, 'fernhill-site', to)
    await page.evaluate(() => { (window as unknown as { clicks: string[] }).clicks.length = 0 })
    await tap(cdp, to)
    await expect(details(page)).toBeVisible()
    await page.waitForTimeout(400)
    expect(await clicks()).toEqual([])
    await page.keyboard.press('Escape')
    await expect(details(page)).toBeHidden()
    await bring(page, cdp, 'fernhill-site', to)
    await tap(cdp, to); await page.waitForTimeout(100); await tap(cdp, to)
    await page.waitForTimeout(500)
    await expect(details(page)).toBeVisible()
  }
  expect(opened).toBe(0)
  const link = (await details(page).getByRole('link').first().boundingBox())!
  await tap(cdp, [link.x + 20, link.y + 20]) // meant, once the sheet is there
  await expect.poll(() => opened).toBe(1)
})

test('two taps on a low pin leave its details open while the sheet rises', async ({ page }) => {
  const cdp = await open(page)
  for (const gap of [60, 160, 240]) {
    await page.reload()
    await expect(pin(page, 'fernhill-site')).toBeVisible()
    await bring(page, cdp, 'fernhill-site', [195, 690])
    const at = await centre(page, 'fernhill-site'), { zoom } = await view(page)
    await tap(cdp, at); await page.waitForTimeout(gap); await tap(cdp, at)
    await page.waitForTimeout(600)
    await expect(details(page)).toBeVisible()
    expect((await still(page)).zoom).toBe(zoom)
    expect((await centre(page, 'fernhill-site'))[1]).toBeLessThan((await details(page).boundingBox())!.y - 20)
  }
})

test('a near miss and then a tap on the pin opens it, a rolling finger still taps, a cancelled touch does nothing', async ({ page }) => {
  const cdp = await open(page), [x, y] = await centre(page, 'fernhill-site'), { zoom } = await view(page)
  await send(cdp, 'touchStart', [x, y])
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] })
  await page.waitForTimeout(300)
  await expect(page.getByRole('complementary')).toHaveCount(0)

  await tap(cdp, [x + 30, y + 5]); await page.waitForTimeout(100); await tap(cdp, [x, y])
  await expect(details(page)).toBeVisible()
  expect((await still(page)).zoom).toBe(zoom)
  await page.keyboard.press('Escape')
  await still(page)

  const at = await centre(page, 'fernhill-site')
  await send(cdp, 'touchStart', at); await send(cdp, 'touchMove', [at[0] + 8, at[1]]); await send(cdp, 'touchEnd')
  await expect(details(page)).toBeVisible()
})

test('a swipe down on details that scroll does not close them, and a mouse moves the sheet only with its button held', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  const cdp = await open(page, '/?still=1&select=fernhill-site'), sheet = details(page), body = sheet.locator('.body')
  await settled(page)
  await body.evaluate((el) => { el.append(Object.assign(document.createElement('div'), { style: 'height: 400px; flex: none' })) })
  await expect(body).toHaveCSS('touch-action', 'pan-y pinch-zoom')
  const { y } = (await sheet.boundingBox())!, top = () => body.evaluate((el) => el.scrollTop)
  await body.evaluate((el) => { el.scrollTop = 200 })
  await swipe(cdp, [160, y + 180], 120)
  await expect.poll(top).toBeLessThan(150)
  await body.evaluate((el) => { el.scrollTop = 0 })
  await swipe(cdp, [160, y + 180], 120) // at its top already
  await page.mouse.move(160, y + 180); await page.mouse.down(); await page.mouse.move(160, y + 300, { steps: 6 }); await page.mouse.up()
  await page.waitForTimeout(400)
  await expect(sheet).toBeVisible()
  expect((await sheet.boundingBox())!.y).toBe(y)

  await page.mouse.move(160, y + 3); await page.mouse.down(); await page.mouse.move(160, y - 2) // let go above the sheet
  await page.mouse.up()
  await page.mouse.move(160, y + 60, { steps: 6 })
  await page.waitForTimeout(400)
  expect((await sheet.boundingBox())!.y).toBe(y)
  await page.mouse.move(160, y + 20); await page.mouse.down({ button: 'right' }); await page.mouse.move(160, y + 120, { steps: 6 }); await page.mouse.up({ button: 'right' })
  await page.waitForTimeout(400)
  await expect(sheet).toBeVisible()
  await page.mouse.move(160, y + 20); await page.mouse.down(); await page.mouse.move(160, y + 120, { steps: 6 }); await page.mouse.up()
  await expect(sheet).toBeHidden()
})

test('the keyboard focus stays with what is on top: details, menu, Settings', async ({ page }) => {
  const cdp = await open(page), focus = () => page.evaluate(() => { const e = document.activeElement!; return e.closest('.sheet.wide') ? 'settings' : e.closest('.pop') ? 'details' : e.closest('.hero') ? 'menu' : e.closest('.app') ? 'behind' : 'page' })
  const tabs = async (key: string) => { const seen = new Set<string>(); for (let i = 0; i < 30; i++) { await page.keyboard.press(key); seen.add(await focus()) } return [...seen].filter((s) => s !== 'page') }
  await tap(cdp, await centre(page, 'fernhill-site'))
  await settled(page)
  await expect.poll(focus).toBe('details')
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-pin="fernhill-site"]')).toBeFocused()

  await page.getByRole('button', { name: 'Show the menu' }).tap()
  await expect(page.getByRole('button', { name: 'Hide the menu' })).toBeFocused()
  expect(await tabs('Shift+Tab')).toEqual(['menu'])
  await menu(page).getByRole('combobox', { name: 'Command' }).fill('nonsense')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('status').filter({ hasText: 'Try' })).toBeVisible() // not inside what is inert
  await page.keyboard.press('Escape')

  await page.goto('/settings/advanced?still=1&select=fernhill-site')
  await expect(page.getByRole('region', { name: 'Settings' })).toContainText('Demo mode')
  await page.waitForTimeout(500)
  expect(await focus()).toBe('page')
  expect(await tabs('Tab')).toEqual(['settings'])
})

test('the close button of Settings covers no text wherever the page is scrolled', async ({ page }) => {
  for (const [width, height] of [[320, 568], [667, 375]]) {
    await page.setViewportSize({ width, height })
    await page.goto('/settings/advanced')
    await expect(page.getByRole('region', { name: 'Settings' })).toContainText('Backup')
    const covered = await page.evaluate(() => {
      const inner = document.querySelector<HTMLElement>('.sheet.wide .inner')!, x = document.querySelector('.sheet.wide .x')!.getBoundingClientRect(), bad = new Set<string>()
      for (let top = 0; top <= inner.scrollHeight - inner.clientHeight; top += 10) {
        inner.scrollTop = top
        const box = inner.getBoundingClientRect(), walk = document.createTreeWalker(inner, NodeFilter.SHOW_TEXT)
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          if (n.parentElement!.closest('.x')) continue
          const range = document.createRange(); range.selectNodeContents(n)
          for (const r of range.getClientRects()) if (r.right > x.left && r.left < x.right && Math.min(r.bottom, box.bottom) > x.top && Math.max(r.top, box.top) < Math.min(x.bottom, r.bottom)) bad.add(n.textContent!)
        }
      }
      return { bad: [...bad], room: inner.scrollHeight - inner.clientHeight }
    })
    expect(covered.room).toBeGreaterThan(100)
    expect(covered.bad).toEqual([])
  }
})

test('the on-screen keyboard does not change the layout under a text, and leaving the text decides again', async ({ browser, baseURL }) => {
  const page = await browser.newPage({ baseURL, viewport: { width: 1024, height: 700 }, hasTouch: true, isMobile: true })
  await page.goto('/?still=1')
  const input = page.getByRole('combobox', { name: 'Command' })
  await input.tap()
  await page.keyboard.type('open fern')
  await page.setViewportSize({ width: 1024, height: 420 }) // what a keyboard does that resizes the page
  await page.waitForTimeout(700)
  await expect(input).toBeFocused()
  await page.keyboard.type('hill')
  await expect(input).toHaveValue('open fernhill')
  await expect(page.locator('html')).not.toHaveClass(/phone/)
  await input.evaluate((el: HTMLInputElement) => el.blur())
  await expect(page.locator('html')).toHaveClass(/phone sideways/)
  await expect(page.getByRole('button', { name: 'Show the menu' })).toBeVisible()
  await page.setViewportSize({ width: 1024, height: 700 })
  await expect(page.locator('html')).not.toHaveClass(/phone/)
  await expect(page.getByRole('button', { name: 'Hide the menu' })).toBeVisible()

  await input.tap()
  await page.setViewportSize({ width: 1024, height: 420 })
  await page.touchscreen.tap(700, 200) // a tap on the map closes the keyboard, like anywhere else
  await expect(input).not.toBeFocused()
  await page.setViewportSize({ width: 1024, height: 700 })
  await page.waitForTimeout(700)
  await expect(page.locator('html')).not.toHaveClass(/phone/)
  await page.close()
})

test('turning the phone while typing changes the layout at once and keeps the text', async ({ browser, baseURL }) => {
  const page = await browser.newPage({ baseURL, viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true })
  await page.goto('/?still=1')
  await page.getByRole('button', { name: 'Show the menu' }).tap()
  const input = page.getByRole('combobox', { name: 'Command' })
  await input.tap()
  await page.keyboard.type('open fern')
  await expect(page.locator('html')).toHaveClass(/sideways/)
  await page.setViewportSize({ width: 320, height: 568 })
  await expect(page.locator('html')).not.toHaveClass(/sideways/)
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('open fern')
  const run = (await page.getByRole('button', { name: 'Run' }).boundingBox())!
  expect(run.x + run.width).toBeLessThanOrEqual(320)
  await page.close()
})

test('closing Settings on a phone puts the focus back on its button', async ({ browser, baseURL }) => {
  const page = await browser.newPage({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  await page.goto('/?still=1')
  await page.getByRole('button', { name: 'Settings' }).press('Enter')
  await expect(page.getByRole('region', { name: 'Settings' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Settings' })).toBeFocused()
  await page.close()
})

test('a low window with a mouse keeps the desktop layout', async ({ browser, baseURL }) => {
  const page = await browser.newPage({ baseURL, viewport: { width: 1200, height: 450 }, hasTouch: false, isMobile: false })
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Hide the menu' })).toBeVisible()
  await expect(page.locator('html')).not.toHaveClass(/phone/)
  await page.close()
})
