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
const { app, audit, engine, graph, mode } = await import('./app')
const { apply } = await import('./apply')
const { computePlan } = await import('./plan')
const { art, ART, currentRelease, has, writeAtomic } = await import('./store')
const { arrange, drawn, NoRoom, room } = await import('./arrange')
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

const FILE = path.join(dir, 'positions.json'), STATE = path.join(dir, 'arrange.json')
const files = () => fs.readdirSync(ART).sort()
const until = async (ok: () => Promise<boolean>) => { for (let i = 0; i < 100 && !await ok(); i++) await new Promise((r) => setTimeout(r, 10)) }
// An apply that ends badly, as the server runs it: `stopped` is the server's own.
async function failing(f: () => Promise<unknown>) {
  const was = engine.apply
  engine.apply = async () => { throw new Error('ENOSPC: no space left on device') }
  try { await f(); await until(async () => !!(await state()).stopped) } finally { engine.apply = was }
}

test('a lost, cut off or empty file of places is no new map: they are taken from the published one, and nothing is drawn', async () => {
  fs.rmSync(STATE, { force: true })
  savePositions(OLD)
  await draw()
  const was = currentRelease()!, places = loadPositions()
  for (const text of [null, '{"g1":{"x":', '[]', 'null', '{}', '']) {
    if (text === null) fs.rmSync(FILE); else fs.writeFileSync(FILE, text)
    assert.deepEqual(loadPositions(), places, String(text))
    assert.equal((await apply()).tiles, 0)
    assert.equal(currentRelease()!.id, was.id)
    assert.deepEqual(JSON.parse(fs.readFileSync(FILE, 'utf8')), places) // written again
  }
  const current = path.join(dir, 'current'), name = fs.readFileSync(current)
  fs.rmSync(FILE); fs.rmSync(current)
  assert.deepEqual(loadPositions(), {}) // nothing was ever drawn: that is a new one
  fs.writeFileSync(current, name)
})

test('going back whose drawing failed can be asked for again, or called off, and the page is told which map is still there', async () => {
  savePositions(OLD)
  await draw()
  await ask('tower')
  await draw()
  const around = loadPositions(), id = currentRelease()!.id
  await failing(() => ask('before'))
  assert.deepEqual(await state().then((s) => [s.around, s.undo, s.drawing, s.back, s.stopped]), [false, false, true, true, true])
  assert.equal(currentRelease()!.id, id)
  const n = asked
  assert.deepEqual(await ask('before'), [200, ''])
  assert.equal(asked, n + 1)
  assert.equal((await state()).stopped, false)
  assert.deepEqual(await ask('before'), [409, 'The earlier map is being drawn already.'])
  assert.deepEqual(await ask('tower'), [200, '']) // called off: the places of the published map are back, so there is nothing to draw
  assert.deepEqual(loadPositions(), around)
  assert.equal((await draw()).tiles, 0)
  assert.deepEqual(await state().then((s) => [s.around, s.undo, s.drawing]), [true, true, false])
  await ask('before')
  await draw()
  assert.deepEqual(await state().then((s) => [s.around, s.undo, s.drawing]), [false, false, false])
})

test('what is asked for while a drawing is about to fail is not forgotten', async () => {
  fs.rmSync(STATE, { force: true })
  savePositions(OLD)
  await draw()
  const was = engine.apply
  let calls = 0, fail = () => {}
  engine.apply = async () => {
    if (++calls === 1) await new Promise<void>((_, no) => { fail = () => no(new Error('ENOSPC: no space left on device')) })
    return { rendered: {}, tiles: 0, ms: 0, first: 0, aborted: false }
  }
  try {
    assert.deepEqual(await ask('tower'), [200, ''])
    assert.deepEqual(await ask('before'), [200, ''])
    fail()
    await until(async () => calls === 2)
    assert.equal((await state()).stopped, false)
  } finally { engine.apply = was }
  await draw()
})

test('without room for a second map nothing is begun, and it says how much is needed', async () => {
  const small = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-room-')), d = fs.statfsSync(small), free = d.bavail * d.bsize
  room(1, dir, small) // an empty map fits
  fs.truncateSync((fs.writeFileSync(path.join(small, 'x'), ''), path.join(small, 'x')), Math.ceil(free / 1.2)) // takes no room itself
  assert.throws(() => room(1, small, small), (e: Error) => e instanceof NoRoom && /needs about \d+ MB, and \d+ MB are free/.test(e.message))
  room(0.1, small, small) // most of it is there already
  const places = loadPositions(), full = () => { throw new NoRoom('full') }
  assert.throws(() => arrange(false, {}, full), NoRoom)
  assert.deepEqual(loadPositions(), places)
  assert.equal((await state()).drawing, false)
  const big = path.join(ART, 'big')
  fs.writeFileSync(big, ''); fs.truncateSync(big, Math.ceil(free / 1.2))
  try { const [code, why] = await ask('tower'); assert.equal(code, 409); assert.match(why, /not enough room/) } finally { fs.rmSync(big) }
})

test('a held-back map that could not be finished leaves no files behind, and the layers of the published one stay', async () => {
  const before = files(), id = currentRelease()!.id
  await ask('tower')
  let n = 0
  await assert.rejects(draw(undefined, () => { if (++n === 3) throw new Error('disk full') }), /disk full/)
  assert.deepEqual(files(), before)
  assert.equal(currentRelease()!.id, id)
  assert.equal((await state()).drawing, true) // it may be tried again
  await ask('before')
  assert.equal((await draw()).tiles, 0)
  assert.throws(() => writeAtomic(path.join(ART), 'x')) // a file that cannot take its place leaves no copy
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.tmp')), [])
})

test('places that could not be stored after the request: nothing is being drawn, and the way back is kept', async () => {
  fs.writeFileSync(STATE, JSON.stringify({ before: OLD, drawing: 'tower' })) // stopped between the two files
  assert.deepEqual(await state().then((s) => [s.around, s.undo, s.drawing]), [false, false, false])
  await ask('tower')
  drawn()
  const around = loadPositions()
  fs.writeFileSync(STATE, JSON.stringify({ before: OLD, drawing: 'before', around }))
  assert.deepEqual(await state().then((s) => [s.around, s.undo, s.drawing]), [true, true, false])
})

test('no way back to a map of which no estate is in the config any more', async () => {
  await graph.reload()
  fs.writeFileSync(STATE, JSON.stringify({ before: { gone: { x: 1, y: 1 } }, drawing: null }))
  assert.equal((await state()).undo, false)
  assert.equal((await ask('before'))[0], 409)
})
