import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'

const VERSION = (JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }).version // another one would make the page look for a new version

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }
const sheet = (page: Page) => page.getByRole('region', { name: 'Settings', exact: true }), gear = (page: Page) => page.getByRole('button', { name: 'Settings', exact: true })
const row = (page: Page, name: string) => sheet(page).getByRole('link', { name: new RegExp(`^${name}`) }), title = (page: Page, name: string) => sheet(page).getByRole('heading', { name, exact: true, level: 2 })
const path = (page: Page) => page.evaluate(() => location.pathname)
const shot = async (page: Page, name: string) => { if (process.env.SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) } }
const ALL = ['General', 'Notifications', 'Integrations', 'Security', 'Advanced']
const problems = (page: Page, list: { id: string; text: string }[], more: object = {}) => page.route('**/api/status', async (r) => { const a = await r.fetch(), j = await a.json(); return r.fulfill({ json: { ...j, server: { ...j.server, problems: list.map((p) => ({ ...p, since: 1 })) }, ...more } }) })
const update = (page: Page, more: object = {}) => page.route('**/api/update', (r) => r.fulfill({ json: { enabled: true, current: VERSION, latest: '99.0.0', checkedAt: Date.now(), failed: false, available: true, auto: false, agent: true, last: null, ...more } }))

// The server is the same for all files: no tokens that others have made.
test.beforeEach(async ({ request }) => {
  for (const { id } of await (await request.get('/api/tokens')).json()) expect((await request.delete(`/api/tokens/${id}`)).ok()).toBe(true)
})

test.describe('on a phone', () => {
  test.use(PHONE)

  test('the list says how things are, a tap opens a category, and the button, the back gesture and Esc each go up one level', async ({ page }) => {
    await update(page)
    await page.goto('/?still=1')
    await gear(page).tap()
    await expect(title(page, 'Settings')).toBeFocused()
    await expect(sheet(page).getByRole('link')).toHaveCount(5)
    await expect(row(page, 'General')).toContainText('99.0.0 is available')
    await expect(row(page, 'General').locator('.flag.new')).toBeVisible()
    await expect(row(page, 'Security')).toContainText('Sign-in is off, no tokens')
    await expect(row(page, 'Advanced')).toContainText('All well, config revision')
    await shot(page, 'list-390')
    const ways = [() => sheet(page).getByRole('button', { name: 'Settings', exact: true }).tap(), () => page.goBack(), () => page.keyboard.press('Escape')]
    for (const back of ways) {
      await row(page, 'Security').tap()
      await expect(title(page, 'Security')).toBeFocused()
      await expect(page).toHaveURL(/\/settings\/security$/)
      await expect(sheet(page).getByRole('link')).toHaveCount(0)
      await back()
      await expect(row(page, 'Security')).toBeFocused()
      await expect(page).toHaveURL(/\/settings$/)
    }
    const length = await page.evaluate(() => history.length)
    await page.goBack()
    await expect(sheet(page)).toHaveCount(0)
    await expect(gear(page)).toBeFocused()
    await gear(page).tap()
    await row(page, 'General').tap()
    await sheet(page).getByRole('button', { name: 'Close Settings' }).tap() // from two levels down
    await expect(sheet(page)).toHaveCount(0)
    await expect.poll(() => path(page)).toBe('/')
    expect(await page.evaluate(() => history.length)).toBeLessThanOrEqual(length) // opening and closing piles up nothing
    await page.goForward()
    await expect(sheet(page)).toBeVisible()
  })

  test('Esc twice in one go ends on the map and not outside of the app', async ({ page }) => {
    await page.goto('/?still=1')
    await gear(page).tap()
    await row(page, 'Advanced').tap()
    await expect(title(page, 'Advanced')).toBeVisible()
    await page.evaluate(() => { for (let i = 0; i < 2; i++) document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })) })
    await expect(sheet(page)).toHaveCount(0)
    await expect.poll(() => page.evaluate(() => location.href)).toMatch(/\/\?still=1$/)
  })

  test('an address opens its category, also after a reload, and from there back leads through the list to the map', async ({ page }) => {
    for (const reload of [false, true]) {
      await page.goto('/settings/notifications')
      if (reload) await page.reload()
      await expect(title(page, 'Notifications')).toBeVisible()
      await page.goBack()
      await expect(row(page, 'Notifications')).toBeVisible()
      expect(await path(page)).toBe('/settings')
      await page.goBack()
      await expect(sheet(page)).toHaveCount(0)
      await expect(page.locator('.strip')).toBeVisible()
      expect(await path(page)).toBe('/')
    }
    await page.goto('/settings/gone')
    await expect(sheet(page).getByRole('link')).toHaveCount(5)
    await expect.poll(() => path(page)).toBe('/settings')
  })

  test('the list is where it was left', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 340 })
    await page.goto('/settings')
    await expect(row(page, 'Advanced')).toContainText('revision')
    await row(page, 'Advanced').scrollIntoViewIfNeeded()
    const top = () => page.locator('.settings .inner').evaluate((e) => e.scrollTop), was = await top()
    expect(was).toBeGreaterThan(20)
    await row(page, 'Advanced').tap()
    await expect(title(page, 'Advanced')).toBeVisible()
    expect(await top()).toBe(0)
    await page.goBack()
    await expect(row(page, 'Advanced')).toBeFocused()
    expect(await top()).toBe(was)
  })

  test('turned sideways the list becomes a menu beside the category, and back upright one is where one was', async ({ page }) => {
    await page.goto('/?still=1')
    await gear(page).tap()
    await row(page, 'Security').tap()
    await page.setViewportSize({ width: 844, height: 390 })
    await expect(row(page, 'Security')).toHaveAttribute('aria-current', 'page')
    await row(page, 'Advanced').tap()
    await expect(title(page, 'Advanced')).toBeFocused()
    await page.setViewportSize(PHONE.viewport)
    await expect(sheet(page).getByRole('link')).toHaveCount(0)
    await expect(title(page, 'Advanced')).toBeVisible()
    await page.goBack()
    await expect(row(page, 'Advanced')).toBeVisible()
    await page.goBack()
    await expect(sheet(page)).toHaveCount(0)
  })

  test('the command bar in the menu opens a category with the list behind it', async ({ page }) => {
    await page.goto('/?still=1')
    await page.getByRole('button', { name: 'Show the menu' }).tap()
    await page.getByRole('combobox', { name: 'Command' }).fill('tokens')
    await page.waitForTimeout(400)
    await page.getByRole('option', { name: /^API tokens/ }).tap()
    await expect(sheet(page).getByRole('heading', { name: 'API tokens' })).toBeFocused()
    await page.goBack()
    await expect(row(page, 'Security')).toBeVisible()
    await page.goBack()
    await expect(sheet(page)).toHaveCount(0)
  })
})

test('on a desktop a menu stands beside the category; Esc, once, and back lead to the map', async ({ page }) => {
  await page.goto('/')
  await gear(page).click()
  await expect(row(page, 'General')).toHaveAttribute('aria-current', 'page')
  for (const c of ALL) {
    await row(page, c).click()
    await expect(title(page, c)).toBeFocused()
    await expect(sheet(page).locator('[aria-current=page]')).toHaveText(new RegExp(`^${c}`))
    expect(await path(page)).toBe(`/settings/${c.toLowerCase()}`)
  }
  await shot(page, 'desktop')
  await page.reload()
  await expect(title(page, 'Advanced')).toBeVisible()
  await page.goBack()
  await expect(sheet(page)).toHaveCount(0)
  await gear(page).click()
  await row(page, 'Security').click()
  await page.keyboard.press('Escape')
  await expect(sheet(page)).toHaveCount(0)
  await expect(gear(page)).toBeFocused()
  await expect.poll(() => path(page)).toBe('/')
})

test('nothing that Settings had is lost', async ({ page }) => {
  await update(page)
  const has: Record<string, (string | RegExp)[]> = {
    general: ['Fun', 'Boring', 'The garden map.', 'Version 99.0.0 is available.', 'What is new', 'Update to 99.0.0', 'Check for updates', 'Last checked', 'Update automatically'],
    notifications: ['This device', 'Other devices'],
    integrations: ['essentials', 'loaded', 'GitHub status'],
    security: ['Generate', 'Who did what', 'read statuses and change the map without signing in'],
    advanced: ['Version', 'Plugin API', 'Web SDK', 'Renderer', /rev \d+/, 'Demo mode', 'Disk', 'deploy now', 'webhook now', 'plant an estate', 'remove last estate'],
  }
  for (const [c, texts] of Object.entries(has)) {
    await page.goto(`/settings/${c}`)
    for (const t of texts) await expect(sheet(page).locator('.panel')).toContainText(t)
  }
  await page.route('**/api/settings', async (r) => { const a = await r.fetch(); return r.fulfill({ json: { ...await a.json(), demo: false } }) })
  await page.reload()
  await expect(sheet(page).locator('.panel')).toContainText('Backup')
  await expect(sheet(page).getByRole('button', { name: 'deploy now' })).toHaveCount(0)
})

test('the theme in Settings and the button on the map are one switch', async ({ page }) => {
  await page.goto('/')
  await gear(page).click()
  const dark = sheet(page).getByRole('button', { name: 'Dark' }), light = sheet(page).getByRole('button', { name: 'Light' }), quick = page.getByRole('button', { name: /^Theme:/ })
  await dark.click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'night')
  await page.keyboard.press('Escape')
  await expect(quick).toHaveAccessibleName('Theme: dark')
  await quick.click()
  await gear(page).click()
  await expect(light).toHaveAttribute('aria-pressed', 'true')
  await expect(dark).toHaveAttribute('aria-pressed', 'false')
})

test('a look and a theme chosen in Settings win over those of the address, also after a reload', async ({ page }) => {
  await page.goto('/?style=boring&theme=night&still=1')
  await gear(page).click()
  await sheet(page).getByRole('button', { name: 'Fun' }).click()
  await sheet(page).getByRole('button', { name: 'Light' }).click()
  await page.keyboard.press('Escape')
  await expect(sheet(page)).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => location.search)).toBe('?still=1')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-style', 'fun')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
})

test('two presses of Enter make one token', async ({ page }) => {
  let made = 0
  await page.route('**/api/tokens', async (r) => { if (r.request().method() === 'POST') { made++; await new Promise((done) => setTimeout(done, 300)); return r.fulfill({ status: 201, json: { id: 1, name: 'twice', token: 'sg_x' } }) } return r.fulfill({ json: [] }) })
  await page.goto('/settings/security')
  await page.getByLabel('Token name').fill('twice')
  await page.evaluate(() => { const f = document.querySelector<HTMLFormElement>('.tokform')!; f.requestSubmit(); f.requestSubmit() })
  await expect(sheet(page).locator('.once')).toContainText('twice: shown once')
  expect(made).toBe(1)
})

test('at night a row under the mouse can be read, and with “Always” nothing slides on the map', async ({ page }) => {
  await page.goto('/settings/integrations?theme=night')
  await sheet(page).locator('.irow').first().hover()
  await expect.poll(() => sheet(page).locator('.irow b').first().evaluate((e) => {
    const lum = (c: string) => { const [r, g, b] = c.match(/[\d.]+/g)!.map((x) => { const v = Number(x) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
    const [a, b] = [lum(getComputedStyle(e).color), lum(getComputedStyle(e.closest('.sheet')!).backgroundColor)].sort((x, y) => y - x)
    return (a + 0.05) / (b + 0.05)
  })).toBeGreaterThan(4.5)
  await row(page, 'General').click()
  await sheet(page).getByRole('group', { name: 'Reduce motion' }).getByRole('button', { name: 'Always' }).click()
  expect(await page.locator('.hero-handle').evaluate((e) => getComputedStyle(e).transitionDuration)).toMatch(/^0s(, 0s)*$/)
})

test('the command bar finds what is in Settings and opens the place, in both views', async ({ page }) => {
  for (const [view, typed, option, at, focus] of [
    ['/', 'notifications', /^Notifications/, 'notifications', 'Notifications'], ['/', 'tokens', /^API tokens/, 'security', 'API tokens'], ['/', 'updates', /^Updates/, 'general', 'Updates'],
    ['/?style=boring', 'reduce motion', /^Reduce motion/, 'general', 'Reduce motion'], ['/?style=boring', 'security', /^Security/, 'security', 'Security'],
  ] as const) {
    await page.goto(view)
    await expect(gear(page)).toBeVisible()
    await expect(async () => { await page.keyboard.press('/'); await expect(page.getByRole('combobox', { name: 'Command' })).toBeFocused({ timeout: 300 }) }).toPass() // the page may just be starting
    await page.keyboard.type(typed)
    await expect(page.getByRole('option').first()).toHaveAccessibleName(option)
    await page.keyboard.press('Enter')
    await expect(sheet(page)).toBeVisible()
    expect(await path(page)).toBe(`/settings/${at}`)
    await expect(page.locator(':focus')).toHaveText(focus)
    await page.keyboard.press('Escape')
    await expect(sheet(page)).toHaveCount(0)
  }
})

test('Esc answers an open question with no before it closes anything; the focus stays near', async ({ page }) => {
  await page.goto('/settings/security')
  await page.getByLabel('Token name').fill('mine')
  await page.keyboard.press('Enter')
  await expect(sheet(page).locator('.once')).toContainText('mine: shown once')
  await expect(row(page, 'Security')).toContainText('1 token')
  await row(page, 'General').click()
  await row(page, 'Security').click()
  await expect(sheet(page).locator('.once code')).toHaveText(/^sg_/) // it is shown only once, so looking elsewhere does not lose it
  const revoke = sheet(page).getByRole('button', { name: 'Revoke mine' })
  await revoke.press('Enter')
  await expect(sheet(page).getByRole('button', { name: 'no', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(revoke).toBeFocused()
  await revoke.press('Enter')
  await sheet(page).getByRole('button', { name: 'yes', exact: true }).press('Enter')
  await expect(revoke).toHaveCount(0)
  await expect(sheet(page).getByRole('heading', { name: 'API tokens' })).toBeFocused()
  await expect(row(page, 'Security')).toContainText('no tokens')
})

test('a question asked the moment its row appears takes the focus too', async ({ page }) => {
  await page.route('**/api/tokens', (r) => r.fulfill({ json: [{ id: 1, name: 'mine', created: 1, last_used: null }] }))
  await page.addInitScript(() => {
    const seen = new MutationObserver(() => { const b = document.querySelector<HTMLElement>('[aria-label="Revoke mine"]'); if (b) { seen.disconnect(); b.click() } }) // before the browser has drawn it
    seen.observe(document, { childList: true, subtree: true })
  })
  await page.goto('/settings/security')
  await expect(sheet(page).getByRole('button', { name: 'no', exact: true })).toBeFocused()
})

test('read-only, a generated token, signed out and offline are explained in place', async ({ page, context }) => {
  let more: object = { readOnly: true, signIn: { mode: 'password', user: 'owner', by: 'password' } }
  await page.route('**/api/settings', async (r) => { const a = await r.fetch(); return r.fulfill({ json: { ...await a.json(), ...more } }) })
  await page.goto('/settings/security')
  await expect(sheet(page)).toContainText('owner, signed in with the password')
  await expect(sheet(page)).toContainText('Read-only mode is on (SITEGARDEN_READ_ONLY), so no token can be generated or revoked from here.')
  await expect(row(page, 'Security')).toContainText('Read-only')
  await expect(sheet(page).getByRole('button', { name: 'Generate' })).toHaveCount(0)
  await row(page, 'Integrations').click()
  await expect(sheet(page).getByRole('checkbox', { name: /GitHub/ })).toBeDisabled()

  more = { readOnly: false, signIn: { mode: 'password', user: 'ci', by: 'token' } }
  await page.route(/\/api\/(tokens|audit|push)$/, (r) => r.fulfill({ status: 403, json: { error: 'no' } }))
  await page.goto('/settings/security')
  await expect(sheet(page)).toContainText('This page was opened with an API token, and only a person can manage tokens.')
  await expect(sheet(page).getByRole('button', { name: 'Generate' })).toHaveCount(0)

  await page.unroute('**/api/settings')
  await page.route(/\/api\/(settings|update|status)$/, (r) => r.fulfill({ status: 401, json: { error: 'unauthorized' } }))
  await page.goto('/settings/security')
  await expect(sheet(page)).toContainText('Sign in to manage tokens.')
  await expect(sheet(page)).toContainText('You are not signed in')
  await expect(sheet(page).getByRole('button', { name: 'Sign in' })).toBeVisible()
  await expect(row(page, 'General')).toContainText('Sign in to see this')
  await row(page, 'General').click()
  await sheet(page).getByRole('button', { name: 'Dark' }).click() // what is kept here still works
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'night')

  await page.unrouteAll()
  await page.goto('/settings/advanced')
  await expect(sheet(page)).toContainText('Backup')
  await context.setOffline(true)
  await expect(sheet(page)).toContainText('The server cannot be reached.', { timeout: 40_000 })
  await expect(sheet(page)).toContainText('Backup') // what was known stays
  await context.setOffline(false)
  await expect(sheet(page)).not.toContainText('The server cannot be reached.', { timeout: 40_000 })
})

test('a problem is said in its category; the gear has a mark only for what waits for the owner, not for an update', async ({ page }) => {
  await update(page)
  await problems(page, [{ id: 'late', text: 'The checks are late, by up to 3 min. The server has more to do than it can.' }])
  await page.goto('/')
  await expect(page.locator('.strip')).toContainText(/checked|all well/)
  await expect(gear(page).locator('.flag')).toHaveCount(0)
  await gear(page).click()
  await expect(row(page, 'Advanced')).toContainText('The checks are late, by up to 3 min')
  await page.unroute('**/api/status')
  await problems(page, [{ id: 'disk', text: 'The disk is nearly full: 120 MB free of 10.0 GB. Soon nothing can be stored.' }, { id: 'source:GitHub', text: 'GitHub: the token was refused.' }])
  await page.goto('/')
  await expect(gear(page).locator('.flag')).toBeVisible()
  await expect(gear(page)).toHaveAccessibleDescription('sitegarden itself needs a look')
  await shot(page, 'gear')
  await gear(page).click()
  await expect(row(page, 'Advanced')).toContainText('The disk is nearly full')
  await expect(row(page, 'Integrations')).toContainText('GitHub needs a look')
  await expect(sheet(page).locator('.flag.bad')).toHaveCount(2)
  await row(page, 'Integrations').click()
  await expect(sheet(page).locator('.path-note')).toHaveText('GitHub: the token was refused.')
  await shot(page, 'problems')
})

for (const phone of [true, false]) test.describe(phone ? 'the map, on a phone' : 'the map, on a desktop', () => {
  if (phone) test.use(PHONE)
  test('a map from before 1.12 can be arranged around the watchtower: it says what that means, asks, follows the drawing, and offers the way back', async ({ page }) => {
    let now: object = { around: false, undo: false, drawing: false, stopped: false, progress: null, readOnly: false, may: true }
    const asked: unknown[] = []
    await page.route('**/api/arrange', (r) => {
      if (r.request().method() === 'GET') return r.fulfill({ json: now })
      const { to } = r.request().postDataJSON() as { to: string }
      asked.push(to)
      now = to === 'tower' ? { ...now, around: true, undo: true, drawing: true, progress: { done: 12, total: 376 } } : { ...now, around: false, undo: false, drawing: false, progress: null }
      return r.fulfill({ json: { ok: true } })
    })
    await page.goto('/settings/advanced')
    const map = sheet(page).locator('.group', { has: page.getByRole('heading', { name: 'The map', exact: true }) }), start = map.getByRole('button', { name: 'Arrange the map around the watchtower' })
    await start.click()
    await expect(map).toContainText('Every estate gets a new place, and the server draws the whole map again')
    await expect(map).toContainText('some minutes')
    await expect(map.getByRole('button', { name: 'No', exact: true })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(start).toBeFocused()
    await expect(sheet(page)).toBeVisible()
    expect(asked).toEqual([])
    await start.click()
    await shot(page, `arrange-${phone ? 390 : 1280}`)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await map.getByRole('button', { name: 'Yes, go on' }).click()
    await expect(map).toContainText('12 of 376 pieces are ready')
    await expect(start).toHaveCount(0)
    await expect(map.getByRole('button', { name: 'Stop, and keep the earlier map' })).toBeVisible()
    now = { ...now, drawing: false, progress: null }
    await expect(map).toContainText('The estates stand around the watchtower')
    await map.getByRole('button', { name: 'Go back to the earlier map' }).click()
    await map.getByRole('button', { name: 'Yes, go on' }).click()
    await expect(start).toBeVisible()
    expect(asked).toEqual(['tower', 'before'])
    now = { ...now, readOnly: true }
    await page.reload()
    await expect(map).toContainText('Read-only mode is on')
    await expect(map.getByRole('button')).toHaveCount(0)
  })
})

test('going back that failed: it says which map is still shown, and can be tried again or left', async ({ page }) => {
  let now: object = { around: false, undo: false, drawing: true, back: true, stopped: true, progress: null, readOnly: false, may: true }, full = true
  const asked: string[] = []
  await page.route('**/api/arrange', (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ json: now })
    asked.push((r.request().postDataJSON() as { to: string }).to)
    if (full) return r.fulfill({ status: 409, json: { error: 'There is not enough room on the server\'s disk: drawing this map needs about 124 MB, and 60 MB are free. The present map stays.' } })
    now = asked.at(-1) === 'before' ? { ...now, stopped: false, progress: { done: 3, total: 376 } } : { ...now, around: true, undo: true, drawing: false, back: false }
    return r.fulfill({ json: { ok: true } })
  })
  await page.goto('/settings/advanced')
  const map = sheet(page).locator('.group', { has: page.getByRole('heading', { name: 'The map', exact: true }) }), again = map.getByRole('button', { name: 'Go back to the earlier map' }), yes = map.getByRole('button', { name: 'Yes, go on' })
  await expect(map).toContainText('The map around the watchtower is still shown.')
  await expect(map.getByRole('button', { name: /^Arrange the map/ })).toHaveCount(0)
  await again.click(); await yes.click()
  await expect(map.getByRole('alert')).toContainText('needs about 124 MB')
  full = false
  await again.click(); await yes.click()
  await expect(map).toContainText('The earlier map is being drawn, 3 of 376 pieces are ready')
  await expect(again).toHaveCount(0)
  await map.getByRole('button', { name: 'Stop, and keep the present map' }).click(); await yes.click()
  await expect(map).toContainText('The estates stand around the watchtower')
  expect(asked).toEqual(['before', 'before', 'tower'])
})

test('the map of a new garden is arranged already', async ({ page }) => {
  await page.goto('/settings/advanced')
  await expect(sheet(page)).toContainText('The estates stand around the watchtower')
  await expect(sheet(page).getByRole('button', { name: /^Arrange the map/ })).toHaveCount(0)
})

test('Settings opens although there is no map', async ({ page }) => {
  await page.route('**/api/release', (r) => r.fulfill({ status: 503, json: { pending: true } }))
  await page.goto('/settings/advanced')
  await expect(sheet(page)).toContainText('Renderer')
})

for (const [width, height] of [[320, 568], [390, 844], [844, 390], [568, 320], [1280, 800]]) test(`fits ${width}x${height}: nothing sticks out, everything to tap is 44 px high`, async ({ browser, baseURL }) => {
  const touch = width < 1000, page = await browser.newPage({ baseURL, viewport: { width, height }, hasTouch: touch, isMobile: touch }), night = width === 390 || width === 1280
  await update(page, { last: { state: 'rolledback', version: '99.0.0' } })
  await page.route('**/api/tokens', (r) => r.fulfill({ json: [{ id: 1, name: 'a-token-with-a-name-that-is-as-long-as-anybody-would-ever-want-it', created: 1, last_used: Date.now() }] }))
  await page.route('**/api/settings', async (r) => { const a = await r.fetch(); return r.fulfill({ json: { ...await a.json(), demo: false, offers: [{ id: 'github', offer: 'GitHub status', on: true, secrets: [{ name: 'GITHUB_DEPLOY', state: 'set' }] }], deploys: [{ node: 'fernhill-repo', workflow: 'deploy-to-production-with-a-long-name.yml', ref: 'main' }], signIn: { mode: 'tailscale', user: 'somebody.with.a.long.name@example.com', by: 'tailscale' } } }) })
  for (const c of ['', ...ALL]) {
    await page.goto(`/settings${c && `/${c.toLowerCase()}`}?theme=${night ? 'night' : 'light'}`)
    await expect(sheet(page)).toContainText(c === 'Advanced' ? 'Backup' : c === 'Security' ? 'Who did what' : c === 'Notifications' ? 'Other devices' : c === 'Integrations' ? 'essentials' : 'The update to 99.0.0 failed'.slice(0, c ? 0 : undefined))
    await shot(page, `${width}-${c || 'list'}`)
    expect(await sheet(page).evaluate((s) => {
      const out: string[] = [], inner = s.querySelector('.inner')!
      if (document.documentElement.scrollWidth > innerWidth || inner.scrollWidth > inner.clientWidth) out.push('scrolls sideways')
      for (const e of s.querySelectorAll('*')) { const b = e.getBoundingClientRect(); if (b.width && (b.right > innerWidth + 0.5 || b.left < -0.5)) out.push(`out: ${e.className} ${e.textContent!.slice(0, 30)}`) }
      for (const e of s.querySelectorAll('a, button, label, input:not([type=checkbox])')) { const b = e.getBoundingClientRect(); if ((b.height < 43.5 || b.width < 43.5) && !(innerWidth > 1000 && e.closest('p'))) out.push(`small: ${e.textContent}`) }
      return out
    }), c).toEqual([])
  }
  await page.close()
})
