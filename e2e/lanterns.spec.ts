import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'

// The event stream is the test's own here (`emit`), so what is on its way and when it ends is exact.
type Flow = { id: string; kind: string; node: string; to: string; edgeId: string; t0: number }
const flow = (ago = 0): Flow => ({ id: 'run', kind: 'deploy', node: 'fernhill-repo', to: 'fernhill-site', edgeId: 'fernhill-repo>fernhill-site', t0: Date.now() - ago })
const VERSION = JSON.parse(readFileSync('package.json', 'utf8')).version as string
declare global { interface Window { __emit: (type: string, data: object) => void; __again: () => void; __raf: number } }

async function open(page: Page, flows: Flow[] = [], url = '/') {
  const server = { flows }
  await page.addInitScript(() => {
    let id = 1e9
    window.EventSource = class extends EventTarget {
      static OPEN = 1; static CLOSED = 2
      readyState = 0; onopen?: () => void
      constructor() {
        super()
        window.__emit = (type, data) => this.dispatchEvent(new MessageEvent(type, { data: JSON.stringify(data), lastEventId: String(++id) }))
        window.__again = () => { this.readyState = 1; this.onopen?.() } // the stream broke and is back
        setTimeout(window.__again)
      }
      close() { this.readyState = 2 }
    } as never
    window.__raf = 0
    const ask = window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame = (f) => { window.__raf++; return ask(f) }
  })
  await page.route('**/api/status', async (route) => {
    const r = await route.fetch(), j = await r.json()
    for (const n of Object.values(j.nodes) as { status: string }[]) n.status = 'ok'
    await route.fulfill({ json: { ...j, demo: false, flows: server.flows } })
  })
  await page.goto(url)
  await drawn(page)
  return server
}
const drawn = async (page: Page) => { await expect.poll(() => page.evaluate(() => window.__sgTiles?.drawn ?? 0), { timeout: 60_000 }).toBeGreaterThan(0); await page.waitForTimeout(1700) } // the quiet time after the stream opened
const emit = (page: Page, type: string, data: object) => page.evaluate(([t, d]) => window.__emit(t as string, d as object), [type, data] as const)
const finish = (page: Page, result: string) => emit(page, 'flow.finished', { ...flow(), t1: Date.now(), result })
const lantern = (page: Page) => page.locator('.stage .lantern'), way = (page: Page) => page.locator('.stage .way.deploy')
const place = (page: Page) => lantern(page).evaluate((el) => { const m = new DOMMatrix(getComputedStyle(el).transform); return [m.e, m.f] as [number, number] })
const apart = ([a, b]: [number, number], [c, d]: [number, number]) => Math.hypot(a - c, b - d)
const empty = async (page: Page) => { await expect(page.locator('.stage > *')).toHaveCount(0, { timeout: 8000 }); expect(await page.evaluate(() => document.querySelector('.stage')!.getAnimations({ subtree: true }).length)).toBe(0) }
const details = (page: Page, name: string) => page.getByRole('complementary', { name: `${name} details` })

test.beforeAll(async ({ browser }) => { // the first map is drawn by the server, which says on the real stream when it is there
  test.setTimeout(120_000)
  const page = await browser.newPage()
  await page.goto('/')
  await expect.poll(() => page.evaluate(() => window.__sgTiles?.drawn ?? 0), { timeout: 100_000 }).toBeGreaterThan(0)
  await page.close()
})

test('a deploy sends a lantern along its path; it glows green at the site and is gone', async ({ page }) => {
  await open(page)
  await empty(page)
  await emit(page, 'flow.started', flow())
  await expect(lantern(page)).toHaveCount(1)
  await page.waitForTimeout(600)
  const a = await place(page)
  await page.waitForTimeout(800)
  expect(apart(a, await place(page))).toBeGreaterThan(5)
  await finish(page, 'ok')
  await expect(page.locator('.stage .lantern.good')).toHaveCount(1)
  await expect(page.locator('.stage .bloom.good')).toHaveCount(1)
  await empty(page)
})

test('a failed deploy ends in red where it is, a cancelled one without a colour', async ({ page }) => {
  await open(page, [flow(1500)])
  await finish(page, 'failed')
  await expect(page.locator('.stage .lantern.bad')).toHaveCount(1)
  await empty(page)
  await emit(page, 'flow.started', { ...flow(), id: 'second' })
  await expect(lantern(page)).toHaveCount(1)
  await emit(page, 'flow.finished', { ...flow(), id: 'second', result: 'cancelled' })
  await page.waitForTimeout(100)
  await expect(page.locator('.stage .good, .stage .bad')).toHaveCount(0)
  await empty(page)
})

test('a page opened or loaded again in the middle of a deploy shows the lantern where it is by then', async ({ page }) => {
  await open(page, [flow(1000)])
  await expect(lantern(page)).toHaveCount(1)
  await page.addInitScript(() => { // the first frame with the lantern comes late, as on a busy phone: that must not hold the lantern back
    new MutationObserver((_l, o) => {
      if (!document.querySelector('.stage .lantern')) return
      o.disconnect()
      for (const t = performance.now(); performance.now() - t < 500;);
    }).observe(document, { childList: true, subtree: true })
  })
  await page.reload()
  await drawn(page)
  await expect(lantern(page)).toHaveCount(1)
  // One round takes `duration`, and it began when the deploy did. Its start, not where it is now: that is as old as the last frame.
  const off = await page.evaluate(async () => {
    const { t0 } = (await (await fetch('/api/status')).json()).flows[0], a = document.querySelector('.stage .lantern')!.getAnimations()[0], ms = Number(a.effect!.getTiming().duration)
    await a.ready
    const d = (((performance.now() - Number(a.startTime) - (Date.now() - t0)) % ms) + ms) % ms
    return Math.min(d, ms - d)
  })
  expect(off).toBeLessThan(50)
})

test('an end the page did not hear: the lantern goes when the server answers, and one that began meanwhile is there', async ({ page }) => {
  const server = await open(page, [flow(1000)])
  await expect(lantern(page)).toHaveCount(1)
  server.flows = []
  await page.evaluate(() => window.__again())
  await empty(page)
  server.flows = [{ ...flow(3000), id: 'later' }]
  await page.evaluate(() => window.__again())
  await expect(lantern(page)).toHaveCount(1)
})

test('no lantern while the server is away, nor after hours in the background before it has answered', async ({ page }) => {
  const server = await open(page, [flow(1000)])
  await expect(lantern(page)).toHaveCount(1)
  const gone = (r: import('@playwright/test').Route) => r.abort()
  await page.route('**/api/status', gone)
  await page.evaluate(() => window.__again())
  await empty(page)
  await page.unroute('**/api/status', gone)
  await page.evaluate(() => window.__again())
  await expect(lantern(page)).toHaveCount(1)

  let answer = () => {}
  const held = new Promise<void>((r) => { answer = r })
  await page.route('**/api/status', async (r) => { await held; await r.fallback() })
  await page.evaluate(() => {
    const hide = (h: boolean) => { Object.defineProperty(document, 'hidden', { configurable: true, value: h }); document.dispatchEvent(new Event('visibilitychange')) }, now = Date.now
    hide(true)
    Date.now = () => now() + 3 * 3_600_000
    hide(false)
  })
  await page.waitForTimeout(500)
  await empty(page)
  server.flows = [{ ...flow(), id: 'later' }]
  answer()
  await expect(lantern(page)).toHaveCount(1)
})

test('Settings over the map and a hidden tab stop it; it goes on afterwards, and not when it ended meanwhile', async ({ page }) => {
  await open(page, [flow(1000)])
  const hide = (on: boolean) => page.evaluate((h) => { Object.defineProperty(document, 'hidden', { configurable: true, value: h }); document.dispatchEvent(new Event('visibilitychange')) }, on)
  await hide(true)
  await empty(page)
  await emit(page, 'check.same', { node: 'fernhill-site', check: 'mock#0' })
  await page.waitForTimeout(700)
  await empty(page)
  await hide(false)
  await expect(lantern(page)).toHaveCount(1)
  await page.getByRole('button', { name: 'Settings' }).click()
  await empty(page)
  await page.keyboard.press('Escape')
  await expect(lantern(page)).toHaveCount(1)
  await page.getByRole('button', { name: 'Settings' }).click()
  await finish(page, 'ok')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
  await empty(page)
})

test('“Reduce motion: Always” in Settings stops what travels at once, also after a reload, and “By device” lets it go again', async ({ page }) => {
  await open(page, [flow(1000)])
  await expect(lantern(page)).toHaveCount(1)
  const pick = async (name: string, calm: boolean) => {
    await page.getByRole('button', { name: 'Settings' }).click()
    await page.getByRole('group', { name: 'Reduce motion' }).getByRole('button', { name }).click()
    expect(await page.evaluate(() => document.documentElement.classList.contains('calm'))).toBe(calm)
    await page.keyboard.press('Escape')
    await expect(way(page)).toHaveCount(1)
    await expect(lantern(page)).toHaveCount(calm ? 0 : 1)
  }
  await pick('Always', true)
  await page.reload()
  await expect(way(page)).toHaveCount(1)
  await expect(lantern(page)).toHaveCount(0)
  await pick('By device', false)
})

test('off the screen there is no lantern, and it is back with the map', async ({ page }) => {
  await open(page, [flow(1000)])
  const drag = async (dx: number) => { await page.mouse.move(640, 600); await page.mouse.down(); for (let i = 1; i <= 8; i++) await page.mouse.move(640 + dx * i / 8, 600); await page.waitForTimeout(120); await page.mouse.up() }
  const zoom = async (dy: number) => { await page.mouse.move(1000, 200); for (let i = 0; i < 10; i++) { await page.mouse.wheel(0, dy); await page.waitForTimeout(20) } }
  await zoom(-150)
  for (let i = 0; i < 6 && await way(page).count(); i++) await drag(-500)
  await empty(page)
  await zoom(300)
  await expect(lantern(page)).toHaveCount(1)
  await drag(60) // still held by the map afterwards
  await expect(lantern(page)).toHaveCount(1)
})

test('less motion: a steady glow instead of a lantern, also when it is chosen while the page is open', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await open(page, [flow(1000)])
  await expect(way(page)).toHaveCount(1)
  await expect(lantern(page)).toHaveCount(0)
  await emit(page, 'check.same', { node: 'fernhill-site', check: 'mock#0' })
  await page.waitForTimeout(700)
  await expect(page.locator('.stage .ping')).toHaveCount(0)
  expect(await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length)).toBe(0)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await expect(lantern(page)).toHaveCount(1)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(lantern(page)).toHaveCount(0)
  await finish(page, 'ok')
  await expect(page.locator('.stage .way.good')).toHaveCount(1)
  await empty(page)
})

test('a check that ran sends a dot to its node and back, a webhook a flash along its path', async ({ page }) => {
  await open(page)
  await emit(page, 'check.same', { node: 'fernhill-site', check: 'mock#0' })
  await emit(page, 'check.result', { node: 'copperleaf-site', check: 'mock#0', status: 'ok', ms: 90 })
  await expect(page.locator('.stage .ping')).toHaveCount(2)
  await empty(page)
  await emit(page, 'check.same', { node: 'fernhill-site', check: 'mock#0' })
  await page.waitForTimeout(1500)
  await empty(page) // they rest for a while now
  await emit(page, 'flow.pulse', { kind: 'webhook', node: 'fernhill-repo', to: 'fernhill-site', edgeId: 'fernhill-repo>fernhill-site' })
  await expect(page.locator('.stage .way.hook')).toHaveCount(1)
  await empty(page)
})

test('the checks of a real server are heard: a dot flies without anything being asked for', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.stage .ping').first()).toBeAttached({ timeout: 60_000 })
})

test('no component renders while anything moves, and nothing asks for frames; at rest nothing moves at all', async ({ page }) => {
  await open(page, [flow(1000)])
  await page.route('**/api/release', (route) => route.fulfill({ status: 503 }))
  const count = () => page.evaluate(() => [window.__sgRenders!, window.__raf])
  await emit(page, 'check.same', { node: 'fernhill-site', check: 'mock#0' })
  await emit(page, 'flow.pulse', { edgeId: 'fernhill-repo>fernhill-site' })
  await expect(page.locator('.stage .ping')).toHaveCount(1)
  const before = await count(), a = await place(page)
  await page.waitForTimeout(3000)
  expect(apart(a, await place(page))).toBeGreaterThan(5)
  expect(await count()).toEqual(before)
  await finish(page, 'ok')
  await empty(page)
  await page.waitForTimeout(500)
  const rest = await count()
  await page.waitForTimeout(2000)
  expect(await count()).toEqual(rest)
  expect(await page.evaluate(() => document.getAnimations().filter((x) => x.playState === 'running').length)).toBe(0)
})

test('?still=1 holds the lantern at one place', async ({ page }) => {
  await open(page, [flow(1000)], '/?still=1')
  const a = await place(page)
  await page.waitForTimeout(700)
  expect(await place(page)).toEqual(a)
  await page.reload()
  await drawn(page)
  expect(await place(page)).toEqual(a)
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0)
})

test('the watchtower on a desktop: a click or Enter opens its card; it counts nowhere', async ({ page, request }) => {
  await open(page)
  await expect(page.getByText('All 3 growing well').first()).toBeVisible()
  expect(Object.keys((await (await request.get('/api/status')).json()).nodes)).toHaveLength(3)
  const tower = page.getByRole('button', { name: /^Watchtower/ }), card = details(page, 'Watchtower')
  await tower.click()
  await expect(card).toContainText(VERSION)
  await expect(card).toContainText(/Running for\s*(less than a minute|\d+ (min|h))/)
  await expect(card).toContainText(/Last check/)
  await page.keyboard.press('Escape')
  await expect(card).toHaveCount(0)
  await tower.focus()
  await page.keyboard.press('Enter')
  await expect(card).toBeVisible()
  // The card hangs under its foot or stands on its roof, and leaves the building to be seen; also after a step closer.
  const apart = async () => { const c = (await card.boundingBox())!, t = (await page.locator('.tower svg').boundingBox())!, foot = t.y + t.height * 112 / 126; return Math.max(c.y - foot, t.y - (c.y + c.height)) }
  await expect.poll(apart).toBeGreaterThan(0)
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/card.png` })
  await page.getByRole('button', { name: 'Zoom in' }).click()
  await page.waitForTimeout(600)
  expect(await apart()).toBeGreaterThan(0)
})

for (const width of [390, 320]) test.describe(`on a phone, ${width} px`, () => {
  test.use({ viewport: { width, height: 760 }, hasTouch: true, isMobile: true })
  test('close by, a finger anywhere on the watchtower opens its card', async ({ page }) => {
    await open(page)
    const tower = page.locator('.tower svg'), box = async () => (await tower.boundingBox())!
    for (let i = 0; i < 12; i++) { const t = await box(); await page.mouse.move(t.x + t.width / 2, t.y + t.height / 2); await page.mouse.wheel(0, -120); await page.waitForTimeout(30) }
    await page.waitForTimeout(600)
    expect((await box()).height).toBeGreaterThan(100)
    for (const share of [0.08, 0.5, 0.93]) { // roof, middle, legs
      const t = await box()
      await page.touchscreen.tap(t.x + t.width / 2, t.y + t.height * share)
      await expect(details(page, 'Watchtower')).toBeVisible()
      await page.waitForTimeout(500)
      await page.keyboard.press('Escape')
      await expect(details(page, 'Watchtower')).toBeHidden()
      await page.waitForTimeout(400)
    }
  })
  test('taps reach the pins under a lantern, and the watchtower', async ({ page }) => {
    await open(page, [flow()])
    const on = page.locator('[data-pin="fernhill-repo"] .pin'), b = (await on.boundingBox())!, at: [number, number] = [b.x + b.width / 2, b.y + b.height / 2]
    await page.evaluate(() => { const a = document.querySelector('.stage .lantern')!.getAnimations()[0]; a.pause(); a.currentTime = Number(a.effect!.getTiming().duration) * 0.03 }) // right over the repo
    expect(await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('.stage'), at)).toBe(false)
    await page.touchscreen.tap(...at)
    await expect(details(page, 'acme/fernhill')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(details(page, 'acme/fernhill')).toBeHidden()
    await page.waitForTimeout(500)
    const t = (await page.locator('.tower svg').boundingBox())!
    await page.touchscreen.tap(t.x + t.width / 2, t.y + t.height / 2)
    await expect(details(page, 'Watchtower')).toContainText(VERSION)
    await page.keyboard.press('Escape')
    await expect(details(page, 'Watchtower')).toBeHidden()
    await page.waitForTimeout(500)
    const u = (await page.locator('.tower svg').boundingBox())!
    await page.touchscreen.tap(u.x + u.width / 2 - (38 / 92) * u.width - 4, u.y + u.height / 2) // a finger may miss the building by a little
    await expect(details(page, 'Watchtower')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
})
