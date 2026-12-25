import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { createHash } from 'node:crypto'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-arrange-'))
process.env.SITEGARDEN_DATA = dir // before store.ts and config.ts load
process.env.SITEGARDEN_CONFIG = path.join(dir, 'sitegarden.yaml')
process.env.SITEGARDEN_API_TOKEN = 'api-tok-123456'
process.env.SITEGARDEN_UPDATES = 'off'
const root = path.join(import.meta.dirname, '..')
fs.writeFileSync(process.env.SITEGARDEN_CONFIG, `world: { seed: t }
plugins: ['${root}/plugins/essentials']
auth: { enabled: true, mode: tailscale, users: [owner@example.com] }
groups:
  - { id: g1, label: one }
  - { id: g2, label: two }
nodes:
  - { id: a, type: repo, group: g1 }
  - { id: b, type: site, group: g1 }
  - { id: c, type: site, group: g2 }
edges: []
`)
const { bootstrap, db, loadConfig, loadPositions, savePositions } = await import('./config')
const { app, audit, engine, mode } = await import('./app')
const { apply } = await import('./apply')
const { computePlan } = await import('./plan')
const { art, ART, currentRelease, has } = await import('./store')
const { TOWER } = await import('../src/gen/tower')
bootstrap()

const OLD = { g1: { x: 0, y: 0 }, g2: { x: 600, y: -500 } } // stored by a version before 1.12
const OWNER = { 'Tailscale-User-Login': 'owner@example.com' }, API = { Authorization: 'Bearer api-tok-123456' }
const ask = async (to: unknown, headers: Record<string, string> = OWNER) => { const r = await app.request('/api/arrange', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ to }) }); return [r.status, ((await r.json()) as { error?: string }).error ?? ''] as const }
const state = async (headers = OWNER as Record<string, string>) => (await (await app.request('/api/arrange', { headers })).json()) as Record<string, unknown>
const plan = async () => computePlan(await loadConfig(), loadPositions())
// Only the tiny level is really drawn: the files of the others are there already, as if they had been.
async function draw(stale = () => false, progress = () => {}) {
  const p = await plan(), small = new Set(p.tiles.filter((t) => !t.z).flatMap((t) => [t.name, t.texture, t.terrain, ...t.pieces.map((x) => x.name)])), soft = new Set([...small].map((n) => n && p.byName.get(n)?.soft))
  for (const n of [...p.jobs, ...p.tiles].map((x) => x.name)) if (!small.has(n) && !soft.has(n) && !has(n)) fs.writeFileSync(art(n), '')
  return apply(undefined, stale, progress)
}
let asked = 0
engine.apply = async () => { asked++; return { rendered: {}, tiles: 0, ms: 0, first: 0, aborted: false } }

test('an update moves nothing and draws nothing again: the tiles do not know of a watchtower that is not the centre', async () => {
  savePositions(OLD)
  const p = await plan(), { [TOWER]: seat, ...places } = p.world.positions
  assert.deepEqual(places, OLD)
  assert.ok(seat && !seat.centre)
  const moved = computePlan(p.config, { ...OLD, [TOWER]: { x: seat.x + 10, y: seat.y } })
  assert.deepEqual(moved.world.tower, { x: seat.x + 10, y: seat.y })
  assert.deepEqual(moved.tiles.map((t) => t.name), p.tiles.map((t) => t.name))
})

test('only a person or the server\'s own token may ask, not in read-only mode, and it is in the audit log', async () => {
  const bot = 'sg_bot'
  db.addToken('bot', createHash('sha256').update(bot).digest('hex'), Date.now())
  assert.equal((await ask('tower', { Authorization: `Bearer ${bot}` }))[0], 403)
  assert.equal((await ask('tower', { 'Tailscale-User-Login': 'intruder@example.com' }))[0], 403)
  assert.equal((await app.request('/api/arrange', { method: 'POST', headers: OWNER, body: '{"to":"tower"}' })).status, 415)
  assert.equal((await ask('sideways'))[0], 400)
  assert.deepEqual(await ask('before'), [409, 'There is no earlier arrangement to go back to.'])
  mode.readOnly = true
  try {
    const [code, why] = await ask('tower')
    assert.equal(code, 403); assert.match(why, /read-only/)
    assert.equal((await state()).readOnly, true)
  } finally { mode.readOnly = false }
  assert.deepEqual(loadPositions(), OLD)
  assert.equal(asked, 0)
  assert.equal((await state({ Authorization: `Bearer ${bot}` })).may, false)
  const rows = audit.list().filter((r) => r.action === 'map.arrange')
  assert.ok(rows.length >= 4 && rows.every((r) => r.result === 'refused'))
})

test('the map of before stays until the new one is complete, over a restart too, and can be had back', async () => {
  savePositions(OLD)
  await draw()
  const before = currentRelease()!
  assert.equal(before.complete, true)

  assert.equal((await ask('tower'))[0], 200)
  assert.equal(asked, 1)
  assert.deepEqual(await ask('tower'), [409, 'The map is already arranged around the watchtower.'])
  const row = audit.list().find((r) => r.action === 'map.arrange')!
  assert.deepEqual([audit.list().filter((r) => r.action === 'map.arrange' && r.result === 'done').length, row.who], [1, 'owner@example.com'])
  assert.deepEqual([(await state()).drawing, (await state()).undo], [true, true])
  const next = await plan()
  assert.deepEqual(next.world.tower, { x: 0, y: 0, centre: true })
  assert.notEqual(next.id, before.id)

  let n = 0
  const stopped = await draw(() => n >= 3, () => { n++; assert.equal(currentRelease()!.id, before.id) })
  assert.ok(stopped.aborted && n >= 3)
  await new Promise((r) => setTimeout(r, 400)) // longer than a release waits to be told
  assert.deepEqual([currentRelease()!.id, (await state()).drawing], [before.id, true])
  for (const name of before.tiles.names.light.flat()) assert.ok(has(name!))

  await draw(undefined, () => assert.equal(currentRelease()!.id, before.id))
  assert.deepEqual([currentRelease()!.id, currentRelease()!.complete], [next.id, true])
  assert.deepEqual([(await state()).around, (await state()).drawing, (await state()).undo], [true, false, true])

  assert.equal((await ask('before', API))[0], 200)
  assert.equal((await plan()).id, before.id)
  await draw()
  assert.equal(currentRelease()!.id, before.id)
  const { [TOWER]: seat, ...places } = loadPositions()
  assert.deepEqual(places, OLD)
  assert.ok(!seat.centre)
  assert.deepEqual(await state().then((s) => [s.around, s.drawing, s.undo]), [false, false, false])
})

test('taken back while it is being drawn, nothing has to be drawn and nothing is left over', async () => {
  const before = currentRelease()!
  await ask('tower')
  let n = 0
  await draw(() => n >= 2, () => { n++ })
  await ask('before')
  assert.equal((await draw()).tiles, 0)
  assert.equal(currentRelease()!.id, before.id)
  assert.equal((await state()).drawing, false)
  const p = await plan(), known = new Set([p.worldName, p.configName, ...Object.values(p.previews), ...p.jobs.map((j) => j.name), ...p.tiles.map((t) => t.name)])
  assert.deepEqual(fs.readdirSync(ART).filter((f) => !known.has(f)), [])
})

test('a map whose estates are all new is arranged around the watchtower by itself', async () => {
  savePositions({ gone: { x: 5, y: 5 }, [TOWER]: { x: 700, y: 10 } })
  assert.deepEqual((await plan()).world.tower, { x: 0, y: 0, centre: true })
})
