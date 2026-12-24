import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test, type Page } from '@playwright/test'

test.use({ serviceWorkers: 'allow' }) // the shared config blocks them

const pins = (page: Page, name: RegExp) => page.locator('.pane').getByRole('img', { name })
const drawn = (page: Page) => page.evaluate(() => (window as unknown as { __sgTiles?: { drawn: number } }).__sgTiles?.drawn ?? 0)
const saved = (page: Page) => page.evaluate(async () => (await (await caches.open('sitegarden-v1')).keys()).map((r) => new URL(r.url).pathname))

// The page, its map and its statuses are on the device.
async function visit(page: Page, url = '/') {
  await page.goto(url)
  await expect(pins(page, /: (ok|degraded|down|working)$/)).toHaveCount(3)
  await expect.poll(() => drawn(page), { timeout: 60_000 }).toBeGreaterThan(0)
  await expect.poll(async () => { const s = await saved(page); return ['/', '/api/release', '/api/status', '/api/config'].every((p) => s.includes(p)) && s.some((p) => p.endsWith('.webp')) }, { timeout: 30_000 }).toBe(true)
}

test('the page links a manifest the browser accepts', async ({ page }) => {
  await page.goto('/')
  const cdp = await page.context().newCDPSession(page)
  const m = await cdp.send('Page.getAppManifest')
  expect(m.url).toMatch(/\/manifest\.webmanifest$/)
  expect(m.errors).toEqual([])
  expect(JSON.parse(m.data!)).toMatchObject({ id: '/', start_url: '/', display: 'standalone' })
  expect((await cdp.send('Page.getInstallabilityErrors')).installabilityErrors.filter((e) => e.errorId !== 'in-incognito')).toEqual([])
  await expect(page.locator('link[rel=apple-touch-icon]')).toHaveAttribute('href', '/apple-touch-icon.png')
  await page.getByRole('button', { name: /^Theme: light/ }).click()
  await expect(page.locator('meta[name=theme-color]').first()).toHaveAttribute('content', '#121925')
})

test('after one visit the last map opens offline with old statuses marked as old, and live ones return without a reload', async ({ page, context }) => {
  await visit(page)
  await context.setOffline(true)
  await page.reload()
  await expect(pins(page, /: last seen (ok|degraded|down)$/)).toHaveCount(3)
  await expect(page.locator('.strip')).toContainText(/Offline, last seen \d+[smh] ago/)
  await expect(page.locator('.hero h1')).toContainText('were growing well')
  await expect.poll(() => drawn(page)).toBeGreaterThan(0)

  await page.goto('/?select=fernhill-site') // another address, never opened before
  await expect(page.getByRole('complementary', { name: 'fernhill.example details' })).toBeVisible()
  await page.evaluate(() => { document.title = 'same page' })
  await context.setOffline(false)
  await expect(page.locator('.strip')).toContainText('checked just now')
  await expect(pins(page, /: last seen/)).toHaveCount(0)
  await expect(page).toHaveTitle('same page')
})

test('an open page says so when the connection drops, and catches up when it returns', async ({ page, context }) => {
  await visit(page)
  await context.setOffline(true)
  await expect(page.locator('.strip')).toContainText('Offline, last seen')
  await context.setOffline(false)
  await expect(page.locator('.strip')).not.toContainText('Offline')
  const at = async () => (await (await page.request.get('/api/status')).json()).nodes['fernhill-site'].lastChecked as number, before = await at()
  await page.getByRole('button', { name: 'Refresh everything' }).click()
  await expect.poll(at).toBeGreaterThan(before)
})

test('files of an older map and an older version are dropped', async ({ page }) => {
  await visit(page)
  await page.evaluate(async () => { const c = await caches.open('sitegarden-v1'); for (const p of ['/a/old.webp', '/assets/index-old.js']) await c.put(p, new Response('old')) })
  await page.reload()
  await expect.poll(async () => (await saved(page)).filter((p) => p.includes('old'))).toEqual([])
  expect((await saved(page)).some((p) => p.endsWith('.webp'))).toBe(true)
})

// Routes do not see what the worker fetches, so the server itself has to refuse: it answers 503 to the next `refuse` status requests, as it does while it starts.
const starting = async (upstream: string) => {
  const state = { refuse: 0 }
  const server = http.createServer((q, r) => {
    if (q.url === '/api/status' && state.refuse > 0) { state.refuse--; r.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); return r.end('{"pending":true}') }
    const up = http.request(new URL(q.url!, upstream), { method: q.method, headers: q.headers }, (a) => { r.writeHead(a.statusCode!, a.headers); a.pipe(r) }).on('error', () => r.destroy())
    r.on('close', () => up.destroy())
    q.pipe(up)
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  return { state, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, close: () => { server.closeAllConnections(); server.close() } }
}
for (const saved of [true, false]) test(`a page opened while the server starts, ${saved ? 'with' : 'without'} saved statuses, gets live ones without a reload`, async ({ page, baseURL }) => {
  const { state, url, close } = await starting(baseURL!)
  try {
    if (saved) await visit(page, url)
    state.refuse = 2
    // The old statuses show for about a second: write down what each paint says, from the first one on.
    await page.addInitScript(() => {
      const seen: string[] = ((window as unknown as { __seen: string[] }).__seen = [])
      const look = () => {
        const pin = document.querySelector('.pin')?.getAttribute('aria-label')?.replace(/^.*: /, ''), text = pin && `${document.querySelector('.strip .when')?.textContent} | ${pin}`
        if (text && seen.at(-1) !== text) seen.push(text)
        requestAnimationFrame(look)
      }
      look()
    })
    await page.goto(url)
    await expect(pins(page, /: (ok|degraded|down|working)$/)).toHaveCount(3, { timeout: 10_000 })
    const seen = await page.evaluate(() => (window as unknown as { __seen: string[] }).__seen) // a reload would have emptied it
    expect(seen[0]).toMatch(saved ? /^Offline, last seen \d+[smh] ago \| last seen (ok|degraded|down)$/ : /^Offline \| unknown$/)
    await expect(page.locator('.strip')).toContainText('checked')
    expect(state.refuse).toBe(0)
  } finally { close() }
})

test('a font host that never answers does not hold back the map', async ({ page }) => {
  await page.route(/fonts\.googleapis/, () => {})
  await page.goto('/', { waitUntil: 'commit' })
  await expect(pins(page, /./)).toHaveCount(3, { timeout: 15_000 })
})

test.describe('without the worker', () => {
  test.use({ serviceWorkers: 'block' })
  const strip = (page: Page) => page.locator('.strip')
  // As a phone does after an hour in a pocket.
  const wake = (page: Page) => page.evaluate(() => {
    const show = (hidden: boolean) => { Object.defineProperty(document, 'hidden', { value: hidden, configurable: true }); document.dispatchEvent(new Event('visibilitychange')) }
    const now = Date.now
    show(true)
    Date.now = () => now() + 3_600_000
    show(false)
  })

  test('waking up to a server that never answers says Offline, asks at a calm pace, and catches up', async ({ page }) => {
    await page.goto('/')
    await expect(strip(page)).toContainText('checked')
    await page.evaluate(() => { document.title = 'same page' })
    const asked = { events: 0, status: 0 }
    await page.route('**/api/events', () => { asked.events++ })
    await page.route('**/api/status', () => { asked.status++ })
    await wake(page)
    await expect(strip(page)).toContainText('Offline, last seen', { timeout: 13_000 })
    await expect(page.getByRole('status').filter({ hasText: /^Offline$/ })).toHaveCount(1)
    await page.waitForTimeout(20_000)
    expect(asked.events).toBeGreaterThan(1)
    expect(asked.events).toBeLessThan(6)
    expect(asked.status).toBeLessThan(6)
    await page.unrouteAll()
    await expect(strip(page)).toContainText('checked just now', { timeout: 20_000 })
    await expect(page).toHaveTitle('same page')
  })

  test('a page opened while nothing answers shows the map once the server does', async ({ page }) => {
    await page.route('**/api/**', () => {})
    await page.goto('/')
    await expect(strip(page)).toContainText('Offline', { timeout: 25_000 })
    await page.unrouteAll()
    await expect(pins(page, /: (ok|degraded|down|working)$/)).toHaveCount(3, { timeout: 45_000 })
    await expect(strip(page)).not.toContainText('Offline')
  })

  test('a new map that could not be loaded is asked for again while the stream stays open', async ({ page }) => {
    await page.addInitScript(() => {
      class Stream extends EventTarget {
        static readonly CONNECTING = 0
        static readonly OPEN = 1
        static readonly CLOSED = 2
        readyState = 1
        onopen?: () => void
        constructor() { super(); Object.assign(window, { stream: this }); setTimeout(() => this.onopen?.()) }
        close() { this.readyState = 2 }
      }
      Object.assign(window, { EventSource: Stream })
    })
    await page.goto('/')
    await expect(strip(page)).toContainText('checked')
    let asked = 0
    await page.route('**/api/release', (route) => { asked++; return asked < 3 ? route.fulfill({ status: 502 }) : route.continue() })
    await page.evaluate(() => (window as unknown as { stream: EventTarget }).stream.dispatchEvent(new Event('release')))
    await expect.poll(() => asked, { timeout: 8_000 }).toBe(3)
    await page.waitForTimeout(5_000)
    expect(asked).toBe(3) // and no more once it worked
  })

  test('an open page recovers after a proxy answered 502 to its stream', async ({ page }) => {
    await page.goto('/')
    await expect(strip(page)).toContainText('checked')
    await page.route(/\/api\/(events|status)$/, (route) => route.fulfill({ status: 502 }))
    await page.evaluate(() => { dispatchEvent(new Event('online')) })
    await expect(strip(page)).toContainText('Offline, last seen')
    await page.unrouteAll()
    const opened = page.waitForRequest('**/api/events', { timeout: 20_000 })
    await opened
    await expect(strip(page)).toContainText('checked just now', { timeout: 5_000 })
  })
})
