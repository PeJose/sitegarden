import { readFileSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test as base, type Page } from '@playwright/test'

// The app as it is installed: with its worker, in front of a server that gets a new version while the page is open.
const VERSION = JSON.parse(readFileSync('package.json', 'utf8')).version as string, NEXT = '99.0.0'
interface Server { url: string; next: boolean; stalePage: boolean; restless: boolean; updating: boolean; dead: boolean; slow: Record<string, number>; down: string[]; asked: string[]; update: () => void; restart: () => void }
// What the test's server says goes through here: Playwright's routes do not see what the worker fetches.
const proxy = async (upstream: string) => {
  const s: Server = { url: '', next: false, stalePage: false, restless: false, updating: false, dead: false, slow: {}, down: [], asked: [], update: () => { s.next = true; s.restart() }, restart: () => server.closeAllConnections() }
  let names = 0
  const server = http.createServer((q, r) => {
    const path = new URL(q.url!, upstream).pathname, page = !/^\/(api|a|assets)\/|\.\w+$/.test(path), key = page ? 'page' : path
    s.asked.push(`${q.method} ${key}`)
    if (s.dead) return // a phone whose VPN is off: nothing answers, nothing fails
    const text = page || /^\/api\/(status|settings|update)$/.test(path) || path.startsWith('/assets/next-')
    if (s.restless && page) names++
    const headers = { ...q.headers }
    if (text) { delete headers['accept-encoding']; delete headers['if-none-match']; delete headers['if-modified-since'] }
    const next = s.next
    const go = () => {
      if (s.down.includes(key)) { r.writeHead(503, { 'Content-Type': 'text/plain' }); return void r.end('away') }
      const up = http.request(new URL(q.url!.replace(/\/assets\/next-(\d+-)?/, '/assets/index-'), upstream), { method: q.method, headers }, (a) => {
        if (!text) { r.writeHead(a.statusCode!, a.headers); return void a.pipe(r) }
        const parts: Buffer[] = []
        a.on('data', (d) => parts.push(d)).on('end', () => {
          let body = Buffer.concat(parts).toString()
          if (page ? next && !s.stalePage : next && !(s.restless && path.startsWith('/assets/'))) body = page ? body.replace(/\/assets\/index-([\w-]+\.js)/, `/assets/next-${s.restless ? `${names}-` : ''}$1`) : body.replaceAll(VERSION, NEXT)
          if (path === '/api/update' && s.updating) body = JSON.stringify({ ...JSON.parse(body), enabled: true, last: { state: 'updating', version: NEXT, at: Date.now() } })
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
const test = base.extend<{ srv: Server }>({ srv: async ({ baseURL }, give) => { const { s, close } = await proxy(baseURL!); await give(s); close() } })
test.use({ serviceWorkers: 'allow' })

const settings = (page: Page) => page.getByRole('region', { name: 'Settings', exact: true }), strip = (page: Page) => page.locator('.strip')
const bundle = (page: Page) => page.evaluate(() => /next-/.test(document.querySelector<HTMLScriptElement>('script[src*="/assets/"]')!.src) ? 'new' : 'old').catch(() => 'loading')
const line = (page: Page) => page.getByText('A new version is ready')
const hide = (page: Page, hidden: boolean) => page.evaluate((h) => { Object.defineProperty(document, 'hidden', { value: h, configurable: true }); Object.defineProperty(document, 'visibilityState', { value: h ? 'hidden' : 'visible', configurable: true }); document.dispatchEvent(new Event('visibilitychange')) }, hidden).catch(() => {}) // it may load again meanwhile
const loads = (page: Page) => { let n = 0; page.on('load', () => { n++ }); return () => n }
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
  await page.keyboard.press('Shift') // somebody is there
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

test('a hidden page loads the new version unseen; going back to the older one counts as another version', async ({ page, srv }) => {
  await visit(page, srv.url)
  await hide(page, true)
  srv.update()
  await expect.poll(() => bundle(page), { timeout: 30_000 }).toBe('new')
  await expect(strip(page)).toContainText('checked')
  await expect(line(page)).toHaveCount(0)
  await hide(page, true)
  srv.next = false; srv.restart()
  await expect.poll(() => bundle(page), { timeout: 30_000 }).toBe('old')
})

test('somebody who is looking gets a line, not a surprise', async ({ page, srv }) => {
  await visit(page, `${srv.url}/settings/advanced`)
  const n = loads(page)
  await page.keyboard.press('Shift')
  srv.update()
  await expect(line(page)).toBeVisible({ timeout: 30_000 })
  await expect(line(page)).toHaveCount(1)
  expect([n(), await bundle(page)]).toEqual([0, 'old'])
  const box = (await page.getByRole('button', { name: 'Reload' }).boundingBox())!
  expect(box.height).toBeGreaterThanOrEqual(44)
  await page.getByRole('button', { name: 'Reload' }).click()
  await expect.poll(() => bundle(page), { timeout: 30_000 }).toBe('new')
  await expect(settings(page).getByRole('heading', { name: 'Advanced', level: 2 })).toBeVisible()
})

test('no loop: a page that stays old is not loaded again, and one that is new each time only once', async ({ page, srv }) => {
  await visit(page, srv.url)
  const n = loads(page), look = async () => { await hide(page, true); await page.waitForTimeout(1500); await hide(page, false); await page.waitForTimeout(500) }
  srv.stalePage = true
  srv.asked.length = 0
  srv.update()
  await expect.poll(() => srv.asked.filter((x) => x === 'GET page').length, { timeout: 30_000 }).toBeGreaterThan(0)
  await look(); await look()
  await expect(line(page)).toHaveCount(0)
  expect(n()).toBe(0)
  srv.stalePage = false; srv.restless = true // each answer names other files, and what is in them says the old version
  srv.restart()
  await hide(page, true)
  await expect.poll(n, { timeout: 30_000 }).toBe(1)
  await expect(line(page)).toBeVisible({ timeout: 30_000 })
  await look(); await look()
  expect(n()).toBe(1)
})

test('typed text, a new token, a question and a running update hold it back; the token is never stored', async ({ page, srv }) => {
  await visit(page, `${srv.url}/settings/security`)
  const n = loads(page), look = async () => { await hide(page, true); await page.waitForTimeout(1500); await hide(page, false) }, name = page.getByLabel('Token name')
  await name.fill('fresh')
  srv.updating = true
  srv.update()
  await expect.poll(() => srv.asked.filter((x) => x === 'GET /api/update').length, { timeout: 30_000 }).toBeGreaterThan(2)
  await expect(line(page)).toHaveCount(0)
  srv.updating = false
  await expect(line(page)).toBeVisible({ timeout: 30_000 })
  await look()
  await expect(name).toHaveValue('fresh')
  await name.press('Enter')
  const code = settings(page).locator('.once code')
  await expect(code).toHaveText(/^sg_/)
  const token = (await code.textContent())!
  await expect(name).toHaveValue('')
  await look()
  await expect(code).toHaveText(token)
  expect(n()).toBe(0)
  expect(await page.evaluate(async () => {
    const c = await caches.open('sitegarden-v1'), saved = await Promise.all((await c.keys()).filter((r) => !/\.webp$/.test(r.url)).map(async (r) => r.url + await (await c.match(r))!.text()))
    return JSON.stringify([saved, { ...localStorage }, { ...sessionStorage }, location.href, history.state])
  })).not.toContain(token)
  await settings(page).getByRole('button', { name: 'Revoke fresh' }).click()
  await settings(page).getByRole('button', { name: 'yes', exact: true }).click()
  await page.keyboard.press('Escape') // the token goes with Settings
  await expect(settings(page)).toHaveCount(0)
  await page.evaluate(() => document.body.append(Object.assign(document.createElement('div'), { className: 'ask' })))
  await look()
  expect(n()).toBe(0)
  await page.evaluate(() => document.querySelector('.ask')!.remove())
  await hide(page, true)
  await expect.poll(() => bundle(page), { timeout: 30_000 }).toBe('new')
})

test('a line that answers nothing: the saved map is there after the two seconds the page waits, opened or reloaded', async ({ page, srv }) => {
  test.slow()
  await visit(page, srv.url)
  const shown = async (go: () => Promise<unknown>) => { const at = Date.now(); await go(); await expect(page.locator('.pinbox').first()).toBeVisible({ timeout: 30_000 }); return Date.now() - at }
  srv.dead = true
  srv.restart()
  const opened = await shown(() => page.goto(srv.url))
  await page.context().serviceWorkers()[0].evaluate(() => { const now = Date.now; Date.now = () => now() + 120_000 }) // nothing was saved a moment ago
  const reloaded = await shown(() => page.reload())
  console.log(`dead line: opened ${opened} ms, reloaded ${reloaded} ms`)
  expect(Math.max(opened, reloaded)).toBeLessThan(4000)
  srv.dead = false
  srv.restart()
  await expect(strip(page)).toContainText('checked', { timeout: 40_000 })
})

test('a refresh whose status fails or hangs does not leave the app offline: it comes back by itself, on the same stream', async ({ page, srv }) => {
  test.slow()
  await visit(page, `${srv.url}/settings/advanced`)
  await expect(settings(page)).toContainText('Backup')
  await page.waitForTimeout(1000)
  const away = settings(page).getByText(/The server cannot be reached/), again = settings(page).getByRole('button', { name: 'Refresh', exact: true })
  srv.asked.length = 0
  srv.down = ['/api/status']
  await again.click()
  await expect(away).toBeVisible({ timeout: 15_000 })
  srv.down = []
  await expect(away).toHaveCount(0, { timeout: 20_000 })
  srv.slow['/api/status'] = 60_000
  await again.click()
  await expect(away).toBeVisible({ timeout: 15_000 })
  delete srv.slow['/api/status']
  await expect(away).toHaveCount(0, { timeout: 30_000 })
  expect(srv.asked).not.toContain('GET /api/events')
})

test('once it is saved, the new version is there at once, however slow the line has become', async ({ page, srv }) => {
  await visit(page, srv.url)
  await page.keyboard.press('Shift')
  srv.update()
  await expect(line(page)).toBeVisible({ timeout: 30_000 })
  srv.slow.page = 60_000
  const at = Date.now()
  await page.getByRole('button', { name: 'Reload' }).click()
  await expect.poll(() => bundle(page), { timeout: 30_000, intervals: [50] }).toBe('new')
  expect(Date.now() - at).toBeLessThan(1800)
})

test('opened from the saved old page, it changes to the new version by itself while nobody has touched it', async ({ page, srv }) => {
  await visit(page, srv.url)
  srv.next = true
  srv.slow.page = 2500
  await page.goto(srv.url)
  expect(await bundle(page)).toBe('old')
  await expect.poll(() => bundle(page), { timeout: 20_000 }).toBe('new')
})

test('turning the wheel is touching: no surprise after coming back', async ({ page, srv }) => {
  await visit(page, srv.url)
  const n = loads(page)
  await hide(page, true); await hide(page, false)
  await page.mouse.move(900, 400)
  await page.mouse.wheel(0, -200)
  srv.update()
  await expect(line(page)).toBeVisible({ timeout: 30_000 })
  expect(n()).toBe(0)
})

test('the map stays where it was over a load by itself', async ({ page, srv }) => {
  await visit(page, srv.url)
  const view = () => page.locator('.pinbox').first().evaluate((p) => { let e = p.parentElement!; while (!e.style.transform.includes('scale(')) e = e.parentElement!; return e.style.transform.match(/-?[\d.]+/g)!.map(Number) })
  await expect(page.locator('.pinbox').first()).toBeVisible()
  const first = await view()
  await page.mouse.move(1000, 300)
  await page.mouse.wheel(0, -500)
  await page.waitForTimeout(500)
  const was = await view()
  expect(was[2]).toBeGreaterThan(first[2] * 1.3)
  await hide(page, true)
  srv.update()
  await expect.poll(() => bundle(page), { timeout: 30_000 }).toBe('new')
  await expect(page.locator('.pinbox').first()).toBeVisible()
  const now = await view()
  was.forEach((v, i) => expect(Math.abs(v - now[i])).toBeLessThan(1))
})

test('a token under way holds the page; the button says so; without an answer the page says where to look', async ({ page, srv }) => {
  test.slow()
  await visit(page, `${srv.url}/settings/security`)
  const n = loads(page), name = page.getByLabel('Token name'), code = settings(page).locator('.once code')
  await name.fill('slowly')
  srv.slow['/api/tokens'] = 4000
  await settings(page).getByRole('button', { name: 'Generate' }).click()
  await expect.soft(settings(page).getByRole('button', { name: 'Generating…' })).toBeDisabled({ timeout: 1500 })
  await name.fill('') // typed text holds the page as well
  srv.update()
  await hide(page, true)
  await expect(code).toHaveText(/^sg_/, { timeout: 15_000 })
  await page.waitForTimeout(1500)
  expect(n()).toBe(0)
  await hide(page, false)
  srv.slow['/api/tokens'] = 14_000
  await name.fill('unheard')
  await settings(page).getByRole('button', { name: 'Generate' }).click()
  await expect(settings(page).getByRole('alert')).toContainText('Look in the list', { timeout: 13_000 })
  await expect(settings(page).getByRole('button', { name: 'Generate' })).toBeEnabled()
  await expect(name).toHaveValue('unheard')
})

test('a plugin being switched holds the page', async ({ page, srv }) => {
  await visit(page, `${srv.url}/settings/integrations`)
  const n = loads(page), box = settings(page).getByRole('checkbox').first(), path = '/api/plugins/github'
  await expect(box).toBeEnabled()
  srv.slow[path] = 5000; srv.down = [path]
  await box.click()
  srv.update()
  await hide(page, true)
  await page.waitForTimeout(3500)
  expect(n()).toBe(0)
  await hide(page, false)
  await page.keyboard.press('Shift')
  await expect(settings(page).getByRole('alert')).toContainText('did not work', { timeout: 10_000 })
})

test.describe('with no worker', () => {
  test.use({ serviceWorkers: 'block' })
  test('somebody who starts to do something while the page is on its way out keeps it, and gets the line', async ({ page, srv }) => {
    test.slow()
    await page.goto(`${srv.url}/settings/security`)
    const name = page.getByLabel('Token name'), code = settings(page).locator('.once code'), leaving = () => { const i = srv.asked.findIndex((x) => x.startsWith('GET /assets/next-')); return i >= 0 && srv.asked.lastIndexOf('GET page') > i }
    await expect(name).toBeVisible()
    srv.slow.page = 5000
    srv.asked.length = 0
    await hide(page, true)
    srv.update()
    await expect.poll(leaving, { timeout: 40_000, intervals: [50] }).toBe(true)
    await page.keyboard.press('Shift')
    await hide(page, false)
    await name.fill('late')
    await name.press('Enter')
    await expect(code).toHaveText(/^sg_/)
    await page.waitForTimeout(6000)
    await expect(code).toHaveText(/^sg_/)
    await expect(line(page)).toBeVisible()
    expect(await bundle(page)).toBe('old')
    srv.slow = {}
    await expect(settings(page).getByText(/The server cannot be reached/)).toHaveCount(0, { timeout: 30_000 })
    expect(await page.evaluate(() => sessionStorage.getItem('sitegarden-place'))).toBeNull()
  })

  test('a Reload that was pressed goes on, whatever is touched while it is on its way', async ({ page, srv }) => {
    await page.goto(`${srv.url}/settings/security`)
    await page.keyboard.press('Shift')
    srv.update()
    await expect(line(page)).toBeVisible({ timeout: 30_000 })
    const n = loads(page)
    srv.slow.page = 3000
    srv.asked.length = 0
    await page.getByRole('button', { name: 'Reload' }).click({ noWaitAfter: true })
    await expect.poll(() => srv.asked.includes('GET page')).toBe(true)
    await page.waitForTimeout(700)
    expect(n()).toBe(0) // the old page is still there
    await page.mouse.wheel(0, 200)
    await expect.poll(() => bundle(page), { timeout: 15_000 }).toBe('new')
  })

  for (const how of ['refused', 'unheard'] as const) test(`an update that never began (${how}) is not followed: a new version later is a line, not a surprise`, async ({ page, srv }) => {
    const info = { enabled: true, current: VERSION, latest: NEXT, checkedAt: Date.now(), failed: false, available: true, auto: false, agent: true, last: null as { state: string; version: string } | null }
    let pressed = false
    await page.route('**/api/update', (route) => {
      if (route.request().method() === 'POST') { pressed = true; if (how === 'unheard') info.last = { state: 'requested', version: NEXT } }
      return pressed && how === 'refused' ? route.fulfill({ status: 503, body: 'away' }) : route.fulfill({ json: route.request().method() === 'POST' ? { ok: true } : info })
    })
    await page.goto(`${srv.url}/settings/general`)
    const n = loads(page)
    await page.getByRole('button', { name: `Update to ${NEXT}` }).click()
    if (how === 'refused') await expect(settings(page).getByRole('alert').first()).toContainText('did not work')
    else {
      await expect(settings(page)).toContainText(`Updating to ${NEXT}`)
      Object.assign(info, { current: NEXT, available: false, last: { state: 'unheard', version: '99.0.1' } }) // somebody else has put another version there meanwhile
    }
    srv.update()
    await expect(line(page)).toBeVisible({ timeout: 30_000 })
    await page.waitForTimeout(1000)
    expect([n(), await bundle(page)]).toEqual([0, 'old'])
  })
})

const PARTS = ['settings', 'update', 'push', 'tokens', 'audit'].map((p) => `GET /api/${p}`)
test('the button reads everything again and leaves text, focus and tiles alone; closed, Settings asks for nothing', async ({ page, srv }) => {
  await visit(page, srv.url)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await settings(page).getByRole('link', { name: /^Security/ }).click()
  await expect(settings(page).locator('.log')).not.toContainText('Loading')
  const name = page.getByLabel('Token name'), drawn = () => page.evaluate(() => (window as unknown as { __sgTiles: { drawn: number } }).__sgTiles.drawn), tiles = await drawn()
  await name.fill('kept')
  srv.asked.length = 0
  await page.evaluate(() => document.querySelector<HTMLElement>('.again')!.click()) // without taking the focus
  await expect.poll(() => PARTS.every((p) => srv.asked.includes(p))).toBe(true)
  await expect(settings(page).getByRole('button', { name: 'Refresh', exact: true })).toHaveAttribute('aria-busy', 'false')
  await expect(settings(page).getByText('Refreshed.')).toBeAttached()
  await expect(name).toHaveValue('kept')
  await expect(name).toBeFocused()
  expect(await drawn()).toBe(tiles)
  await settings(page).getByRole('button', { name: /Close/ }).click()
  await expect(settings(page)).toHaveCount(0)
  srv.asked.length = 0
  await hide(page, true); await hide(page, false)
  await page.waitForTimeout(1500)
  expect(srv.asked.filter((x) => PARTS.includes(x))).toEqual([])
})

test('a refresh that fails says so and how old the rest is; back on the line it reads by itself', async ({ page, srv }) => {
  await visit(page, `${srv.url}/settings/advanced`)
  await expect(settings(page)).toContainText('Backup')
  srv.down = ['/api/settings', '/api/server']
  const again = settings(page).getByRole('button', { name: 'Refresh', exact: true })
  await again.click()
  await expect(settings(page)).toContainText(/Could not refresh\. What you see is from \d\d:\d\d/, { timeout: 15_000 })
  await expect(settings(page)).toContainText('Backup')
  await expect(again).toHaveAttribute('aria-busy', 'false')
  srv.down = []
  await settings(page).getByRole('button', { name: 'Try again' }).click()
  await expect(settings(page)).not.toContainText('Could not refresh')
  srv.down = ['/api/status', '/api/events']; srv.restart()
  await expect(settings(page)).toContainText('The server cannot be reached', { timeout: 30_000 })
  srv.asked.length = 0
  srv.down = []
  await expect.poll(() => PARTS.slice(0, 4).every((p) => srv.asked.includes(p)), { timeout: 30_000 }).toBe(true)
})

test('a slow server: after four seconds the page says so and stops turning, and the answer still comes in', async ({ page, srv }) => {
  await visit(page, srv.url)
  srv.slow['/api/settings'] = 7000
  srv.asked.length = 0
  await page.goto(`${srv.url}/settings/advanced`)
  await expect(settings(page).locator('.panel')).toContainText('The server is slow to answer', { timeout: 6500 })
  await expect(settings(page)).toContainText('Plugin API') // nobody pressed anything
  expect(srv.asked.filter((x) => x === 'GET /api/settings')).toHaveLength(1)
  const again = settings(page).getByRole('button', { name: 'Refresh', exact: true })
  await again.click()
  await expect(again).toHaveAttribute('aria-busy', 'true')
  await expect(settings(page)).toContainText(/This is taking long\. What you see is from \d\d:\d\d/, { timeout: 6500 })
  await expect(again).toHaveAttribute('aria-busy', 'false')
  await expect(settings(page)).toContainText('Plugin API')
  await expect(settings(page)).not.toContainText('This is taking long', { timeout: 10_000 })
  expect(srv.asked.filter((x) => x === 'GET /api/settings')).toHaveLength(2)
})

for (const [width, height, style] of [[320, 568, 'fun'], [390, 844, 'boring'], [844, 390, 'fun'], [1280, 800, 'fun'], [1280, 800, 'boring']] as const) test(`the line and the messages fit ${width}x${height}, ${style}`, async ({ browser, srv }) => {
  const touch = width < 1000, page = await browser.newPage({ viewport: { width, height }, hasTouch: touch, isMobile: touch, serviceWorkers: 'allow' }), shot = async (name: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${width}-${style}.png` }) }
  await visit(page, `${srv.url}/?style=${style}&theme=${width === 844 ? 'night' : 'light'}`)
  await page.keyboard.press('Shift')
  srv.update()
  await expect(line(page)).toBeVisible({ timeout: 30_000 })
  await shot('line')
  const fits = () => page.evaluate(() => [...document.querySelectorAll('.newer, .newer *, .refreshed, .refreshed *, .again, .settings .x, .up')].filter((e) => { const b = e.getBoundingClientRect(); return b.width && (b.left < 0 || b.right > innerWidth + 0.5 || (e.matches('button') && (b.height < 43.5 || b.width < 43.5))) }).map((e) => e.className))
  expect(await fits()).toEqual([])
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await settings(page).getByRole('link', { name: /^Advanced/ }).click()
  await expect(settings(page)).toContainText('Backup')
  srv.down = ['/api/settings']
  await settings(page).getByRole('button', { name: 'Refresh', exact: true }).click()
  await expect(settings(page)).toContainText('Could not refresh.', { timeout: 15_000 })
  await shot('failed')
  expect(await fits()).toEqual([])
  expect(await page.evaluate(() => { const [a, b, c] = ['.again', '.settings .x', '.up'].map((q) => document.querySelector(q)?.getBoundingClientRect()); const hit = (p?: DOMRect, q?: DOMRect) => !!p && !!q && p.left < q.right && q.left < p.right && p.top < q.bottom && q.top < p.bottom; return hit(a, b) || hit(a, c) })).toBe(false)
  await page.close()
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 500 }, hasTouch: true, isMobile: true })
  test('a pull from the top reads again; a scroll from lower down, a sideways move, a second finger and a short pull do not', async ({ page, srv }) => {
    await visit(page, `${srv.url}/settings/advanced`)
    await expect(settings(page)).toContainText('Backup')
    const cdp = await page.context().newCDPSession(page), sign = page.locator('.pull')
    const drag = async (path: [number, number][], fingers = 1, before?: () => Promise<unknown>) => {
      const at = ([x, y]: [number, number]) => Array.from({ length: fingers }, (_, i) => ({ x: x + i * 60, y, id: i }))
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(path[0]) })
      for (const p of path.slice(1)) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(p) })
      await before?.()
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    }
    const line = (dx: number, dy: number, n = 12): [number, number][] => Array.from({ length: n + 1 }, (_, i) => [150 + (dx * i) / n, 200 + (dy * i) / n])
    const asked = async (go: () => Promise<unknown>) => { await page.waitForTimeout(100); srv.asked.length = 0; await go(); await page.waitForTimeout(300); return srv.asked.includes('GET /api/settings') }
    expect(await asked(() => drag(line(0, 60)))).toBe(false)
    expect(await asked(() => drag(line(170, 40)))).toBe(false)
    expect(await asked(() => drag(line(0, 200), 2))).toBe(false)
    const inner = page.locator('.settings .inner')
    await inner.evaluate((e) => { e.scrollTop = 80 })
    expect(await asked(() => drag(line(0, 260)))).toBe(false)
    await inner.evaluate((e) => { e.scrollTop = 0 })
    expect(await asked(() => drag(line(0, 200), 1, async () => { await expect(sign).toHaveClass(/armed/); if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/pull.png` }); expect(await sign.evaluate((e) => getComputedStyle(e).transform)).not.toBe('none') }))).toBe(true)
    await expect(sign).not.toHaveClass(/armed/)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    expect(await asked(() => drag(line(0, 200), 1, async () => { await expect(sign).toHaveClass(/armed/); expect(await sign.evaluate((e) => getComputedStyle(e).transform)).toBe('none') }))).toBe(true)
  })
})
