import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-cli-')), local = path.join(dir, 'local')
process.env.SITEGARDEN_DATA = path.join(dir, 'data') // before store.ts and config.ts load
process.env.SITEGARDEN_CONFIG = path.join(dir, 'server.yaml')
process.env.SITEGARDEN_API_TOKEN = 'cli-token-123456'
const root = path.join(import.meta.dirname, '..')
const base = `world: { seed: t }
plugins: ['${root}/plugins/essentials']
groups:
  - { id: g1, label: g1 }
nodes:
  - { id: a, type: repo, group: g1 }
  - { id: b, type: site, group: g1 }
edges:
  - { from: a, to: b, type: deploy }
`
const file = path.join(local, 'sitegarden.yaml')
fs.mkdirSync(local)
fs.writeFileSync(process.env.SITEGARDEN_CONFIG, base)
fs.writeFileSync(file, base)
const { app, engine, start } = await import('./app')
const { db, loadConfig, loadPositions, savePositions } = await import('./config')
const { computePlan } = await import('./plan')
const { publish } = await import('./store')
// No rendering here: the stub publishes a complete release for the stored config.
let boom = false
engine.apply = async (_log, _stale, progress) => {
  if (boom) throw new Error('boom')
  const plan = computePlan(await loadConfig(), loadPositions())
  progress?.(1, 1)
  publish({ id: plan.id, rev: 1, complete: true } as Parameters<typeof publish>[0])
  return { rendered: {}, tiles: 0, ms: 0, first: 0, aborted: false }
}
const srv = await start(0)
after(() => srv.close())

const sg = (...args: string[]) => sgWith({}, ...args)
const sgWith = (env: Record<string, string>, ...args: string[]) => new Promise<{ code: number; out: string }>((resolve) => {
  const p = execFile(process.execPath, ['--import', 'tsx', path.join(root, 'server/sg.ts'), ...args], { cwd: root, env: { ...process.env, SITEGARDEN_CONFIG: file, SITEGARDEN_SERVER: `http://localhost:${srv.port}`, ...env } }, (e, stdout, stderr) => resolve({ code: e ? Number(e.code) : 0, out: stdout + stderr }))
  p.stdin!.end('n\n')
})
const withNode = (id: string) => base.replace('edges:', `  - { id: ${id}, type: repo, group: g1 }\nedges:`)

test('the first plan refuses until the file is pulled, then plan shows the diff and changes nothing', async () => {
  const r = await sg('plan')
  assert.deepEqual([r.code, r.out.trim().split('\n').at(-1)], [3, 'server is at rev 1, you are based on rev 0: run sg pull'])
  assert.equal((await sg('pull')).code, 0)
  fs.writeFileSync(file, withNode('c'))
  const p = await sg('plan')
  assert.equal(p.code, 0)
  assert.match(p.out, /server http:\/\/localhost:\d+ at rev 1\n\+ node c\nto render: /)
  assert.equal(db.latestRev(), 1)
})

test('an invalid local file prints the error with its line and exits 1', async () => {
  fs.writeFileSync(file, base.replace('to: b', 'to: nope'))
  const r = await sg('plan')
  assert.deepEqual([r.code, r.out.trim()], [1, 'sitegarden.yaml:9 edges.0.to: edge to "nope": no node with that id'])
})

test('apply asks first, then stores the next rev and waits for the release', async () => {
  fs.writeFileSync(file, withNode('c'))
  const no = await sg('apply')
  assert.deepEqual([no.code, db.latestRev()], [1, 1])
  const r = await sg('apply', '--yes')
  assert.equal(r.code, 0)
  assert.match(r.out, /applied as rev 2\n(\[apply\] 1\/1 tiles\n)?release published/)
  assert.equal(db.latestRev(), 2)
  assert.match((await sg('apply', '--yes')).out, /no changes, server stays at rev 2/)
})

test('a GUI edit makes plan and apply refuse until sg pull, which refuses over unapplied edits', async () => {
  const gui = await app.request('/api/estates', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'zeta', label: 'zeta', nodes: [{ id: 'zeta-repo', type: 'repo' }], edges: [] }) })
  assert.equal(gui.status, 200)
  for (const cmd of ['plan', 'apply']) assert.deepEqual(await sg(cmd, '--yes').then((r) => [r.code, r.out.trim().split('\n').at(-1)]), [3, 'server is at rev 3, you are based on rev 2: run sg pull'])
  assert.equal(db.latestRev(), 3)
  fs.appendFileSync(file, '# mine\n')
  const refused = await sg('pull')
  assert.equal(refused.code, 1)
  assert.match(refused.out, /never applied/)
  assert.equal((await sg('pull', '--force')).code, 0)
  assert.equal(fs.readFileSync(file, 'utf8'), db.getRev(3)!.yaml)
  assert.match((await sg('plan')).out, /no changes/)
})

test('a comment-only apply stores a new rev, and sg pull then needs no --force', async () => {
  fs.appendFileSync(file, '# note\n')
  const r = await sg('apply', '--yes')
  assert.deepEqual([r.code, db.latestRev()], [0, 4])
  assert.match(r.out, /no graph changes, text changed: stored as rev 4/)
  assert.equal((await sg('pull')).code, 0)
})

test('when the server render fails, apply prints the message and exits 1 instead of waiting', async () => {
  boom = true
  fs.writeFileSync(file, withNode('d'))
  const r = await sg('apply', '--yes')
  boom = false
  assert.equal(r.code, 1)
  assert.match(r.out, /apply failed on the server: boom/)
  assert.deepEqual(db.eventsAfter(0).filter((e) => e.type === 'apply.failed').map((e) => e.data), [{ rev: 5, message: 'boom' }])
})

test('sg plan prints a warning for a declared secret that has no value', async () => {
  fs.writeFileSync(file, db.getRev(db.latestRev())!.yaml.replace('groups:', 'secrets:\n  SG_TEST_UNSET: {}\ngroups:'))
  assert.match((await sg('plan')).out, /warning: secret SG_TEST_UNSET is not set\n/)
})

test('sg arrange says what will happen, asks for a yes, follows the drawing, and takes it back', async () => {
  const g1 = { x: 40, y: 0 }
  savePositions({ g1 })
  const no = await sg('arrange')
  assert.equal(no.code, 1)
  assert.match(no.out, /move to new places[^]*draws the whole map again[^]*aborted/)
  assert.deepEqual(loadPositions(), { g1 })
  assert.match((await sg('arrange', '--undo', '--yes')).out, /no earlier arrangement/)
  const yes = await sg('arrange', '--yes', '--no-wait')
  assert.deepEqual([yes.code, yes.out.trim().split('\n').at(-1)], [0, 'drawing on the server'])
  assert.deepEqual(loadPositions(), { 'sitegarden:watchtower': { x: 0, y: 0, centre: true } }) // the stub places no estates
  assert.match((await sg('arrange', '--yes')).out, /being drawn already/)
  assert.equal((await sg('arrange', '--undo', '--yes', '--no-wait')).code, 0)
  assert.deepEqual(loadPositions(), { g1 })
  assert.match((await sg('arrange', '--undo', '--yes')).out, /the earlier map is being drawn already/)
})

test('against a locked server sg needs SITEGARDEN_TOKEN: without or with a wrong one it exits 4, with the right one plan and apply work', async () => {
  const text = () => db.getRev(db.latestRev())!.yaml, withAuth = (a: string) => text().replace(/\nauth: .*\n/, '\n') + `auth: ${a}\n`
  await sg('pull', '--force')
  fs.writeFileSync(file, withAuth('{ enabled: true, mode: password }'))
  const tok = { SITEGARDEN_TOKEN: 'cli-token-123456' }
  assert.equal((await sgWith(tok, 'apply', '--yes')).code, 0) // auth is off until this lands; the token is for the release wait that follows it
  for (const env of [{}, { SITEGARDEN_TOKEN: 'wrong-token' }] as Record<string, string>[]) {
    const r = await sgWith(env, 'plan')
    assert.deepEqual([r.code, r.out.trim()], [4, 'server needs a token: set SITEGARDEN_TOKEN'])
  }
  assert.match((await sgWith(tok, 'plan')).out, /no changes/)
  fs.writeFileSync(file, withAuth('{ enabled: false }'))
  db.addToken('ci', createHash('sha256').update('sg_ci').digest('hex'), Date.now())
  const ci = { SITEGARDEN_TOKEN: 'sg_ci' } // a generated token: the plan warns, the apply is refused, and both say what to do
  const planned = await sgWith(ci, 'plan'), refused = await sgWith(ci, 'apply', '--yes')
  assert.deepEqual([planned.code, refused.code, db.latestRev()], [1, 1, 6])
  assert.match(planned.out, /warning: applying this will be refused\. A generated API token may not change "auth:"/)
  assert.match(refused.out, /403 A generated API token may not change "auth:".*SITEGARDEN_API_TOKEN/)
  const r = await sgWith(tok, 'apply', '--yes')
  assert.deepEqual([r.code, db.latestRev()], [0, 7])
  assert.match(r.out, /release published/)
  assert.equal((await sg('plan')).code, 0) // auth is off again: no token needed
})

test('--base: without local state sg goes by the text the server had, and never over a change made in the app', async () => {
  fs.rmSync(path.join(local, '.sitegarden'), { recursive: true })
  const was = path.join(dir, 'base.yaml'), stored = () => db.getRev(db.latestRev())!.yaml, start = stored(), at = db.latestRev()
  const more = (id: string) => start.replace('edges:', `  - { id: ${id}, type: repo, group: g1 }\nedges:`)
  const ci = (cmd: string, before: string, now: string) => { fs.writeFileSync(was, before); fs.writeFileSync(file, now); return sg(cmd, '--base', was, '--yes') }
  assert.equal((await sg('plan', '--base')).code, 2)
  assert.equal((await sg('plan', '--base', path.join(dir, 'nowhere.yaml'))).code, 2)
  const planned = await ci('plan', start, more('base1'))
  assert.deepEqual([planned.code, /\+ node base1/.test(planned.out), db.latestRev()], [0, true, at])
  assert.equal((await ci('apply', start, more('base1'))).code, 0)
  assert.match((await ci('apply', start, more('base1'))).out, /no changes, server stays at/) // run again
  assert.match((await ci('apply', '', `${more('base1')}\n`)).out, /no changes, server stays at/) // the first run of a repo: there is no base
  const note = await ci('apply', more('base1'), `# note\n${more('base1')}`)
  assert.match(note.out, /only other text[^]*stored as rev/)
  assert.deepEqual([stored().startsWith('# note'), db.latestRev(), fs.existsSync(path.join(local, '.sitegarden'))], [true, at + 2, false])
  for (const cmd of ['plan', 'apply']) { // the server has something else than before this change
    const r = await ci(cmd, more('base1'), more('base2'))
    assert.deepEqual([r.code, db.latestRev()], [3, at + 2])
    assert.match(r.out, /changed in the app or by hand. Nothing was applied/)
  }
})

test('--base: a change in the app after sg has looked is not overwritten either', async () => {
  const was = path.join(dir, 'base.yaml'), start = db.getRev(db.latestRev())!.yaml, at = db.latestRev()
  fs.writeFileSync(was, start)
  fs.writeFileSync(file, `${start}# mine\n`.replace('edges:', '  - { id: late, type: repo, group: g1 }\nedges:'))
  const r = await new Promise<{ code: number; out: string }>((resolve) => {
    const p = execFile(process.execPath, ['--import', 'tsx', path.join(root, 'server/sg.ts'), 'apply', '--base', was], { cwd: root, env: { ...process.env, SITEGARDEN_CONFIG: file, SITEGARDEN_SERVER: `http://localhost:${srv.port}` } }, (e, stdout, stderr) => resolve({ code: e ? Number(e.code) : 0, out: stdout + stderr }))
    let seen = ''
    p.stdout!.on('data', (d) => { seen += d; if (seen.includes('Apply?')) { seen = ''; db.storeRev(at, `${start}# from the app\n`, 'gui'); p.stdin!.end('y\n') } })
  })
  assert.deepEqual([r.code, db.latestRev()], [3, at + 1])
  assert.match(r.out, /changed a moment ago \(rev \d+\)\. Nothing was applied: run this again/)
  assert.match(db.getRev(at + 1)!.yaml, /# from the app\n$/)
})

test('sg plan says before anything else happens what needs the owner, and what a change of auth means', async () => {
  const start = db.getRev(db.latestRev())!.yaml, auth = (a: string) => start.replace(/\nauth: .*\n/, `\nauth: ${a}\n`), own = { SITEGARDEN_TOKEN: 'cli-token-123456' }
  await sg('pull', '--force')
  fs.writeFileSync(file, auth('{ enabled: true, mode: tailscale, users: [owner@example.com] }'))
  assert.match((await sg('plan')).out, /warning: this changes who may sign in: through Tailscale, only owner@example\.com/)
  assert.equal((await sgWith(own, 'apply', '--yes', '--no-wait')).code, 0)
  const ci = { SITEGARDEN_TOKEN: 'sg_ci' }, now = fs.readFileSync(file, 'utf8')
  fs.writeFileSync(file, now.replace('plugins: [', 'plugins: [./plugins/none, '))
  const plugins = await sgWith(ci, 'plan')
  assert.equal(plugins.code, 1)
  assert.match(plugins.out, /applying this will be refused\. A generated API token may not change "plugins:"/)
  fs.writeFileSync(file, now.replace('type: repo, group: g1 }', 'type: repo, group: g1, repo: acme/fernhill, deploy: { kind: workflow_dispatch, workflow: x.yml, ref: main } }'))
  const deploy = await sgWith(ci, 'plan')
  assert.deepEqual([deploy.code, /applying this will be refused\. .*what is deployed from "a"/.test(deploy.out)], [1, true])
  fs.writeFileSync(file, start)
  const off = await sgWith(own, 'plan')
  assert.deepEqual([off.code, /auth will be OFF/.test(off.out)], [0, true])
  assert.equal((await sgWith(own, 'apply', '--yes', '--no-wait')).code, 0)
})

test('sg apply asks before a change that shows nowhere on the map, such as auth, and a closed input is a no with a plain message', async () => {
  await sg('pull', '--force')
  const start = fs.readFileSync(file, 'utf8'), at = db.latestRev(), was = path.join(dir, 'base.yaml')
  fs.writeFileSync(was, start)
  fs.writeFileSync(file, start.replace(/\nauth: .*\n/, '\nauth: { enabled: true, mode: tailscale, users: [wrong@example.com] }\n'))
  for (const more of [[], ['--base', was]]) {
    const no = await sg('apply', ...more)
    assert.deepEqual([no.code, db.latestRev()], [1, at])
    assert.match(no.out, /who may sign in: through Tailscale, only wrong@example\.com[^]*Apply\? \[y\/N\] [^]*aborted/)
  }
  const nobody = await new Promise<{ code: number; out: string }>((resolve) => {
    const p = execFile(process.execPath, ['--import', 'tsx', path.join(root, 'server/sg.ts'), 'apply'], { cwd: root, env: { ...process.env, SITEGARDEN_CONFIG: file, SITEGARDEN_SERVER: `http://localhost:${srv.port}` } }, (e, stdout, stderr) => resolve({ code: e ? Number(e.code) : 0, out: stdout + stderr }))
    p.stdin!.end()
  })
  assert.deepEqual([nobody.code, db.latestRev(), /nobody answered, so nothing was done/.test(nobody.out)], [1, at, true])
  fs.writeFileSync(file, start)
  assert.match((await sg('apply')).out, /no changes, server stays at/) // nothing to ask
})
