import { expect, test, type Page } from '@playwright/test'

// The event stream is the test's own here (`emit`), and every node is healthy until a test says otherwise.
const EDGE = 'fernhill-repo>fernhill-site'
type W = Window & { __emit: (type: string, data: object) => void; __raf: number }
async function open(page: Page, url = '/', more: object = {}) {
  await page.addInitScript(() => {
    let id = 1e9
    window.EventSource = class extends EventTarget {
      static OPEN = 1; static CLOSED = 2
      readyState = 0; onopen?: () => void
      constructor() {
        super();
        (window as unknown as W).__emit = (type, data) => this.dispatchEvent(new MessageEvent(type, { data: JSON.stringify(data), lastEventId: String(++id) }))
        setTimeout(() => { this.readyState = 1; this.onopen?.() })
      }
      close() { this.readyState = 2 }
    } as never
    const w = window as unknown as W, ask = window.requestAnimationFrame.bind(window)
    w.__raf = 0
    window.requestAnimationFrame = (f) => { w.__raf++; return ask(f) }
  })
  await page.route('**/api/status', async (route) => {
    const r = await route.fetch(), j = await r.json()
    for (const n of Object.values(j.nodes) as { status: string }[]) n.status = 'ok'
    await route.fulfill({ json: { ...j, demo: false, flows: [], ...more } })
  })
  await page.goto(url)
  if (url.includes('boring')) await expect(page.locator('.b-node').first()).toBeVisible()
  else await expect.poll(() => page.evaluate(() => window.__sgTiles?.drawn ?? 0), { timeout: 60_000 }).toBeGreaterThan(0)
  await page.waitForTimeout(1700) // the quiet time after the stream opened
}
const emit = (page: Page, type: string, data: object) => page.evaluate(([t, d]) => (window as unknown as W).__emit(t as string, d as object), [type, data] as const)
const status = (page: Page, node: string, s: string) => emit(page, 'node.status', { node, status: s, since: Date.now() })
const renders = (page: Page) => page.evaluate(() => window.__sgRenders)
const pin = (page: Page, id: string) => page.locator(`[data-pin="${id}"]`)
const details = (page: Page, name = 'fernhill.example') => page.getByRole('complementary', { name: `${name} details` })
const veil = (page: Page) => page.locator('.veil'), bar = (page: Page) => page.getByRole('combobox', { name: 'Command' }), options = (page: Page) => page.getByRole('option')
const click = async (page: Page, id: string) => { const b = (await pin(page, id).locator('.pin').boundingBox())!; await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2) }
const above = (page: Page, id: string) => pin(page, id).evaluate((el) => Number(getComputedStyle(el).zIndex) > 1) // than the veil
const empty = (page: Page) => page.evaluate(() => {
  const pins = [...document.querySelectorAll('.pin, .tower svg')].map((p) => p.getBoundingClientRect())
  for (let y = 120; y < innerHeight - 150; y += 20) for (let x = innerWidth - 120; x > 60; x -= 20) if (document.elementFromPoint(x, y)?.closest('.pane') && pins.every((b) => Math.hypot(b.x + b.width / 2 - x, b.y + b.height / 2 - y) > 70)) return [x, y] as [number, number]
  throw new Error('no empty spot')
})

test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000)
  const page = await browser.newPage()
  await page.goto('/')
  await expect.poll(() => page.evaluate(() => window.__sgTiles?.drawn ?? 0), { timeout: 100_000 }).toBeGreaterThan(0)
  await page.close()
})

test.describe('desktop', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('a path whose last deploy failed is dashed, after a reload too, until one gets through; no tile is drawn for it', async ({ page }) => {
    await open(page, '/', { failed: [{ edgeId: EDGE, at: Date.now() - 720_000 }] })
    const broken = page.locator(`.broken[data-edge="${EDGE}"]`)
    await expect(broken).toHaveCount(1)
    expect(await broken.locator('.dash').evaluate((el) => getComputedStyle(el).strokeDasharray)).toMatch(/px, .*px/)
    await click(page, 'fernhill-site')
    await expect(details(page)).toContainText('The last deploy from acme/fernhill failed 12m ago')
    await page.reload()
    await expect(broken).toHaveCount(1)
    await page.waitForTimeout(1700)
    const drawn = await page.evaluate(() => window.__sgTiles!.drawn)
    await emit(page, 'flow.health', { kind: 'deploy', node: 'fernhill-repo', to: 'fernhill-site', edgeId: EDGE, failed: null })
    await expect(broken).toHaveCount(0)
    await emit(page, 'flow.health', { kind: 'deploy', node: 'fernhill-repo', to: 'fernhill-site', edgeId: EDGE, failed: Date.now() })
    await expect(broken).toHaveCount(1)
    expect(await page.evaluate(() => window.__sgTiles!.drawn)).toBe(drawn)
  })

  test('focus: the estate stays, the rest fades, a problem elsewhere does not; Esc closes the card, then the focus', async ({ page }) => {
    await open(page)
    await expect(veil(page)).toHaveCount(0)
    await click(page, 'fernhill-site')
    await expect(veil(page)).toHaveCount(1)
    expect([await above(page, 'fernhill-site'), await above(page, 'fernhill-repo'), await above(page, 'copperleaf-site')]).toEqual([true, true, false])
    for (const [s, seen] of [['down', true], ['paused', false], ['degraded', true]] as const) { // also when it comes while the rest is faded
      await status(page, 'copperleaf-site', s)
      await expect.poll(() => above(page, 'copperleaf-site')).toBe(seen)
    }
    await page.keyboard.press('Escape')
    await expect(details(page)).toHaveCount(0)
    await expect(veil(page)).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(veil(page)).toHaveCount(0)
    await click(page, 'fernhill-site')
    await expect(veil(page)).toHaveCount(1)
    await page.mouse.click(...await empty(page))
    await expect(veil(page)).toHaveCount(0)
    await expect(details(page)).toHaveCount(0)
  })

  test('at rest nothing is drawn and nothing renders, in focus and with a failed path too; a check is one breath', async ({ page }) => {
    await open(page, '/', { failed: [{ edgeId: EDGE, at: Date.now() }] })
    await status(page, 'copperleaf-site', 'down')
    await click(page, 'fernhill-site')
    await page.waitForTimeout(1500)
    const quiet = async () => {
      const a = await page.evaluate(() => [(window as unknown as W).__raf, window.__sgRenders])
      await page.waitForTimeout(1500)
      expect(await page.evaluate(() => [(window as unknown as W).__raf, window.__sgRenders])).toEqual(a)
      expect(await page.evaluate(() => document.getAnimations().filter((x) => x.playState === 'running').length)).toBe(0)
    }
    await quiet()
    const r = await renders(page), breath = page.locator('.stage .breath')
    await emit(page, 'check.same', { node: 'fernhill-site', check: 'mock#0' })
    await emit(page, 'check.same', { node: 'copperleaf-site', check: 'mock#0' })
    await expect(breath).toHaveCount(1) // the one that is down stays still
    await expect(page.locator('.stage > *')).toHaveCount(0, { timeout: 10_000 })
    expect(await renders(page)).toBe(r + 2) // one for each result, which is new data, and none for the dots and the breath
    await quiet()
    await page.mouse.move(1100, 700); await page.mouse.down()
    for (let i = 1; i <= 10; i++) await page.mouse.move(1100 - 12 * i, 700)
    const during = await renders(page)
    await page.mouse.up()
    expect(during).toBe(r + 2)
  })

  test('the command bar: Ctrl+K, a forgiving search, arrows and Enter; the last one is offered first', async ({ page }) => {
    await open(page)
    await page.keyboard.press('Control+k')
    await expect(bar(page)).toBeFocused()
    await expect(bar(page)).toHaveAttribute('aria-expanded', 'true')
    await page.keyboard.type('EXAMPLÉ copper')
    await expect(options(page).first()).toContainText('copperleaf.example')
    await expect(options(page).first()).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('ArrowDown')
    await expect(options(page).nth(1)).toHaveAttribute('aria-selected', 'true')
    expect(await bar(page).getAttribute('aria-activedescendant')).toBe(await options(page).nth(1).getAttribute('id'))
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('Enter')
    await expect(details(page, 'copperleaf.example')).toBeFocused()
    await expect(veil(page)).toHaveCount(1)
    await page.keyboard.press('/')
    await expect(options(page).first()).toContainText('copperleaf.example')
    await page.keyboard.press('Escape') // only the bar
    await expect(options(page)).toHaveCount(0)
    await expect(details(page, 'copperleaf.example')).toBeFocused()
    await page.keyboard.press('/')
    await page.keyboard.type('nothing like it')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('status').filter({ hasText: 'Nothing found. Try' })).toBeVisible()
    await bar(page).fill('dark theme')
    await page.keyboard.press('Enter')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'night')
  })

  test('actions: check everything asks the server, offline says why it cannot, and no made-up deploy outside the demo', async ({ page }) => {
    await open(page)
    const asked = page.waitForRequest((r) => r.url().endsWith('/api/refresh') && r.method() === 'POST')
    await page.keyboard.press('Control+k'); await page.keyboard.type('refresh all'); await page.keyboard.press('Enter')
    await asked
    await page.keyboard.press('Control+k'); await page.keyboard.type('redeploy')
    await expect(options(page)).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page.unroute('**/api/status')
    await page.route('**/api/status', (r) => r.abort())
    await page.evaluate(() => window.dispatchEvent(new Event('offline')))
    await expect(page.locator('.stale')).not.toHaveCount(0)
    await page.keyboard.press('Control+k'); await page.keyboard.type('check everything')
    await expect(options(page).first()).toHaveAttribute('aria-disabled', 'true')
    await expect(options(page).first()).toContainText('Not possible while the server cannot be reached')
    let sent = false
    page.on('request', (r) => { sent ||= r.url().endsWith('/api/refresh') })
    await page.keyboard.press('Enter')
    await expect(page.getByRole('status').filter({ hasText: 'Not possible while the server cannot be reached' })).toBeVisible()
    expect(sent).toBe(false)
  })

  test('arrows walk over the pins, Enter opens, Esc goes back; one Tab stop; the map follows', async ({ page }) => {
    await open(page)
    expect(await page.locator('.viewport [data-pin][tabindex="0"]').count()).toBe(1)
    await page.keyboard.press('ArrowRight')
    const at = () => page.evaluate(() => (document.activeElement?.closest('[data-pin]') as HTMLElement | null)?.dataset.pin)
    const seen = new Set([await at()]), all = await page.locator('.viewport [data-pin]').count()
    expect([...seen][0]).toBeTruthy()
    for (const k of ['Right', 'Right', 'Right', 'Up', 'Up', 'Up', 'Left', 'Left', 'Left', 'Down', 'Down', 'Down']) {
      await page.keyboard.press(`Arrow${k}`)
      seen.add(await at())
      await page.waitForTimeout(350)
      const b = (await page.locator('[data-pin]:focus').boundingBox())!
      expect(b.x > 0 && b.y > 0 && b.x < 1440 && b.y < 900, `${await at()} is in view`).toBe(true)
    }
    expect(seen.size).toBe(all) // three nodes and the watchtower
    expect(await page.locator('.viewport [data-pin][tabindex="0"]').count()).toBe(1)
    await pin(page, 'fernhill-site').focus()
    await expect(page.getByRole('button', { name: /^fernhill\.example: ok ?, site in fernhill/ })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(details(page)).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(pin(page, 'fernhill-site')).toBeFocused()
    expect(await page.evaluate(() => [...document.querySelectorAll('.app, .mapbox, .pane')].map((e) => e.scrollLeft + e.scrollTop))).toEqual([0, 0, 0])
  })

  test('? lists the keys and Esc closes only that; no key fires in a text or with a modifier of the browser', async ({ page }) => {
    await open(page)
    await click(page, 'fernhill-site')
    await page.keyboard.press('?')
    const keys = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
    await expect(keys).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(keys).toHaveCount(0)
    await expect(details(page)).toBeVisible()
    await page.keyboard.press('Control+/')
    await page.keyboard.press('Alt+ArrowUp')
    await expect(bar(page)).not.toBeFocused()
    await page.keyboard.press('/')
    await page.keyboard.type('?/[')
    await expect(bar(page)).toHaveValue('?/[')
    await expect(keys).toHaveCount(0)
  })

  test('the plain view: command bar, arrows, and the failed path in words and dashes', async ({ page }) => {
    await open(page, '/?style=boring&select=fernhill-site', { failed: [{ edgeId: EDGE, at: Date.now() - 720_000 }] })
    await expect(page.locator(`path[data-edge="${EDGE}"]`)).toHaveAttribute('stroke-dasharray', /./)
    await expect(page.locator('.path-note')).toContainText('failed 12m ago')
    await page.keyboard.press('ArrowRight')
    await expect(page.locator('.b-node:focus')).toHaveCount(1)
    await page.keyboard.press('Control+k')
    await page.keyboard.type('copperleaf.example'); await page.keyboard.press('Enter')
    await expect(page.locator('[data-node="copperleaf-site"]')).toBeFocused()
    await page.keyboard.press('Control+k')
    await page.keyboard.type('check everything'); await page.keyboard.press('Enter')
    await expect(page.getByRole('status').filter({ hasText: 'Checking everything' })).toBeVisible()
    await expect(page.locator('[data-node="copperleaf-site"]')).toBeFocused() // back where it was, and the message did not take its place
    await page.keyboard.press('Control+k')
    await page.keyboard.type('fun look'); await page.keyboard.press('Enter')
    await expect(page.locator('.pane')).toBeVisible()
  })

  test('reduced motion and ?still=1: the veil is there at once, no breath', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await open(page)
    await click(page, 'fernhill-site')
    await expect(veil(page)).toHaveCount(1)
    expect(await veil(page).evaluate((el) => el.getAnimations().length)).toBe(0)
    await emit(page, 'check.same', { node: 'fernhill-site', check: 'mock#0' })
    await page.waitForTimeout(500)
    await expect(page.locator('.stage .breath')).toHaveCount(0)
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape')
    await expect(veil(page)).toHaveCount(0)
  })
})

for (const [width, height] of [[390, 844], [320, 568], [844, 390]]) test.describe(`phone ${width}x${height}`, () => {
  test.use({ viewport: { width, height }, hasTouch: true, isMobile: true })

  test('a tap on a pin fades nothing; a jump from the command bar does, and the next tap follows it', async ({ page }) => {
    await open(page)
    const at = async (id: string) => { const b = (await pin(page, id).locator('.pin').boundingBox())!; return [b.x + b.width / 2, b.y + b.height / 2] as const }
    await page.touchscreen.tap(...await at('fernhill-site'))
    await expect(details(page)).toBeVisible()
    await expect(veil(page)).toHaveCount(0)
    await page.waitForTimeout(500)
    await page.keyboard.press('Escape')
    await expect(details(page)).toBeHidden()
    await page.getByRole('button', { name: 'Show the menu' }).tap()
    await page.waitForTimeout(500)
    await bar(page).tap()
    await page.keyboard.type('fernhill.ex')
    await expect(options(page).first()).toContainText('fernhill.example')
    expect(await options(page).evaluateAll((l) => l.filter((o) => o.getBoundingClientRect().height < 44 || o.getBoundingClientRect().right > innerWidth).length)).toBe(0)
    await options(page).first().tap()
    await expect(details(page)).toBeVisible()
    await expect(veil(page)).toHaveCount(1)
    await expect(bar(page)).not.toBeFocused()
    await page.waitForTimeout(700)
    await details(page).getByRole('button', { name: 'Close' }).tap()
    await expect(veil(page)).toHaveCount(0)
  })
})
