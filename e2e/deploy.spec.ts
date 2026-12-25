import { expect, test, type Page } from '@playwright/test'
import { DEPLOY_TOKEN, TOKEN } from '../plugins/github/fake'

// The tests build on each other: the first one chooses the workflow, the next ones start, cancel and repeat deploys of a made-up GitHub.
test.describe.configure({ mode: 'serial', retries: 0 })
const control = Number(process.env.E2E_PORT) + 5
type Asked = { path: string; auth: boolean; deploy: boolean; status: number; method?: string; body?: string }
const github = async (change?: object) => (await fetch(`http://127.0.0.1:${control}`, { method: 'POST', body: change ? JSON.stringify(change) : '' })).json() as Promise<Asked[]>
const writes = async () => (await github()).filter((l) => l.method)
const REPO = 'acme/fernhill', SITE = 'fernhill.example'
const show = async (page: Page, name: string, more = '') => {
  await page.goto(`/?select=${name === REPO ? 'fernhill-repo' : 'fernhill-site'}${more}`)
  const c = page.getByRole('complementary', { name: `${name} details` })
  await expect(c).toBeVisible()
  await page.waitForTimeout(350) // a sheet that has just opened takes no taps yet (NodeSheet.tsx)
  return { card: c, deploy: c.getByRole('region', { name: 'Deploy' }) }
}
const shot = async (page: Page, name: string) => { if (process.env.SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) } }
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

test('nothing can be started until a workflow is chosen, and that takes a few taps', async ({ page }) => {
  const { deploy } = await show(page, REPO)
  await expect(deploy).toContainText('No workflow is chosen for this repo')
  await expect(deploy.getByRole('button', { name: /^Deploy/ })).toHaveCount(0)
  await deploy.getByRole('button', { name: 'Choose a workflow…' }).tap()
  await expect(deploy).toContainText('It will be started on branch main')
  await expect(deploy).toContainText('tests.yml cannot be started by hand')
  await expect(deploy.getByRole('radio')).toHaveCount(1)
  await deploy.getByText('Deploy to the server').tap()
  await shot(page, 'choose-390')
  await deploy.getByRole('button', { name: 'Use this one' }).tap()
  await expect(deploy.getByRole('button', { name: 'Deploy…' })).toBeVisible()
  await expect(deploy).toContainText('Deploy failed: Add photos of the new greenhouse')
  await expect(page.getByText('Deploy failed', { exact: true }).first()).toBeVisible() // the status, once: not "CI failing" as well
  expect(await writes()).toEqual([])
})

test('a deploy by thumb: asks first, a double tap starts nothing, then it runs, on the site too, and ends', async ({ page }) => {
  const { deploy } = await show(page, SITE)
  await deploy.getByRole('button', { name: 'Deploy…' }).tap()
  const ask = deploy.getByRole('alertdialog')
  await expect(ask).toContainText('Start workflow deploy.yml on branch main of acme/fernhill?')
  await shot(page, 'confirm-390')
  await ask.getByRole('button', { name: 'Not now' }).tap()
  await expect(ask).toHaveCount(0)
  await deploy.getByRole('button', { name: 'Deploy…' }).tap()
  await ask.getByRole('button', { name: 'Start the deploy' }).tap({ noWaitAfter: true }) // the second tap of a double tap
  expect(await writes()).toEqual([])
  await page.waitForTimeout(600)
  await ask.getByRole('button', { name: 'Start the deploy' }).tap()
  await expect(deploy).toContainText('started here by anyone (auth off)', { timeout: 30_000 })
  await expect(page.getByText('Deploying', { exact: true }).first()).toBeVisible()
  const w = await writes()
  expect(w.map((x) => [x.path, x.body, x.deploy])).toEqual([['/repos/acme/fernhill/actions/workflows/deploy.yml/dispatches', '{"ref":"main","return_run_details":true}', true]])
  expect((await github()).filter((l) => !l.method).every((l) => l.auth)).toBe(true)
  expect(await deploy.locator('a').evaluateAll((l) => l.map((a) => (a as HTMLAnchorElement).href))).toContain('https://github.com/acme/fernhill/actions/runs/1000')
  await shot(page, 'running-390')
  await github({ run: { id: 1000, status: 'completed', conclusion: 'success', updated_at: new Date().toISOString() } })
  await expect(deploy.getByText(/^Deployed/).first()).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('Deploying', { exact: true })).toHaveCount(0)
})

test.describe('on a desktop, by keyboard', () => {
  test.use({ viewport: { width: 1280, height: 900 }, hasTouch: false, isMobile: false })
  test('start and cancel; Esc closes the question and not the card; the page is loaded again in between', async ({ page }) => {
    test.setTimeout(180_000)
    await page.waitForTimeout(30_000) // a minute between two starts
    const { card, deploy } = await show(page, REPO)
    const go = deploy.getByRole('button', { name: 'Deploy…' }), ask = deploy.getByRole('alertdialog')
    await go.focus()
    await page.keyboard.press('Enter')
    await expect(ask).toBeFocused()
    await shot(page, 'confirm-desktop')
    await page.keyboard.press('Escape')
    await expect(ask).toHaveCount(0)
    await expect(card).toBeVisible()
    await expect(go).toBeFocused()
    await page.waitForTimeout(20_000)
    await page.keyboard.press('Enter')
    await page.waitForTimeout(600)
    await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    await expect(deploy).toContainText('started here by', { timeout: 30_000 })
    const again = await show(page, REPO)
    await again.deploy.getByRole('button', { name: 'Cancel the deploy…' }).click()
    await expect(ask).toContainText('Cancel deploy 1001')
    await page.waitForTimeout(600)
    await ask.getByRole('button', { name: 'Cancel the deploy' }).click()
    await expect(again.deploy).toContainText('Cancelled', { timeout: 30_000 })
    expect((await writes()).map((w) => w.path.replace(/.*actions/, ''))).toEqual(['/workflows/deploy.yml/dispatches', '/workflows/deploy.yml/dispatches', '/runs/1001/cancel'])
  })
})

test('the workflow is changed while the question is open: it keeps its words, nothing is started, and the new target is shown', async ({ page }) => {
  const apply = async (change: (yaml: string) => string) => {
    const { rev, yaml } = await (await page.request.get('/api/state')).json(), next = change(yaml), { planId } = await (await page.request.post('/api/plan', { data: { yaml: next, baseRev: rev } })).json()
    expect((await page.request.post('/api/apply', { data: { yaml: next, baseRev: rev, planId, render: 'server' } })).status()).toBe(200)
  }
  const { deploy } = await show(page, REPO), ask = deploy.getByRole('alertdialog'), before = (await writes()).length
  await deploy.getByRole('button', { name: 'Deploy…' }).tap()
  await expect(ask).toContainText('on branch main of acme/fernhill?')
  await apply((y) => y.replace('ref: main', 'ref: experimental'))
  await page.waitForTimeout(5000)
  await expect(ask).toContainText('on branch main of acme/fernhill?')
  await ask.getByRole('button', { name: 'Start the deploy' }).tap()
  await expect(deploy.getByRole('alert')).toContainText('The workflow was changed, look again: it is now deploy.yml on experimental of acme/fernhill.')
  await shot(page, 'changed-390')
  await expect(ask).toHaveCount(0)
  await expect(deploy).toContainText('deploy.yml on experimental')
  await deploy.getByRole('button', { name: 'Deploy…' }).tap()
  await expect(ask).toContainText('on branch experimental of acme/fernhill?')
  expect((await writes()).length).toBe(before)
  await apply((y) => y.replace('ref: experimental', 'ref: main'))
})

test('a failed deploy is shown plainly and its failed jobs run again; an answer that got lost is said so and not sent again', async ({ page }) => {
  test.setTimeout(180_000)
  await github({ run: { id: 1001, status: 'completed', conclusion: 'failure', updated_at: new Date().toISOString() }, write: 'lost' })
  await page.waitForTimeout(16_000)
  await page.request.post('/api/refresh', { data: { node: 'fernhill-repo' } })
  const { deploy } = await show(page, REPO)
  await expect(deploy).toContainText('Deploy failed')
  await expect(page.locator('.path-note')).toContainText('The last deploy to fernhill.example failed')
  await expect(page.locator('.broken[data-edge="fernhill-repo>fernhill-site"]')).toHaveCount(1) // the server knows it, not the page: this one was just opened
  await shot(page, 'failed-390')
  await page.waitForTimeout(25_000)
  await deploy.getByRole('button', { name: 'Run failed jobs again…' }).tap()
  await page.waitForTimeout(600)
  await deploy.getByRole('button', { name: 'Run them again' }).tap()
  await expect(deploy).toContainText('GitHub did not answer', { timeout: 30_000 })
  await shot(page, 'lost-390')
  await expect(deploy).toContainText('most likely the one you started', { timeout: 40_000 })
  expect((await writes()).filter((w) => w.path.endsWith('/rerun-failed-jobs'))).toHaveLength(1)
})

test('Settings shows the last of who did what and leads to the rest, and neither token is in any answer', async ({ page }) => {
  const bodies: Promise<string>[] = []
  page.on('response', (r) => { if (r.url().includes('/api/') && !r.url().includes('/api/events')) bodies.push(r.text().catch(() => '')) })
  await expect((await show(page, REPO)).deploy).toContainText('deploy.yml')
  await page.goto('/settings/integrations')
  await expect(page.getByText('GITHUB_DEPLOY is set')).toBeVisible()
  const deploys = page.locator('.settings .irow', { hasText: 'acme/fernhill' })
  await expect(deploys).toContainText('deploy.yml on main')
  await shot(page, 'integrations-390')
  await deploys.tap()
  await expect(page.locator('.settings')).toHaveCount(0)
  await expect(page.getByRole('complementary', { name: 'acme/fernhill details' })).toBeVisible()
  await page.goto('/settings/security')
  const log = page.locator('.log')
  await expect(log.locator('.irow').first()).toContainText('Run failed jobs again: acme/fernhill deploy.yml on main, run 1001')
  await expect(log.locator('.irow').first()).toContainText('result not known')
  await expect(log.locator('.irow')).toHaveCount(3)
  await log.scrollIntoViewIfNeeded()
  await shot(page, 'log-390')
  await log.getByRole('button', { name: 'All of it is in Activity →' }).tap()
  await expect(page.getByRole('region', { name: 'Activity' })).toContainText('Choose the deploy workflow: acme/fernhill deploy.yml on main')
  await page.goto('/?panel=deploys')
  await expect(page.getByRole('region', { name: 'Deploys' }).getByRole('listitem').first()).toBeVisible()
  const seen = (await Promise.all(bodies)).join()
  expect(seen).toContain('GITHUB_DEPLOY')
  expect(seen).toMatch(/"id":1001,/)
  expect(seen).not.toContain(TOKEN)
  expect(seen).not.toContain(DEPLOY_TOKEN)
})

for (const [width, height, night] of [[320, 568, false], [390, 844, true], [844, 390, false]] as const) test.describe(`${width}x${height}`, () => {
  test.use({ viewport: { width, height } })
  test('fits: question, choice and log stick out nowhere, everything to tap is 44 px high', async ({ page }) => {
    await github({ run: { id: 1001, status: 'completed', conclusion: 'success', updated_at: new Date().toISOString() }, write: 'works' })
    const { card, deploy } = await show(page, REPO, night ? '&theme=night' : '')
    const fits = async (what: string) => expect(await card.evaluate((el) => {
      const box = el.getBoundingClientRect(), out: string[] = []
      if (document.documentElement.scrollWidth > innerWidth) out.push('page')
      for (const x of el.querySelectorAll('.feed, .feed *')) { const b = x.getBoundingClientRect(); if (b.width && (b.left < box.left - 0.5 || b.right > box.right + 0.5)) out.push(x.className || x.tagName) }
      for (const x of el.querySelectorAll('.feed a, .feed button, .feed label')) if (x.getBoundingClientRect().height < 43.5) out.push(`low ${x.textContent}`)
      return out
    }), what).toEqual([])
    const go = deploy.getByRole('button', { name: 'Deploy…' })
    await expect(go).toBeEnabled({ timeout: 40_000 })
    await go.tap()
    const yes = deploy.getByRole('button', { name: 'Start the deploy' })
    await yes.scrollIntoViewIfNeeded()
    await expect(yes).toBeInViewport({ ratio: 1 })
    await fits('question')
    await shot(page, `confirm-${width}${night ? '-night' : ''}`)
    await deploy.getByRole('button', { name: 'Not now' }).tap()
    await deploy.getByRole('button', { name: 'Change' }).tap()
    await expect(deploy.getByRole('radio')).toBeChecked()
    await fits('choice')
    await shot(page, `choose-${width}${night ? '-night' : ''}`)
    await page.goto(night ? '/settings/security?theme=night' : '/settings/security')
    const log = page.locator('.log')
    await expect(log.locator('.irow').first()).toBeVisible()
    expect(await log.evaluate((el) => [...el.querySelectorAll('*')].filter((x) => { const b = x.getBoundingClientRect(); return b.right > innerWidth || b.left < 0 }).length)).toBe(0)
    await log.scrollIntoViewIfNeeded()
    if (night) await shot(page, 'log-night')
  })
})

test('Deploy… in the command bar opens the question in the details and starts nothing', async ({ page }) => {
  const before = (await writes()).length, input = page.getByRole('combobox', { name: 'Command' }), ask = page.getByRole('alertdialog')
  for (const plain of [false, true]) {
    await page.goto(plain ? '/?style=boring' : '/')
    if (!plain) await page.getByRole('button', { name: 'Show the menu' }).tap()
    await input.fill('deploy fern')
    const option = page.getByRole('option', { name: /^Deploy acme\/fernhill/ })
    await expect(page.getByRole('option', { name: /^Deploy / })).toHaveCount(1) // only what the plugin can deploy
    await page.waitForTimeout(400)
    await option.tap()
    await expect(ask).toContainText('Start workflow deploy.yml')
    await page.waitForTimeout(350) // see `show`
    await page.getByRole('button', { name: 'Not now' }).tap()
    await expect(ask).toHaveCount(0)
  }
  expect((await writes()).length).toBe(before)
})

test('read-only mode says so instead of offering anything; the plain view has the section too', async ({ page }) => {
  await page.route('**/api/status', async (r) => { const res = await r.fetch(); await r.fulfill({ json: { ...await res.json(), readOnly: true } }) })
  const { deploy } = await show(page, REPO)
  await expect(deploy).toContainText('read-only mode')
  await expect(deploy.getByRole('button')).toHaveCount(0)
  await page.unroute('**/api/status')
  await page.goto('/?select=fernhill-repo&style=boring')
  const plain = page.getByRole('region', { name: 'Deploy' })
  await plain.getByRole('button', { name: 'Deploy…' }).tap()
  await expect(plain.getByRole('alertdialog')).toBeVisible()
  await plain.scrollIntoViewIfNeeded()
  await shot(page, 'plain-390')
})

test('no workflow again: the repo offers to choose one, and the site has no section', async ({ page }) => {
  const { deploy } = await show(page, REPO)
  await deploy.getByRole('button', { name: 'Change' }).tap()
  await deploy.getByRole('button', { name: 'No deploys from here' }).tap()
  await expect(deploy.getByRole('button', { name: 'Choose a workflow…' })).toBeVisible()
  await expect((await show(page, SITE)).deploy).toHaveCount(0)
  expect((await page.request.post('/api/actions/deploy', { data: { node: 'fernhill-repo' } })).status()).toBe(422)
})
