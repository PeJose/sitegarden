import { readFileSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test as base, type Page } from '@playwright/test'

// The app as it is installed: with its worker, in front of a server that gets a new version while the page is open.
const VERSION = JSON.parse(readFileSync('package.json', 'utf8')).version as string, NEXT = '99.0.0'
interface Server { url: string; next: boolean; stalePage: boolean; slow: Record<string, number>; down: string[]; asked: string[]; update: () => void; restart: () => void }
// What the test's server says goes through here: Playwright's routes do not see what the worker fetches.
const proxy = async (upstream: string) => {
  const s: Server = { url: '', next: false, stalePage: false, slow: {}, down: [], asked: [], update: () => { s.next = true; s.restart() }, restart: () => server.closeAllConnections() }
  const server = http.createServer((q, r) => {
    const path = new URL(q.url!, upstream).pathname, page = !/^\/(api|a|assets)\/|\.\w+$/.test(path), key = page ? 'page' : path
    s.asked.push(`${q.method} ${key}`)
    if (s.down.includes(key)) { r.writeHead(503, { 'Content-Type': 'text/plain' }); return r.end('away') }
    const text = page || /^\/api\/(status|settings|update)$/.test(path) || path.startsWith('/assets/next-')
    const headers = { ...q.headers }
    if (text) { delete headers['accept-encoding']; delete headers['if-none-match']; delete headers['if-modified-since'] }
    const next = s.next
    const go = () => {
      const up = http.request(new URL(q.url!.replace('/assets/next-', '/assets/index-'), upstream), { method: q.method, headers }, (a) => {
        if (!text) { r.writeHead(a.statusCode!, a.headers); return void a.pipe(r) }
        const parts: Buffer[] = []
        a.on('data', (d) => parts.push(d)).on('end', () => {
          let body = Buffer.concat(parts).toString()
          if (page ? next && !s.stalePage : next) body = page ? body.replace(/\/assets\/index-([\w-]+\.js)/, '/assets/next-$1') : body.replaceAll(VERSION, NEXT)
          const { 'content-length': _, etag: _e, 'last-modified': _l, ...rest } = a.headers
          r.writeHead(a.statusCode!, rest); r.end(body)
        })
      }).on('error', () => r.destroy())
      r.on('close', () => up.destroy())
      q.pipe(up)
    }
    if (s.slow[key]) setTimeout(go, s.slow[key]); else go()
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  s.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return { s, close: () => { server.closeAllConnections(); server.close() } }
}
const test = base.extend<{ srv: Server }>({ srv: async ({ baseURL }, use) => { const { s, close } = await proxy(baseURL!); await use(s); close() } })
test.use({ serviceWorkers: 'allow' })

const settings = (page: Page) => page.getByRole('region', { name: 'Settings', exact: true }), strip = (page: Page) => page.locator('.strip')
const bundle = (page: Page) => page.evaluate(() => /next-/.test(document.querySelector<HTMLScriptElement>('script[src*="/assets/"]')!.src) ? 'new' : 'old').catch(() => 'loading')
const line = (page: Page) => page.getByText('A new version is ready')
const hide = (page: Page, hidden: boolean) => page.evaluate((h) => { Object.defineProperty(document, 'hidden', { value: h, configurable: true }); Object.defineProperty(document, 'visibilityState', { value: h ? 'hidden' : 'visible', configurable: true }); document.dispatchEvent(new Event('visibilitychange')) }, hidden).catch(() => {}) // it may load again meanwhile
const loads = (page: Page) => { let n = 0; page.on('framenavigated', (f) => { if (f === page.mainFrame()) n++ }); return () => n }
// The page, the map and the statuses are saved.
async function visit(page: Page, url: string) {
  await page.goto(url)
  await expect.poll(() => page.evaluate(async () => (await (await caches.open('sitegarden-v1')).keys()).map((r) => new URL(r.url).pathname)), { timeout: 60_000 }).toEqual(expect.arrayContaining(['/', '/api/release', '/api/status', '/api/config']))
}

test('back from the background with a new version on the server: the page loads it by itself, at the same place', async ({ page, srv }) => {
  await visit(page, `${srv.url}/settings/security`)
  await expect(settings(page)).toContainText('Who did what')
  await hide(page, true)
  srv.update()
  await page.waitForTimeout(300)
  await hide(page, false)
  await expect.poll(() => bundle(page), { timeout: 30_000 }).toBe('new')
  await expect(settings(page).getByRole('heading', { name: 'Security', level: 2 })).toBeVisible()
  expect(new URL(page.url()).pathname).toBe('/settings/security')
})

test('a reload on a slow line may show the old version first; the page then finds out, and Reload ends on the new one', async ({ page, srv }) => {
  await visit(page, srv.url)
  srv.next = true
  srv.slow.page = 3500 // longer than the worker waits
  await page.goto(`${srv.url}/?select=fernhill-site`)
  expect(await bundle(page)).toBe('old')
  await expect(line(page)).toBeVisible({ timeout: 30_000 })
  srv.slow.page = 6000
  await page.getByRole('button', { name: 'Reload' }).click()
  await expect.poll(() => bundle(page), { timeout: 30_000 }).toBe('new')
  await expect(page.getByRole('complementary', { name: 'fernhill.example details' })).toBeVisible()
  await expect(line(page)).toHaveCount(0)
})

test('Settings reads everything again when the app is looked at again', async ({ page, srv }) => {
  await visit(page, `${srv.url}/settings/security`)
  await expect(settings(page)).toContainText('Who did what')
  await expect(settings(page).locator('.log')).not.toContainText('Loading')
  await hide(page, true)
  srv.asked.length = 0
  await hide(page, false)
  for (const p of ['settings', 'update', 'push', 'tokens', 'audit']) await expect.poll(() => srv.asked, p).toContain(`GET /api/${p}`)
})
