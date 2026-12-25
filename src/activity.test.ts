import assert from 'node:assert/strict'
import test from 'node:test'
import { changes, join, lines, tell, type Entry, type Page, type StatusEntry } from './activity'
import { fits } from './palette'

const MIN = 60_000, T = 1_800_000_000_000
let seq = 0
const status = (at: number, node: string, s: string, from = s === 'down' ? 'ok' : 'down', check?: string) => ({ key: `e${++seq}`, at, kind: 'status', node, status: s, from, check }) as StatusEntry
const deploy = (at: number, to: string | null, result: string | null = 'ok'): Entry => ({ key: `e${++seq}`, at, kind: 'deploys', node: 'r', to, result })
const person = (at: number, action: string, o = {}): Entry => ({ key: `a${++seq}`, at, kind: 'people', who: 'wren', action, target: 't', result: 'done', detail: null, times: 1, ...o })
const names = { name: (id: string) => id.toUpperCase(), words: { deploy: { degraded: 'Deploy failed' } }, own: (id: string) => id === 'r' }

test('fewer than four changes are told one by one; from four on they are one line, where the newest one is', () => {
  const flap = (n: number) => Array.from({ length: n }, (_, i) => status(T - i * 5 * MIN, 'n', i % 2 ? 'down' : 'ok'))
  assert.equal(lines(flap(3)).length, 3)
  const other = status(T - 7 * MIN, 'm', 'down'), all = [...flap(6), other].sort((a, b) => b.at - a.at), out = lines(all)
  assert.deepEqual(out.map((l) => [l.e.kind === 'status' && l.e.node, l.flaps?.length]), [['n', 6], ['m', undefined]])
  assert.deepEqual(tell(out[0], names), { mark: 'ok', title: 'N went down 3 times', more: ['now it is back up'], node: 'n' })
  assert.equal(changes(out[0].flaps!, names).length, 6)
})

test('a pause of more than an hour ends a group, and an older page makes it longer without giving it another key', () => {
  const near = Array.from({ length: 4 }, (_, i) => status(T - i * 50 * MIN, 'n', i % 2 ? 'ok' : 'down')), far = [status(T - 300 * MIN, 'n', 'down'), status(T - 301 * MIN, 'n', 'ok')]
  const out = lines([...near, ...far])
  assert.deepEqual(out.map((l) => l.flaps?.length), [4, undefined, undefined])
  assert.deepEqual(tell(out[0], names).more, ['it is down now'])
})

test('a deploy to several sites is one line; what somebody did and the revision that came of it too', () => {
  const out = lines([{ key: 'e1', at: T + 50, kind: 'config', rev: 7, source: 'gui' }, person(T, 'plugin'), deploy(T - 10, 'b'), deploy(T - 11, 'a'), deploy(T - MIN, 'b', null), deploy(T - MIN - 1, 'a', null), person(T - 2 * MIN, 'deploy')])
  assert.deepEqual(out.map((l) => tell(l, names)).map((t) => [t.title, t.more]), [
    ['Plugin: t', ['wren', 'config revision 7']], ['Deployed: R → A, B', []], ['Deploy started: R → A, B', []], ['Deploy: t', ['wren']],
  ])
  const apart = lines([{ key: 'e1', at: T, kind: 'config', rev: 7, source: 'cli' }, person(T - MIN, 'config.apply'), person(T - 100, 'token.create')].sort((a, b) => b.at - a.at) as Entry[])
  assert.equal(apart.length, 3, 'too far apart, or an action that stores none')
})

test('words: the check says why, a repo is never slow, and the end of trouble is named after it', () => {
  const say = (e: Entry) => tell(lines([e])[0], names).title
  assert.deepEqual([status(T, 'n', 'degraded', 'ok'), status(T, 'r', 'degraded', 'ok', 'deploy'), status(T, 'r', 'degraded', 'ok'), status(T, 'n', 'ok', 'degraded'), status(T, 'n', 'unknown', 'down')].map(say), ['N is slow', 'R: Deploy failed', 'R needs a look', 'N is fine again', 'N gives no news'])
  assert.deepEqual([deploy(T, null, 'failed'), deploy(T, null, 'unknown'), { key: 'x', at: T, kind: 'config', version: '1.10.0', from: '1.9.0' } as Entry].map(say), ['Deploy failed: R', 'Deploy ended, how is not known: R', 'sitegarden is now 1.10.0'])
  assert.deepEqual(tell(lines([person(T, 'deploy', { result: 'refused', times: 3, detail: 'read-only mode' })])[0], names), { mark: '', title: 'Deploy: t', more: ['wren', 'refused', '3 times', 'read-only mode'], odd: true, node: 't' })
})

test('what is new goes on top once; when too much came the list starts over instead of hiding a gap', () => {
  const old = [deploy(T, 'a'), deploy(T - 1, 'a')], fresh = deploy(T + 5, 'a'), page = (entries: Entry[], next: string | null): Page => ({ entries, next, people: true, readOnly: false })
  assert.deepEqual(join(page([fresh, old[0]], 'n1'), old, 'n9'), { entries: [fresh, ...old], next: 'n9' })
  assert.deepEqual(join(page([fresh], 'n1'), old, 'n9'), { entries: [fresh], next: 'n1' })
  assert.deepEqual(join(page([fresh], null), [], null), { entries: [fresh], next: null })
  const moved = { ...old[1], at: T + 9 }
  assert.deepEqual(join(page([moved, old[0]], null), old, null).entries.map((e) => e.key), [moved.key, old[0].key])
})

test('the text filter: every word somewhere, without accents and case; nothing typed fits all', () => {
  assert.ok(fits('', 'x') && fits('  ', 'x') && fits('zolw STR', 'Strona', 'Żółw') && !fits('zolw x', 'Żółw', null))
})
