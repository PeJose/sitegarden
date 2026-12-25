import { expect, test, type Page } from '@playwright/test'

// The lists of deploys and of what happened, on the server of deploy.spec.ts with its made-up GitHub; works after it and alone.
test.describe.configure({ mode: 'serial', retries: 0 })
const control = Number(process.env.E2E_PORT) + 5, app = `http://127.0.0.1:${Number(process.env.E2E_PORT) + 4}`, demo = `http://127.0.0.1:${process.env.E2E_PORT}`
const github = (change: object) => fetch(`http://127.0.0.1:${control}`, { method: 'POST', body: JSON.stringify(change) })
const post = async (path: string, body: object) => (await fetch(`${app}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json()
const get = async (path: string) => (await fetch(`${app}${path}`)).json()
const shot = async (page: Page, name: string) => { if (process.env.SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) } }
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }
const list = (page: Page, name: string) => page.getByRole('region', { name, exact: true })
const widest = (page: Page) => page.evaluate(() => Math.max(...[...document.querySelectorAll('.sheet, .sheet *')].filter((e) => !e.closest('select')).map((e) => e.getBoundingClientRect().right)) - document.querySelector('.sheet')!.getBoundingClientRect().right)
const small = (page: Page) => page.locator('.sheet').evaluate((s) => [...s.querySelectorAll('button, a, select, input')].map((e) => [e.textContent!.slice(0, 40), e.getBoundingClientRect()] as const).filter(([, b]) => b.height < 43.5 || b.width < 43.5).map(([t]) => t))

test.beforeAll(async () => {
  await github({ write: 'works' })
  await post('/api/actions/deploy-options', { node: 'fernhill-repo' })
  if (!(await get('/api/deploys')).watched) await post('/api/actions/deploy-setup', { node: 'fernhill-repo', choice: 'deploy.yml' })
  await expect.poll(async () => (await get('/api/deploys')).rows.length, { timeout: 30_000 }).toBeGreaterThan(1)
})

test('with no deploy workflow the list says how to start, in the demo that nothing is real; never an empty table', async ({ page }) => {
  let checks = ['deploy']
  await page.route(`${app}/api/deploys`, (r) => r.fulfill({ json: { checks, watched: 0, quiet: [], rows: [] } }))
  await page.goto('/?panel=deploys')
  await expect(list(page, 'Deploys')).toContainText('No deploys are followed yet. Open a repo on the map and choose its deploy workflow there.')
  await expect(list(page, 'Deploys').getByRole('listitem')).toHaveCount(0)
  await shot(page, 'deploys-none')
  checks = []
  await page.reload()
  await expect(list(page, 'Deploys')).toContainText('Turn on the GitHub plugin in Settings')
  await page.goto(`${demo}/?panel=deploys`)
  await expect(list(page, 'Deploys')).toContainText('This map is a demo')
})

test('deploys on a desktop: repo and site, who and how it went, filter, a row flies to the node, and a link goes to the run', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('navigation', { name: 'Estates' }).getByRole('button', { name: 'Deploys →' }).click()
  const s = list(page, 'Deploys'), failed = s.getByRole('listitem').filter({ hasText: 'Add photos of the new greenhouse' })
  await expect(failed).toContainText('acme/fernhill → fernhill.example · main')
  await expect(failed).toContainText('Failed in 3 min 24 s · wren')
  await expect(failed.locator('time')).toHaveAttribute('datetime', /^\d{4}-/)
  await expect(failed.getByRole('link')).toHaveAttribute('href', 'https://github.com/acme/fernhill/actions/runs/50')
  await expect(s).toContainText('<b>wren</b>') // text, whatever it looks like
  expect(await page.evaluate(() => (window as { __hacked?: number }).__hacked)).toBeUndefined()
  await shot(page, 'deploys-1440')
  await s.getByRole('searchbox').fill('PHOTOS fernhill')
  await expect(s.getByRole('listitem')).toHaveCount(1)
  await s.getByRole('searchbox').fill('nothing like it')
  await expect(s).toContainText('Nothing fits the filter.')
  await s.getByRole('searchbox').fill('photos')
  await failed.getByRole('button').click()
  await expect(s).toHaveCount(0)
  await expect(page.getByRole('complementary', { name: 'acme/fernhill details' })).toBeVisible()
})

test('a deploy that starts while the lists are open waits behind a button, then goes on in its row', async ({ page }) => {
  test.setTimeout(120_000)
  await page.goto('/?panel=deploys')
  const s = list(page, 'Deploys'), rows = s.getByRole('listitem')
  await expect(rows.first()).toBeVisible()
  const before = await rows.count(), top = await rows.first().textContent()
  const second = await page.context().newPage()
  await second.goto(`${app}/?panel=activity`)
  const a = list(second, 'Activity')
  await expect(a.getByRole('listitem').first()).toBeVisible()
  await expect.poll(async () => (await post('/api/actions/deploy', { node: 'fernhill-repo', expect: { repo: 'acme/fernhill', workflow: 'deploy.yml', ref: 'main' } })).say, { timeout: 75_000, intervals: [3000] }).toMatch(/^Deploy started/)
  await expect(s.getByRole('button', { name: /^Show \d new$/ })).toBeVisible()
  expect([await rows.count(), (await rows.first().textContent())!.slice(0, 20)]).toEqual([before, top!.slice(0, 20)])
  await s.getByRole('button', { name: /^Show \d new$/ }).click()
  await expect(rows.first()).toContainText(/Waiting|Deploying/)
  await expect(rows.first()).toContainText('started here by anyone (auth off)')
  await expect(a.getByRole('button', { name: /^Show \d+ new$/ })).toBeVisible()
  await a.getByRole('button', { name: /^Show \d+ new$/ }).click()
  await expect(a.getByRole('listitem').filter({ hasText: 'Deploy started: acme/fernhill → fernhill.example' }).first()).toBeVisible()
  await expect(a.getByRole('listitem').filter({ hasText: 'Deploy: acme/fernhill deploy.yml on main' }).first()).toContainText('anyone (auth off)')
  await expect(rows.first()).toContainText('Deploy to the server', { timeout: 45_000 }) // GitHub shows it: the same row
  await expect(s.getByRole('button', { name: /^Show/ })).toHaveCount(0)
  const id = Math.max(...(await get('/api/details/deploy?node=fernhill-repo')).runs.map((r: { id: number }) => r.id))
  await github({ run: { id, status: 'completed', conclusion: 'success', updated_at: new Date().toISOString() } })
  await expect(rows.first()).toContainText(/Deployed in/, { timeout: 45_000 })
})

test.describe('on a phone', () => {
  test.use(PHONE)
  for (const [width, height, theme] of [[390, 844, 'light'], [320, 568, 'night'], [844, 390, 'light']] as const) test(`both lists fit ${width}x${height}, with room for a thumb`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    for (const [name, tab] of [['Deploys', 'deploys'], ['Activity', 'activity']]) {
      await page.goto(`/?panel=${tab}&theme=${theme}`)
      await expect(list(page, name).getByRole('listitem').first()).toBeVisible()
      await shot(page, `${tab}-${width}-${theme}`)
      expect(await widest(page)).toBeLessThanOrEqual(0)
      expect(await page.locator('.sheet').evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0)
      expect((await small(page)).filter((t) => t !== '×')).toEqual([])
    }
  })

  test('activity: what, where and words narrow it; a row opens the node', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: 'Show the menu' }).tap()
    await page.getByRole('navigation', { name: 'Estates' }).getByRole('button', { name: 'Activity →' }).tap()
    const s = list(page, 'Activity')
    await expect(s.getByRole('listitem').first()).toBeVisible()
    await s.getByLabel('What').selectOption('Config and updates')
    await expect(s.getByRole('listitem').first()).toContainText('Config revision')
    await s.getByLabel('What').selectOption('Who did what')
    await expect(s.getByRole('listitem').first()).toContainText('anyone (auth off)')
    await s.getByLabel('What').selectOption('Deploys')
    await s.getByLabel('Where').selectOption('fernhill.example')
    await expect(s.getByRole('listitem').first()).toContainText('fernhill.example')
    await s.getByRole('searchbox').fill('zzz')
    await expect(s).toContainText('Nothing fits the filter.')
    await s.getByRole('searchbox').fill('fernhill')
    await s.getByRole('listitem').first().getByRole('button').tap()
    await expect(page.getByRole('complementary', { name: 'acme/fernhill details' })).toBeVisible()
  })
})

const STATUS = (at: number, node: string, status: string, from: string, id: number) => ({ key: `e${id}`, at, kind: 'status', node, status, from })
test('a node that goes up and down is one line that opens, and older pages follow on request without a gap', async ({ page }) => {
  const now = Date.now(), all = Array.from({ length: 260 }, (_, i) => i < 9 ? STATUS(now - i * 300_000, 'fernhill-site', i % 2 ? 'down' : 'ok', i % 2 ? 'ok' : 'down', 1000 - i) : { key: `e${1000 - i}`, at: now - i * 7_200_000, kind: 'config', rev: 1000 - i, source: 'gui' })
  let asked = 0
  await page.route('**/api/activity*', (r) => {
    asked++
    const from = Number(new URL(r.request().url()).searchParams.get('before') ?? 0), entries = all.slice(from, from + 100)
    return r.fulfill({ json: { entries, next: from + 100 < all.length ? String(from + 100) : null, people: false, readOnly: false } })
  })
  await page.goto('/?panel=activity')
  const s = list(page, 'Activity'), flap = s.getByRole('listitem').first()
  await expect(flap).toContainText('fernhill.example went down 4 times')
  await expect(flap).toContainText('now it is back up')
  await flap.getByRole('button', { name: 'Show all 9' }).click()
  await expect(flap.getByRole('listitem')).toHaveCount(9)
  await shot(page, 'flapping-1440')
  await expect(s.getByLabel('What').locator('option', { hasText: 'Who did what' })).toHaveCount(0) // not for somebody who may not read it
  for (const n of [191, 251]) { await s.getByRole('button', { name: 'Show older' }).click(); await expect(s.locator('.lines > li')).toHaveCount(n + 1) }
  await expect(s.getByRole('button', { name: 'Show older' })).toHaveCount(0)
  expect(asked).toBe(3)
  await page.waitForTimeout(3000)
  expect(asked).toBe(3) // nothing is asked for on a timer
})

const ROW = (id: string, at: number, o = {}) => ({ id, node: 'fernhill-repo', title: `Title ${id}`, name: 'Deploy', branch: 'main', who: 'wren', state: 'passed', live: false, at, ms: 60_000, url: '', ...o })
// Something the page hears of on the stream: a new config revision.
const news = async () => { const { rev, yaml } = await get('/api/state'), next = `${yaml}\n# ${Date.now()}`, { planId } = await post('/api/plan', { yaml: next, baseRev: rev }); await post('/api/apply', { yaml: next, baseRev: rev, planId, render: 'server' }) }
for (const [width, height, style] of [[1280, 720, 'fun'], [390, 844, 'fun'], [320, 568, 'fun'], [844, 390, 'fun'], [320, 568, 'boring']] as const) test(`what is new moves no row and lies over none, ${width}x${height} ${style}`, async ({ page }) => {
  await page.setViewportSize({ width, height })
  const now = Date.now()
  let rows = Array.from({ length: 30 }, (_, i) => ROW(`x${30 - i}`, now - i * 3_600_000)), entries = Array.from({ length: 30 }, (_, i) => ({ key: `e${100 - i}`, at: now - i * 7_200_000, kind: 'config', rev: 100 - i, source: 'gui' }))
  await page.route('**/api/deploys', (r) => r.fulfill({ json: { checks: ['deploy'], watched: 1, quiet: [], rows } }))
  await page.route('**/api/activity*', (r) => r.fulfill({ json: { entries, next: null, people: false, readOnly: false } }))
  for (const [name, tab, line] of [['Deploys', 'deploys', 'Title x30'], ['Activity', 'activity', 'Config revision 100']]) {
    await page.goto(`/?panel=${tab}&style=${style}`)
    const s = list(page, name), first = s.locator('.lines > li').first(), button = s.getByRole('button', { name: 'Show 1 new' })
    await expect(first).toContainText(line)
    await page.evaluate(() => document.fonts.ready.then(() => undefined))
    const tops = () => s.locator('.lines > li').evaluateAll((l) => l.map((e) => e.getBoundingClientRect().top)), before = await tops()
    if (tab === 'deploys') rows = [ROW('y', Date.now()), ...rows]; else entries = [{ ...entries[0], key: `e${tab}`, at: Date.now(), rev: 200 }, ...entries]
    await news()
    await expect(button).toBeVisible()
    expect(await tops()).toEqual(before)
    const b = (await button.boundingBox())!
    expect(b.height).toBeGreaterThanOrEqual(44)
    for (const other of [first, s.locator('h2 >> text=/./'), s.getByRole('searchbox'), s.locator('.x')]) { // its words, not the empty rest of its line
      const o = await other.evaluate((e) => { const r = document.createRange(); r.selectNodeContents(e); const a = e.matches('h2') ? r.getBoundingClientRect() : e.getBoundingClientRect(); return { x: a.x, y: a.y, r: a.right, b: a.bottom } })
      expect(b.x >= o.r || b.x + b.width <= o.x || b.y >= o.b || b.y + b.height <= o.y, `${name}: over ${await other.evaluate((e) => e.className || e.tagName)}`).toBe(true)
    }
    await shot(page, `new-${tab}-${width}-${style}`)
    await s.evaluate((e) => e.scrollTo(0, 400))
    await expect(button).toBeInViewport({ ratio: 1 })
    await shot(page, `new-${tab}-${width}-${style}-scrolled`)
    await button.click()
    await expect(s.locator('.lines > li').first()).toContainText(tab === 'deploys' ? 'Title y' : 'Config revision 200')
    expect(await s.evaluate((e) => e.scrollTop)).toBe(0)
    await expect(s).toBeFocused()
  }
})

test('a deploy just started keeps its row when GitHub gives it an id', async ({ page }) => {
  const now = Date.now(), old = ROW('r 1', now - 9e6)
  let rows = [ROW('r asked 5', now, { live: true, state: 'waiting', title: 'Just started' }), old]
  await page.route('**/api/deploys', (r) => r.fulfill({ json: { checks: ['deploy'], watched: 1, quiet: [], rows } }))
  await page.goto('/?panel=deploys')
  const s = list(page, 'Deploys'), li = s.getByRole('listitem')
  await expect(li.first()).toContainText('Just started')
  rows = [ROW('r 1000', now, { live: true, state: 'running', title: 'The real title', was: 'r asked 5' } as object), old]
  await news()
  await expect(li.first()).toContainText('The real title')
  await expect(li).toHaveCount(2)
  await expect(s.getByRole('button', { name: /^Show/ })).toHaveCount(0)
  rows = [ROW('r 1000', now, { title: 'The real title' }), old] // the word about its old id may be gone later
  await news()
  await expect(li.first()).toContainText('Deployed in')
})

test('asking for what is new fails: the older ones can still be read, and Try again asks for the same', async ({ page }) => {
  const now = Date.now(), all = Array.from({ length: 150 }, (_, i) => ({ key: `e${1000 - i}`, at: now - i * 7_200_000, kind: 'config', rev: 1000 - i, source: 'gui' })), asked: string[] = []
  let down = false
  await page.route('**/api/activity*', (r) => {
    const before = new URL(r.request().url()).searchParams.get('before'), from = Number(before ?? 0)
    asked.push(before ?? 'top')
    return down ? r.fulfill({ status: 500, body: 'x' }) : r.fulfill({ json: { entries: all.slice(from, from + 100), next: from + 100 < 150 ? String(from + 100) : null, people: false, readOnly: false } })
  })
  await page.goto('/?panel=activity')
  const s = list(page, 'Activity'), again = s.getByRole('button', { name: 'Try again' }), older = s.getByRole('button', { name: 'Show older' })
  await expect(older).toBeVisible()
  down = true
  await news()
  await expect(s).toContainText('Could not load what is new.')
  await expect(older).toBeVisible()
  down = false; asked.length = 0
  await again.click()
  await expect(again).toHaveCount(0)
  expect(asked).toEqual(['top'])
  await older.click()
  await expect(s.locator('.lines > li')).toHaveCount(150)
})

test('Esc and the × give the focus back to what opened the list, in both views', async ({ page }) => {
  for (const style of ['fun', 'boring']) {
    await page.goto(`/?style=${style}`)
    const button = page.getByRole('button', { name: style === 'fun' ? 'Activity →' : 'Activity', exact: true }), s = list(page, 'Activity')
    for (const close of ['Escape', 'in the filter', '×']) {
      await button.focus()
      await page.keyboard.press('Enter')
      await expect(s).toBeVisible()
      if (close === 'in the filter') await s.getByRole('searchbox').fill('abc')
      if (close === '×') { await s.locator('.x').focus(); await page.keyboard.press('Enter') } else await page.keyboard.press('Escape')
      await expect(s).toHaveCount(0)
      await expect(button).toBeFocused()
    }
    await page.evaluate(() => (document.activeElement as HTMLElement).blur())
    await page.keyboard.press('/')
    await page.keyboard.type('activity')
    await page.keyboard.press('Enter')
    await expect(s).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(button).toBeFocused() // opened from nowhere: the button that would have
  }
})

test('from the command bar, in the plain view too, where a row chooses the node; Settings leads to who did what', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await page.keyboard.press('/')
  await page.keyboard.type('activity')
  await page.keyboard.press('Enter')
  await expect(list(page, 'Activity')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(list(page, 'Activity')).toHaveCount(0)
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('link', { name: /^Security/ }).click()
  await page.getByRole('button', { name: 'All of it is in Activity →' }).click()
  await expect(page).not.toHaveURL(/settings/)
  await expect(list(page, 'Activity').getByLabel('What')).toHaveValue('people')
  await page.goto('/?style=boring')
  await page.getByRole('navigation', { name: 'Lists' }).getByRole('button', { name: 'Deploys' }).click()
  await expect(list(page, 'Deploys').getByRole('listitem').first()).toBeVisible()
  await shot(page, 'plain-deploys')
  await list(page, 'Deploys').getByRole('listitem').first().getByRole('button').click()
  await expect(list(page, 'Deploys')).toHaveCount(0)
  await expect(page.locator('.b-side')).toContainText('acme/fernhill')
})

test('the watchtower has a sign only when sitegarden itself needs a look, and its card says why', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Watchtower: sitegarden itself', exact: true })).toBeAttached()
  await expect(page.locator('.tower .alarm')).toHaveCount(0)
  await expect(page.locator('.tower .pennant')).toHaveCount(1) // its state is a shape, not only a colour
  const headline = await page.getByRole('heading', { level: 1 }).textContent()
  const problems = [{ id: 'disk', text: 'The disk is nearly full: 120 MB free of 10.0 GB. Soon nothing can be stored.', since: Date.now() }]
  await page.route('**/api/status', async (r) => { const a = await r.fetch(), j = await a.json(); return r.fulfill({ json: { ...j, server: { ...j.server, problems } } }) })
  await page.goto('/?select=sitegarden:watchtower')
  const tower = page.getByRole('button', { name: 'Watchtower: sitegarden itself, needs a look' })
  await expect(tower.locator('.alarm')).toBeVisible()
  await expect(tower.locator('.pennant')).toHaveCount(0)
  await shot(page, 'tower-sign')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(headline!)
  await tower.focus()
  await page.keyboard.press('Enter')
  const card = page.getByRole('complementary', { name: 'Watchtower details' })
  await expect(card).toContainText('The disk is nearly full: 120 MB free of 10.0 GB')
  await expect(card).toContainText(/Checks\d+, on time/)
  await expect(card).toContainText(/Stored[\d.]+ MB database/)
  await expect(card).toContainText('none by the updater')
  expect(await card.evaluate((e) => e.getBoundingClientRect().top)).toBeGreaterThanOrEqual(0) // a small window: the card scrolls instead of leaving it
  await shot(page, 'tower-1440')
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByRole('complementary', { name: 'Watchtower details' })).toBeVisible()
  await shot(page, 'tower-390')
  await page.goto('/?style=boring')
  await expect(page.getByText('sitegarden itself needs a look')).toBeVisible()
})
