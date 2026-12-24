import { expect, test, type Page } from '@playwright/test'

test.use({ serviceWorkers: 'allow' }) // the shared config blocks them

const pins = (page: Page, name: RegExp) => page.locator('.pane').getByRole('img', { name })
const drawn = (page: Page) => page.evaluate(() => (window as unknown as { __sgTiles?: { drawn: number } }).__sgTiles?.drawn ?? 0)
const saved = (page: Page) => page.evaluate(async () => (await (await caches.open('sitegarden-v1')).keys()).map((r) => new URL(r.url).pathname))

// The page, its map and its statuses are on the device.
async function visit(page: Page) {
  await page.goto('/')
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
