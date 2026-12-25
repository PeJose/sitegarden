import { expect, test, type Page } from '@playwright/test'
import { parse, stringify } from 'yaml'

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

// Takes an estate out of the config on the server while `f` runs.
async function without(page: Page, group: string, f: () => Promise<void>) {
  const apply = async (next: string) => {
    const { rev } = await (await page.request.get('/api/state')).json(), { planId } = await (await page.request.post('/api/plan', { data: { yaml: next, baseRev: rev } })).json()
    expect((await page.request.post('/api/apply', { data: { yaml: next, baseRev: rev, planId, render: 'server' } })).status()).toBe(200)
  }
  const release = async () => (await page.request.get('/api/release')).json()
  await expect.poll(async () => (await release()).complete, { timeout: 150_000 }).toBe(true) // a change waits for the drawing under way, and the first one is long
  const { yaml } = await (await page.request.get('/api/state')).json(), doc = parse(yaml)
  const kept = (id: string) => doc.nodes.find((n: { id: string }) => n.id === id).group !== group
  doc.edges = doc.edges.filter((e: { from: string; to: string }) => kept(e.from) && kept(e.to))
  doc.nodes = doc.nodes.filter((n: { id: string }) => kept(n.id))
  doc.groups = doc.groups.filter((g: { id: string }) => g.id !== group)
  await apply(stringify(doc))
  const there = async (is: boolean) => expect.poll(async () => group in (await release()).estates, { timeout: 60_000 }).toBe(is)
  try {
    await there(false)
    await emit(page, 'release', {}) // once: a map that comes before would render the pins again and hide what this looks for
    await f()
  } finally {
    await apply(yaml)
    await there(true)
  }
}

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

  test('a failed path elsewhere stays as bright as before: above the veil, under the pins at its ends, beside its name', async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 420 }) // the map starts so far out that paths have no names
    await open(page, '/', { failed: [{ edgeId: EDGE, at: Date.now() }] })
    await pin(page, 'copperleaf-site').focus(); await page.keyboard.press('Enter')
    await expect(veil(page)).toHaveCount(1)
    const copy = page.locator(`.viewport .broken[data-edge="${EDGE}"]`)
    await expect(copy).toHaveCount(1)
    expect(await copy.evaluate((el) => {
      const s = getComputedStyle(el), veils = document.querySelector('.veils')!
      return [s.pointerEvents, Number(s.zIndex) >= Number(getComputedStyle(veils).zIndex) && !!(veils.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)]
    })).toEqual(['none', true])
    const gap = () => copy.locator('svg').evaluate((el) => getComputedStyle(el).clipPath !== 'none'), names = () => page.locator('.road-labels').evaluate((el) => Number(getComputedStyle(el).opacity) > 0)
    await expect.poll(names).toBe(false)
    await expect.poll(gap).toBe(false)
    await page.mouse.move(450, 300) // beside the card
    await expect(async () => { await page.mouse.wheel(0, -150); expect(await names()).toBe(true) }).toPass({ intervals: [400], timeout: 20_000 })
    await expect.poll(gap).toBe(true) // only where there is a name to keep clear
    expect([await above(page, 'fernhill-repo'), await above(page, 'fernhill-site')]).toEqual([true, true])
    await emit(page, 'flow.health', { kind: 'deploy', node: 'fernhill-repo', to: 'fernhill-site', edgeId: EDGE, failed: null })
    await expect(copy).toHaveCount(0)
    await expect.poll(() => above(page, 'fernhill-repo')).toBe(false)
  })

  test('the command bar lies over a card and over a list, so no line of it is hidden', async ({ page }) => {
    await open(page)
    const free = () => options(page).evaluateAll((l) => l.filter((o) => { const b = o.getBoundingClientRect(), list = o.parentElement!.getBoundingClientRect(); return b.bottom <= list.bottom && [b.left + 4, b.x + b.width / 2, b.right - 4].some((x) => !o.contains(document.elementFromPoint(x, b.y + b.height / 2))) }).length)
    await click(page, 'fernhill-site')
    await expect(details(page)).toBeVisible()
    await page.keyboard.press('/'); await page.keyboard.type('e')
    await expect(options(page).first()).toBeVisible()
    expect(await free()).toBe(0)
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: /^All services/ }).click()
    await expect(page.locator('.sheet')).toBeVisible()
    await page.keyboard.press('/'); await page.keyboard.type('e')
    await expect(options(page).first()).toBeVisible()
    expect(await free()).toBe(0)
  })

  test('a removed node takes neither the Tab stop nor the arrow keys with it, on the map and in the plain view', async ({ page }) => {
    test.setTimeout(400_000)
    for (const plain of [false, true]) {
      await open(page, plain ? '/?style=boring' : '/')
      // the other estate than the one with the Tab stop: its pin gets the stop back without having changed
      const first = await page.locator('.viewport [data-pin][tabindex="0"], .b-node[tabindex="0"]').evaluate((el: HTMLElement) => el.dataset.pin ?? el.dataset.node!), group = first.startsWith('fernhill') ? 'copperleaf' : 'fernhill'
      const all = page.locator(plain ? '.b-node' : '.viewport [data-pin]'), gone = page.locator(`[data-${plain ? 'node' : 'pin'}="${group}-site"]`), stops = page.locator(plain ? '.b-node[tabindex="0"]' : '.viewport [data-pin][tabindex="0"]')
      await gone.focus()
      if (!plain) { await page.keyboard.press('Enter'); await expect(details(page, `${group}.example`)).toBeVisible() }
      await without(page, group, async () => {
        await expect(gone).toHaveCount(0)
        await expect(stops).toHaveCount(1)
        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
        await page.keyboard.press('ArrowRight')
        await expect(all.and(page.locator(':focus'))).toHaveCount(1)
        await expect(stops).toHaveCount(1)
      })
      await page.unrouteAll({ behavior: 'ignoreErrors' })
    }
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
    await page.keyboard.type(' ') // another text, another list: from its top again
    await expect(options(page).first()).toHaveAttribute('aria-selected', 'true')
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

  test('a link opens in a new tab that knows nothing of this page', async ({ page }) => {
    await open(page)
    await page.evaluate(() => { window.open = ((...a: unknown[]) => { Object.assign(window, { __opened: a }); return null }) as never })
    await page.keyboard.press('/'); await page.keyboard.type('open fernhill.example')
    await options(page).filter({ hasText: 'opens in a new tab' }).first().click()
    const opened = await page.evaluate(() => (window as unknown as { __opened: string[] }).__opened)
    expect([opened[0].startsWith('https://'), ...opened.slice(1)]).toEqual([true, '_blank', 'noopener'])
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
    await page.keyboard.press('?') // the list, and the command bar under it: one press closes one of them
    await bar(page).click({ position: { x: 5, y: 5 }, force: true })
    await expect(options(page).first()).toBeVisible()
    await expect(keys).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(keys).toHaveCount(0)
    await expect(options(page).first()).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(options(page)).toHaveCount(0)
    await expect(details(page)).toBeVisible()
    await page.keyboard.press('?')
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await expect(page.getByRole('region', { name: 'Settings' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('region', { name: 'Settings' })).toHaveCount(0)
    await expect(keys).toHaveCount(0)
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
    await page.keyboard.type('e')
    const lines = await options(page).allTextContents()
    await status(page, 'fernhill-repo', 'down'); await status(page, 'copperleaf-site', 'degraded')
    await expect(page.locator('.b-node.down')).toHaveCount(1)
    expect(await options(page).allTextContents()).toEqual(lines) // it does not change under the finger
    await bar(page).fill('')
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

test.describe('plain view at 320 px', () => {
  test.use({ viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true })
  test('nothing makes the page wider than the screen', async ({ page }) => {
    await open(page, '/?style=boring')
    const over = () => page.evaluate(() => [innerWidth, document.documentElement.scrollWidth, Math.max(...[...document.querySelectorAll('.b-app > header *')].map((e) => Math.round(e.getBoundingClientRect().right)))])
    const fits = async () => { const [w, page_, right] = await over(); expect([w, page_ <= 320, right <= 320]).toEqual([320, true, true]) }
    await fits()
    await bar(page).tap()
    await expect(options(page).first()).toBeVisible()
    await fits()
  })
})
