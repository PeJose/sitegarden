import { expect, test } from '@playwright/test'
import { PASSWORD, TOKEN } from './creds'

test('password mode: login page, wrong and right password, API 401 and the bearer token', async ({ page, request }) => {
  await page.goto('/')
  await expect(page).toHaveURL(/\/login$/)
  await page.getByPlaceholder('Password').fill('wrong')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByText('Wrong password')).toBeVisible()
  await page.getByPlaceholder('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('img', { name: /^copperleaf\.example: / })).toBeVisible()

  expect((await request.get('/api/status')).status()).toBe(401) // the request fixture has no cookie
  expect((await request.get('/api/status', { headers: { authorization: 'Bearer nope' } })).status()).toBe(401)
  await expect.poll(async () => (await request.get('/api/status', { headers: { authorization: `Bearer ${TOKEN}` } })).status()).toBe(200) // 503 while the server starts
})

test('a generated token works as a bearer until it is revoked, and cannot manage tokens', async ({ page, request }) => {
  await page.goto('/login')
  await page.getByPlaceholder('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.getByRole('button', { name: 'Settings' }).click()
  const s = page.getByRole('region', { name: 'Settings' })
  await s.getByRole('link', { name: /^Security/ }).click()
  await expect(s).toContainText('owner, signed in with the password')
  await s.getByLabel('Token name').fill('ci')
  await s.getByRole('button', { name: 'Generate' }).click()
  const token = (await s.locator('.once code').textContent())!
  expect(token).toMatch(/^sg_/)
  const bearer = { headers: { authorization: `Bearer ${token}` } }
  expect((await request.get('/api/status', bearer)).status()).toBe(200)
  expect((await request.get('/api/tokens', bearer)).status()).toBe(403)
  expect((await request.post('/api/update', { ...bearer, data: { version: '9.9.9' } })).status()).toBe(403)
  expect((await request.put('/api/update', { ...bearer, data: { auto: true } })).status()).toBe(403)
  await s.locator('.irow', { hasText: 'ci' }).getByRole('button', { name: 'Revoke' }).click()
  await s.getByRole('button', { name: 'yes' }).click()
  await expect(s.locator('.irow', { hasText: 'created' })).toHaveCount(0)
  expect((await request.get('/api/status', bearer)).status()).toBe(401)
})

test('without a session the manifest and its icons load, the worker script does not', async ({ request }) => {
  const m = await request.get('/manifest.webmanifest')
  expect([m.status(), m.headers()['content-type']]).toEqual([200, 'application/manifest+json'])
  for (const { src } of (await m.json()).icons) expect((await request.get(src)).headers()['content-type'], src).toBe('image/png')
  expect((await request.get('/apple-touch-icon.png')).headers()['content-type']).toBe('image/png')
  expect((await request.get('/sw.js', { maxRedirects: 0 })).status()).toBe(302)
})

test.describe('with the service worker', () => {
  test.use({ serviceWorkers: 'allow' })
  test('an ended session leads to the sign-in page, which is never saved as the app; an open page says it is not signed in', async ({ page, context }) => {
    const pin = page.getByRole('img', { name: /^copperleaf\.example: / })
    const signIn = async () => { await page.getByPlaceholder('Password').fill(PASSWORD); await page.getByRole('button', { name: 'Sign in' }).click(); await expect(pin).toBeVisible() }
    const saved = () => page.evaluate(async () => { const c = await caches.open('sitegarden-v1'); return { paths: (await c.keys()).map((r) => new URL(r.url).pathname), page: await (await c.match('/'))?.text() } })
    await page.goto('/')
    await signIn()
    await expect.poll(async () => { const { paths } = await saved(); return ['/', '/api/release', '/api/status'].every((p) => paths.includes(p)) }).toBe(true)

    await context.clearCookies()
    await page.evaluate(() => { dispatchEvent(new Event('online')) }) // reconnects at once
    await expect(page.locator('.strip')).toContainText('Not signed in, last seen')
    await page.locator('.strip').getByRole('button', { name: 'Sign in' }).click()
    await expect(page).toHaveURL(/\/login$/)
    const s = await saved()
    expect(s.paths).not.toContain('/login')
    expect(s.page).toContain('/assets/')
    await context.setOffline(true)
    await page.goto('/')
    await expect(pin).toBeVisible()
    await context.setOffline(false)
    await page.goto('/login')
    await signIn()
    await expect(page.locator('.strip')).not.toContainText('Not signed in')
  })
})
