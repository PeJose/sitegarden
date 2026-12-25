import { expect, test, type Page } from '@playwright/test'
import { TOKEN } from '../plugins/github/fake'

// The tests build on each other: the first one turns the plugin on.
test.describe.configure({ mode: 'serial', retries: 0 })
const control = Number(process.env.E2E_PORT) + 3
const github = async (change?: object) => (await fetch(`http://127.0.0.1:${control}`, { method: 'POST', body: change ? JSON.stringify(change) : '' })).json() as Promise<{ path: string; auth: boolean; status: number }[]>
const card = (page: Page, name: string) => page.getByRole('complementary', { name: `${name} details` })
const show = async (page: Page, id: string, name: string, still = true) => {
  await page.goto(`/?select=${id}${still ? '&still=1' : ''}`)
  await expect(card(page, name)).toBeVisible()
  return card(page, name)
}

test('an upgrade changes nothing until the plugin is turned on in Settings; then repo nodes tell about their CI', async ({ page }) => {
  const c = await show(page, 'fernhill-repo', 'acme/fernhill', false)
  await expect(c.getByText('Not checked yet')).toBeVisible()
  await expect(c.locator('.feed')).toHaveCount(0)
  expect(await github()).toEqual([])

  await page.goto('/settings/integrations')
  const box = page.getByRole('checkbox', { name: /GitHub/ })
  await expect(box).not.toBeChecked()
  await box.click()
  await expect(box).toBeChecked({ timeout: 30_000 })
  await expect(page.getByText('GITHUB_READ is set')).toBeVisible()
  await expect(page.locator('.irow', { hasText: /github.*loaded/ })).toBeVisible()

  await expect.poll(async () => (await (await page.request.get('/api/status')).json()).nodes['fernhill-repo'].status, { timeout: 30_000 }).toBe('degraded')
  const d = await show(page, 'fernhill-repo', 'acme/fernhill')
  await expect(d.getByText('CI failing')).toBeVisible()
  await expect(d.getByText('RECENT RUNS')).toBeVisible()
  const log = await github()
  expect(log.length).toBeGreaterThan(0)
  expect(log.every((l) => l.auth)).toBe(true)
})

test('text from GitHub is text, links lead to github.com, the token stays on the server', async ({ page }) => {
  const bodies: Promise<string>[] = []
  page.on('response', (r) => { if (r.url().includes('/api/') && !r.url().includes('/api/events')) bodies.push(r.text().catch(() => '')) })
  const c = await show(page, 'fernhill-repo', 'acme/fernhill')
  await expect(c.getByRole('region', { name: 'GitHub' })).toContainText('Deploy to the server')
  await c.getByRole('button', { name: 'Show all 5' }).first().click()
  await expect(c.getByText('<img src=x onerror=').first()).toBeVisible()
  expect(await c.locator('img').count()).toBe(0)
  expect(await page.evaluate(() => '__hacked' in window)).toBe(false)
  const hrefs = await c.locator('.feed a').evaluateAll((l) => l.map((a) => (a as HTMLAnchorElement).href))
  expect(hrefs.length).toBeGreaterThan(8)
  expect(hrefs.every((h) => /^https:\/\/github\.com\/acme\/fernhill\/(actions\/runs|commit|pull)\/\w+$/.test(h))).toBe(true)
  const seen = (await Promise.all(bodies)).join()
  expect(seen).toContain('Deploy to the server')
  expect(seen).not.toContain(TOKEN)
})

for (const [width, height] of [[320, 568], [390, 844], [844, 390]]) test.describe(`${width}x${height}`, () => {
  test.use({ viewport: { width, height }, hasTouch: true, isMobile: true })
  test('fits the phone: nothing sticks out, everything to tap is 44 px high', async ({ page }) => {
    const c = await show(page, 'fernhill-repo', 'acme/fernhill'), first = c.getByRole('region', { name: 'GitHub' })
    await expect(first).toContainText('Deploy to the server')
    for (const more = c.getByRole('button', { name: /^Show all/ }); await more.count();) await more.first().click()
    const bad = await c.evaluate((el) => {
      const box = el.getBoundingClientRect(), out: string[] = []
      if (box.left < 0 || box.right > innerWidth + 0.5 || document.documentElement.scrollWidth > innerWidth) out.push('sheet')
      for (const x of el.querySelectorAll('.feed, .feed *')) { const b = x.getBoundingClientRect(); if (b.width && (b.left < box.left - 0.5 || b.right > box.right + 0.5)) out.push(x.className || x.tagName) }
      for (const x of el.querySelectorAll('.feed a, .feed button')) if (x.getBoundingClientRect().height < 43.5) out.push(`low ${x.textContent}`)
      return out
    })
    expect(bad).toEqual([])
    const last = c.locator('.feed').last().locator('.feed-row').last()
    await last.scrollIntoViewIfNeeded()
    await expect(last).toBeInViewport()
  })
})

test('a repo that is not found is explained and is not an outage; a repo is found through its link', async ({ page }) => {
  await expect((await show(page, 'copperleaf-repo', 'acme/copperleaf', false)).locator('.feed-note.warn')).toContainText('GitHub finds no repo acme/copperleaf with this token')
  await expect(card(page, 'acme/copperleaf').getByText('No news from GitHub')).toBeVisible()
  await expect((await show(page, 'notes-repo', 'notes', false)).locator('.feed').first()).toContainText('CI passed on main')
})

test('GitHub down: the last data stays with its age; the card catches up when it is back', async ({ page }) => {
  await page.waitForTimeout(15_000) // "Check now" asks at most this often
  await github({ down: true })
  expect((await page.request.post('/api/refresh', { data: { node: 'fernhill-repo' } })).ok()).toBe(true)
  const c = await show(page, 'fernhill-repo', 'acme/fernhill', false)
  await expect(c.locator('.feed-note.warn')).toContainText(/GitHub does not answer\..*What you see is from/)
  await expect(c.getByText('CI failing')).toBeVisible()
  await expect(c.getByRole('region', { name: 'GitHub' })).toContainText('Deploy to the server')
  await github({ down: false })
  await page.waitForTimeout(15_500)
  await page.request.post('/api/refresh', { data: { node: 'fernhill-repo' } })
  await expect(c.locator('.feed-note.warn')).toHaveCount(0)
})

test('Settings says when the config on the server is what stands in the way', async ({ page }) => {
  await page.route('**/api/plugins/github', (r) => r.fulfill({ status: 422, json: { error: 'stored config is invalid', issues: [{ line: 9, message: 'x' }] } }))
  await page.goto('/settings/integrations')
  await page.getByRole('checkbox', { name: /GitHub/ }).click()
  await expect(page.getByRole('alert')).toContainText('has a mistake in line 9')
  await expect(page.getByRole('checkbox', { name: /GitHub/ })).toBeChecked()
})

test('turned off again: no section, no status from it', async ({ page }) => {
  await page.goto('/settings/integrations')
  await page.getByRole('checkbox', { name: /GitHub/ }).click()
  await expect(page.getByRole('checkbox', { name: /GitHub/ })).not.toBeChecked()
  const { nodes } = await (await page.request.get('/api/status')).json()
  expect([nodes['fernhill-repo'].status, nodes['fernhill-repo'].checks]).toEqual(['unknown', []])
  expect((await page.request.get('/api/details/github?node=fernhill-repo')).status()).toBe(404)
})
