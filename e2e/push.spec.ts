import { createECDH } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'

// Nothing here reaches a push service: subscriptions are made up, with an address that cannot exist, and pushes are handed to the worker by the browser itself.
test.use({ serviceWorkers: 'allow', channel: 'chromium' }) // the full browser: the headless shell, Playwright's default, shows no notifications
const ecdh = createECDH('prime256v1')
ecdh.generateKeys()
const keys = { p256dh: ecdh.getPublicKey('base64url'), auth: Buffer.alloc(16, 1).toString('base64url') }

// A browser with push: `answer` is what the owner says to the permission question. State lives in localStorage, like a real subscription outlives the page.
const stub = (page: Page, answer: NotificationPermission) => page.addInitScript(({ answer, keys }) => {
  const get = (k: string) => localStorage.getItem(`stub-${k}`)
  const sub = () => get('endpoint') ? { endpoint: get('endpoint'), options: {}, toJSON: () => ({ endpoint: get('endpoint'), keys }), unsubscribe: async () => { localStorage.removeItem('stub-endpoint'); return true } } : null
  Object.defineProperty(Notification, 'permission', { get: () => get('permission') ?? 'default' })
  Notification.requestPermission = async () => { localStorage.setItem('stub-asked', String(Number(get('asked') ?? 0) + 1)); localStorage.setItem('stub-permission', answer); return answer }
  PushManager.prototype.getSubscription = async () => sub() as unknown as PushSubscription
  PushManager.prototype.subscribe = async () => { localStorage.setItem('stub-endpoint', `https://push.invalid/${Math.random()}`); return sub() as unknown as PushSubscription }
}, { answer, keys })
const section = (page: Page) => page.locator('.push')
const toggle = (page: Page) => section(page).getByRole('checkbox', { name: /Tell this device/ })

test('notifications are turned on by a tap, tested, kept over a reload, removed from another device and turned off', async ({ page, request }) => {
  await stub(page, 'granted')
  await page.route('**/api/push/*/test', (route) => route.fulfill({ json: { ok: true } }))
  const devices = async () => (await (await request.get('/api/push')).json()).devices as { id: number; label: string }[]
  await request.post('/api/push', { data: { endpoint: 'https://push.invalid/other', keys }, headers: { 'User-Agent': 'Mozilla/5.0 (iPhone) Safari/604.1' } })
  await page.goto('/settings/notifications')
  const s = section(page)
  await expect(toggle(page)).toBeEnabled()
  await expect(toggle(page)).not.toBeChecked()
  expect(await page.evaluate(() => localStorage.getItem('stub-asked'))).toBeNull() // not asked before the tap
  await toggle(page).click()
  await expect(toggle(page)).toBeChecked()
  expect(await devices()).toHaveLength(2)
  await s.getByRole('button', { name: 'Send a test' }).click()
  await expect(s).toContainText('Sent. It should show up in a few seconds.')

  await expect(s.locator('.irow')).toHaveCount(1)
  await s.getByRole('button', { name: 'Remove Safari on iPhone' }).click()
  await s.getByRole('button', { name: 'yes' }).click()
  await expect(s.locator('.irow')).toHaveCount(0)

  await page.reload()
  await expect(toggle(page)).toBeChecked()
  const [mine] = await devices()
  await request.delete(`/api/push/${mine.id}`) // as another device would
  await page.reload()
  await expect(toggle(page)).toBeEnabled()
  await expect(toggle(page)).not.toBeChecked()
  expect(await devices()).toHaveLength(0)

  await toggle(page).click()
  await expect(toggle(page)).toBeChecked()
  await toggle(page).click()
  await expect(toggle(page)).not.toBeChecked()
  expect(await devices()).toHaveLength(0)
})

test('Settings says in plain words why notifications cannot be turned on', async ({ page, browser, baseURL }) => {
  await stub(page, 'denied')
  await page.goto('/settings/notifications')
  await toggle(page).click()
  await expect(section(page)).toContainText('blocked on this device. To allow them')
  await expect(toggle(page)).toHaveCount(0)
  await page.route('**/api/push', (route) => route.fulfill({ status: 401, json: { error: 'unauthorized' } }))
  await page.reload()
  await expect(section(page)).toContainText('Sign in to get notifications.')

  for (const [userAgent, secure, text] of [
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) Safari/604.1', true, 'first add sitegarden to the home screen'],
    ['Mozilla/5.0 (X11; Linux) Old/1', true, 'This browser cannot show notifications'],
    ['Mozilla/5.0 (X11; Linux) Old/1', false, 'Notifications need a secure connection'],
  ] as const) {
    const context = await browser.newContext({ userAgent, serviceWorkers: 'block', baseURL }), p = await context.newPage()
    await p.addInitScript((secure) => { delete (window as { PushManager?: unknown }).PushManager; if (!secure) Object.defineProperty(window, 'isSecureContext', { value: false }) }, secure)
    await p.goto('/settings/notifications')
    await expect(section(p)).toContainText(text)
    await context.close()
  }
})

test('when the server cannot confirm this device, Settings says so and offers to try again', async ({ page, request }) => {
  await stub(page, 'granted')
  await page.goto('/settings/notifications')
  await toggle(page).click()
  await expect(toggle(page)).toBeChecked()
  let down = true
  await page.route('**/api/push', (route) => down && route.request().method() === 'POST' ? route.fulfill({ status: 502, body: 'bad gateway' }) : route.continue())
  await page.reload()
  const s = section(page)
  await expect(s).toContainText('could not confirm that they still are')
  await expect(toggle(page)).toHaveCount(0)
  await expect(s.locator('.irow')).toHaveCount(0) // not listed as another device
  down = false
  await s.getByRole('button', { name: 'Try again' }).click()
  await expect(toggle(page)).toBeChecked()
  await toggle(page).click()
  await expect(toggle(page)).not.toBeChecked()
  expect((await (await request.get('/api/push')).json()).devices).toHaveLength(0)
})

test('the section fits a phone 320 px wide with targets of 44 px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 })
  await stub(page, 'granted')
  await page.route('**/api/push', (route) => route.fulfill({ json: route.request().method() === 'POST' ? { id: 1 } : { key: keys.p256dh, devices: [{ id: 1, label: 'Chrome on Android', created: 1, last_ok: null }, { id: 2, label: 'Samsung Internet on an unknown device', created: 1, last_ok: Date.now() }] } }))
  await page.goto('/settings/notifications')
  await toggle(page).click()
  const s = section(page)
  await expect(s.locator('.irow')).toHaveCount(1)
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/push-320.png` })
  await s.getByRole('button', { name: /^Remove/ }).click()
  for (const target of [s.locator('.switch'), s.getByRole('button', { name: 'Send a test' }), s.getByRole('button', { name: 'yes' }), s.getByRole('button', { name: 'no' })]) {
    const b = (await target.boundingBox())!
    expect(b.height).toBeGreaterThanOrEqual(44)
    expect(b.width).toBeGreaterThanOrEqual(44)
    expect(b.x + b.width).toBeLessThanOrEqual(320)
  }
  expect(await page.evaluate(() => { const r = document.querySelector('.sheet.wide')!; return r.scrollWidth - r.clientWidth })).toBe(0)
})

test('the worker shows a push, recovery replaces down, and a tap selects the node in the open app', async ({ page, context, baseURL }) => {
  await context.grantPermissions(['notifications'], { origin: new URL(baseURL!).origin })
  await page.goto('/settings/notifications')
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker')
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => {}))
  const cdp = await page.context().newCDPSession(page), found = new Promise<string>((resolve) => { cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => { if (e.registrations[0]) resolve(e.registrations[0].registrationId) }) })
  await cdp.send('ServiceWorker.enable')
  const registrationId = await found
  const push = (m: object) => cdp.send('ServiceWorker.deliverPushMessage', { origin: new URL(baseURL!).origin, registrationId, data: JSON.stringify(m) })
  const shown = () => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => [n.title, n.body, n.tag, n.badge.replace(location.origin, '')]))
  await push({ title: 'copperleaf-site is down', body: 'copperleaf · timeout', tag: 'node:copperleaf-site', node: 'copperleaf-site' })
  await expect.poll(shown).toEqual([['copperleaf-site is down', 'copperleaf · timeout', 'node:copperleaf-site', '/badge-96.png']])
  await push({ title: 'copperleaf-site is back up', body: 'copperleaf · down for 3 min', tag: 'node:copperleaf-site', node: 'copperleaf-site' })
  await expect.poll(shown).toEqual([['copperleaf-site is back up', 'copperleaf · down for 3 min', 'node:copperleaf-site', '/badge-96.png']])

  // The system's notification cannot be tapped from here, so the worker gets the event a tap sends.
  await expect(page.getByRole('region', { name: 'Settings' })).toBeVisible()
  await worker.evaluate(async () => {
    const sw = self as unknown as { registration: ServiceWorkerRegistration; dispatchEvent(e: Event): void }
    const [notification] = await sw.registration.getNotifications()
    sw.dispatchEvent(Object.assign(new Event('notificationclick'), { notification, waitUntil() {} }))
  })
  await expect(page.getByRole('complementary', { name: 'copperleaf.example details' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Settings' })).toHaveCount(0)
  await expect.poll(shown).toEqual([])
})
