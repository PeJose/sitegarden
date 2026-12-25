import assert from 'node:assert/strict'
import { test } from 'node:test'

// A browser's history: going back takes a moment, and is counted from where it is by then.
const page = Object.assign(new EventTarget(), { left: 0 }), entries: { state: unknown; url: string }[] = []
let i = 0
const place = (url: string) => { const u = new URL(url, 'http://x'); Object.assign(location, { pathname: u.pathname, search: u.search }) }
const location = { pathname: '/', search: '' }
const history = {
  get state() { return entries[i].state },
  pushState(state: unknown, _: string, url: string) { entries.splice(++i, Infinity, { state, url }); place(url) },
  replaceState(state: unknown, _: string, url: string) { entries[i] = { state, url }; place(url) },
  go(n: number) { setTimeout(() => { if (i + n < 0) { page.left++; return } i += n; place(entries[i].url); page.dispatchEvent(new Event('popstate')) }, 5) },
}
Object.assign(globalThis, { history, location, addEventListener: page.addEventListener.bind(page) })
const urls = () => entries.map((e) => e.url), wait = () => new Promise((r) => setTimeout(r, 40))
async function open(url: string, n: number) {
  entries.splice(0, Infinity, { state: null, url }); i = 0; page.left = 0
  place(url)
  return import(`./route?${n}`) as Promise<typeof import('./route')>
}

test('addresses', async () => {
  const { routeOf, pathOf, pagesTo, CATEGORIES } = await open('/', 1)
  for (const c of CATEGORIES) assert.equal(routeOf(pathOf(c)), c)
  assert.deepEqual(['/', '/settings', '/settings/', '/settings/nothing', '/settings/security/', '/settingsx', '/a/settings'].map(routeOf), [null, 'list', 'list', 'list', 'security', null, null])
  assert.deepEqual([pagesTo('security', true), pagesTo('security', false), pagesTo('list', true)], [[null, 'list', 'security'], [null, 'security'], [null, 'list']])
})

test('one entry for each level; back, the button and Esc lead the same way, and a fast second press does not leave the app', async () => {
  const r = await open('/?theme=night', 2)
  r.openRoute('list', true); r.openRoute('security', true)
  assert.deepEqual([urls(), r.settingsRoute(), r.isCold()], [['/?theme=night', '/settings', '/settings/security'], 'security', false])
  history.go(-1); await wait()
  assert.equal(r.settingsRoute(), 'list')
  r.openRoute('general', true)
  r.up(true); r.up(true); r.up(true)
  assert.equal(r.settingsRoute(), null)
  await wait()
  assert.deepEqual([i, page.left, r.settingsRoute(), location.pathname], [0, 0, null, '/'])
  r.openRoute('security', true); r.closeSettings(); r.openRoute('advanced', true, 'server') // asked for while it still goes back
  await wait()
  assert.deepEqual([urls().slice(0, i + 1), r.settingsRoute(), r.takeSpot(), r.takeSpot()], [['/?theme=night', '/settings', '/settings/advanced'], 'advanced', 'server', null])
})

test('opened with an address: the pages above it are put into the history, once, and keep the query', async () => {
  const r = await open('/settings/security?theme=night', 3)
  assert.equal(r.isCold(), true)
  r.settle(true); r.settle(true)
  assert.deepEqual([urls(), i], [['/?theme=night', '/settings?theme=night', '/settings/security?theme=night'], 2])
  const again = await import('./route?4' as string) as typeof r // a reload keeps the state of the entry
  again.settle(true)
  assert.equal(entries.length, 3)
})

test('beside a menu the categories take each other’s place; turning the phone puts the list back in between', async () => {
  const r = await open('/', 5)
  r.openRoute('list', false); r.openRoute('security', false); r.openRoute('advanced', false); r.settle(false)
  assert.deepEqual(urls(), ['/', '/settings/advanced'])
  r.settle(true)
  assert.deepEqual([urls(), i], [['/', '/settings', '/settings/advanced'], 2])
  r.openRoute('general', false); r.up(false); await wait()
  assert.deepEqual([i, r.settingsRoute()], [0, null])
})

test('a category opened in the same moment as the way up is there once', async () => {
  const r = await open('/', 6)
  r.openRoute('list', true); r.openRoute('security', true)
  r.up(true); r.settle(true); r.openRoute('general', true); r.settle(true)
  await wait()
  assert.deepEqual([urls(), i], [['/', '/settings', '/settings/general'], 2])
})
