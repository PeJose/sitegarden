import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { openDb } from './core/db'
import { createUpdates, newer } from './update'

function setup({ tag = 'v1.3.0', current = '1.2.0', enabled = true, image = true, patience = undefined as { page: number; button: number } | undefined } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-update-')), calls: string[] = []
  const state = { tag, image, ok: true, now: Date.now(), after: undefined as Promise<void> | undefined }
  const get = (async (url: string) => {
    if (url.includes('/token')) return Response.json({ token: 't' })
    if (url.includes('/manifests/')) return new Response(null, { status: state.image ? 200 : 404 })
    calls.push(url)
    await state.after
    return new Response(null, state.ok ? { status: 302, headers: { location: `https://github.com/PeJose/sitegarden/releases/tag/${state.tag}` } } : { status: 500 })
  }) as unknown as typeof fetch
  const updates = createUpdates({ db: openDb(':memory:', () => state.now), dir, current, enabled, now: () => state.now, get, patience })
  const put = (name: string, text = '') => { fs.mkdirSync(path.join(dir, 'update'), { recursive: true }); fs.writeFileSync(path.join(dir, 'update', name), text) }
  const asked = () => { try { return fs.readFileSync(path.join(dir, 'update/request'), 'utf8').trim() } catch { return null } }
  return { updates, put, asked, calls, state, dir }
}

test('newer compares versions by number', () => {
  assert.deepEqual([['1.10.0', '1.9.9'], ['1.2.0', '1.2.0'], ['1.2.0', '1.2.1'], ['2.0.0', '1.9.0']].map(([a, b]) => newer(a, b)), [true, false, false, true])
})

test('the newest release is asked for once in 30 minutes; a failed check keeps the last answer and says so', async () => {
  const { updates, calls, state } = setup()
  assert.equal((await updates.info()).latest, '1.3.0')
  await updates.info()
  assert.equal(calls.length, 1)
  state.now += 29 * 60_000
  await updates.info()
  assert.equal(calls.length, 1)
  state.now += 2 * 60_000
  state.ok = false
  assert.equal((await updates.info()).latest, '1.3.0')
  const info = await updates.info()
  assert.deepEqual([info.failed, info.checkedAt], [true, state.now - 31 * 60_000])
  assert.equal(calls.length, 2)
  state.ok = true
  state.now += 11 * 60_000
  assert.equal((await updates.info()).failed, false)
})

test('GitHub that does not answer holds up nobody: what is known is told at once, the check goes on, once, and its answer is there later', async () => {
  const { updates, calls, state, put, dir } = setup({ patience: { page: 10, button: 20 } })
  let answer!: () => void
  state.after = new Promise((r) => { answer = r })
  assert.deepEqual(await updates.info().then((i) => [i.latest, i.checking, i.available, i.failed]), [null, true, false, false])
  assert.deepEqual([await updates.check(), await updates.check(), calls.length], [false, false, 1])
  put('agent')
  assert.equal(await updates.ask('1.3.0'), 'no such update') // nothing is known yet
  answer()
  await new Promise((r) => setTimeout(r, 5))
  assert.deepEqual(await updates.info().then((i) => [i.latest, i.checking, i.available]), ['1.3.0', false, true])
  assert.equal(calls.length, 1)
  state.now += 31 * 60_000
  state.after = new Promise(() => {})
  fs.utimesSync(path.join(dir, 'update/agent'), state.now / 1000, state.now / 1000)
  assert.deepEqual(await updates.info().then((i) => [i.latest, i.checking]), ['1.3.0', true])
  assert.equal(await updates.ask('1.3.0'), null) // what is known is enough to ask for it
})

test('a check by hand skips the wait, but asks once in 30 seconds, also after a failure and for several at once', async () => {
  const { updates, calls, state } = setup()
  await updates.info()
  await updates.check()
  assert.equal(calls.length, 1)
  state.now += 31_000
  state.tag = 'v1.4.0'
  await Promise.all([updates.check(), updates.check(), updates.info()])
  assert.equal(calls.length, 2)
  assert.equal((await updates.info()).latest, '1.4.0')
  state.now += 31_000
  state.ok = false
  await updates.check()
  await updates.check()
  assert.equal(calls.length, 3)
  state.now += 31_000
  state.ok = true
  await updates.check()
  assert.deepEqual([calls.length, (await updates.info()).failed], [4, false])
})

test('a release is offered once its image is published, and never a tag that is not a version', async () => {
  const { updates, state } = setup({ image: false })
  assert.equal((await updates.info()).latest, null)
  state.image = true
  state.now += 11 * 60_000
  assert.equal((await updates.info()).latest, '1.3.0')
  assert.equal((await setup({ tag: 'v1.3.0; reboot' }).updates.info()).latest, null)
})

test('an older release than the running version is not offered', async () => {
  const { updates, put } = setup({ tag: 'v1.1.0' })
  put('agent')
  assert.equal((await updates.info()).available, false)
  assert.ok(await updates.ask('1.1.0'))
})

test('turned off: nothing is fetched and nothing can be asked for', async () => {
  const { updates, put, calls, asked } = setup({ enabled: false })
  put('agent')
  assert.equal((await updates.info()).latest, null)
  assert.ok(await updates.ask('1.3.0'))
  await updates.check()
  updates.setAuto(true)
  await updates.tick()
  assert.deepEqual([calls.length, asked()], [0, null])
})

test('an update is requested only for the newest version, with the updater running and nothing under way', async () => {
  const { updates, put, asked } = setup()
  assert.match((await updates.ask('1.3.0'))!, /not running/)
  put('agent')
  assert.ok(await updates.ask('1.2.0'))
  assert.ok(await updates.ask('9.9.9'))
  assert.ok(await updates.ask({ version: '1.3.0' }))
  assert.equal(asked(), null)
  assert.equal(await updates.ask('1.3.0'), null)
  assert.equal(asked(), '1.3.0')
  assert.equal((await updates.info()).last?.state, 'requested')
  assert.match((await updates.ask('1.3.0'))!, /under way/)
})

test('automatic updates: off by default, no major versions, no retry of a version that was rolled back', async () => {
  const minor = setup()
  minor.put('agent')
  await minor.updates.tick()
  assert.equal(minor.asked(), null)
  minor.updates.setAuto(true)
  minor.put('status', 'rolledback 1.3.0')
  await minor.updates.tick()
  assert.equal(minor.asked(), null)
  minor.put('status', 'nopull 1.3.0')
  await minor.updates.tick()
  assert.equal(minor.asked(), '1.3.0')

  minor.put('request'); fs.rmSync(path.join(minor.dir, 'update/request'))
  minor.put('status', 'failed 1.3.0')
  const tick = async (ms: number) => { minor.state.now += ms; minor.put('agent'); fs.utimesSync(path.join(minor.dir, 'update/agent'), new Date(minor.state.now), new Date(minor.state.now)); await minor.updates.tick(); return minor.asked() }
  assert.equal(await tick(0), null)
  assert.equal(await tick(23 * 3_600_000), null, 'what failed waits a day')
  assert.equal(await minor.updates.ask('1.3.0'), null, 'but the button may')
  fs.rmSync(path.join(minor.dir, 'update/request'))
  assert.equal(await tick(3_600_000 + 1000), '1.3.0')
  fs.rmSync(path.join(minor.dir, 'update/request'))
  minor.put('status', 'failed 1.2.9')
  assert.equal(await tick(0), '1.3.0', 'another version did')

  const next = setup({ tag: 'v2.0.0' })
  next.put('agent')
  next.updates.setAuto(true)
  await next.updates.tick()
  assert.equal(next.asked(), null)
  assert.equal(await next.updates.ask('2.0.0'), null)
})

test('an update that never reported back counts as failed', async () => {
  const { updates, put, state } = setup()
  put('status', 'updating 1.3.0')
  assert.equal((await updates.info()).last?.state, 'updating')
  state.now += 3_600_000
  assert.equal((await updates.info()).last?.state, 'failed')
})

test('the updater on the host refuses anything but a newer version', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-updater-')), log = path.join(dir, 'log')
  fs.writeFileSync(path.join(dir, 'docker'), `#!/bin/sh
echo "$@" >> ${log}
case "$*" in *"ps -"*) echo box ;; *"/data/update/request"*) printf %s "$ASKED" ;; *package.json*) echo 1.2.0 ;; esac
`, { mode: 0o755 })
  const run = (asked: string) => {
    fs.writeFileSync(log, '')
    const r = spawnSync(path.join(import.meta.dirname, '../deploy/update.sh'), [], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, ASKED: asked }, encoding: 'utf8' })
    return { code: r.status, pulled: /pull|stop|tag/.test(fs.readFileSync(log, 'utf8')) }
  }
  assert.deepEqual(run(''), { code: 0, pulled: false })
  for (const bad of ['1.2.0', '1.1.9', 'latest', '1.3.0; touch /tmp/x', '$(id)', '1.3.0\n2.0.0', '../x', '-v']) assert.deepEqual(run(bad), { code: 1, pulled: false }, bad)
})

test('a version that cannot load the config the one before could is taken back; one that never could stays', () => {
  const go = (before: string, after: string) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-updater-')), log = path.join(dir, 'log')
    fs.writeFileSync(path.join(dir, 'docker'), `#!/bin/sh
echo "$@" >> ${log}
case "$*" in
  *"ps -"*) echo box ;; *"/data/update/request"*) echo 1.3.0 ;; *package.json*) echo 1.2.0 ;; *"/data/update/status"*) ;;
  *api/health*) if grep -q "up -d" ${log}; then echo "${after}"; else echo "${before}"; fi ;;
  *"du -sk"*) echo 1 ;; *"tar -C /data -cf"*) echo x ;; *State.Status*) echo exited ;; run*) cat > /dev/null ;;
esac
`, { mode: 0o755 })
    const r = spawnSync(path.join(import.meta.dirname, '../deploy/update.sh'), [], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, SITEGARDEN_BACKUPS: path.join(dir, 'backups'), SITEGARDEN_UPDATE_WAIT: '1' }, encoding: 'utf8' })
    return [r.status, /\bdone 1\.3\.0/.test(r.stdout), /rolledback 1\.3\.0/.test(r.stdout)]
  }
  const kept = [0, true, false], back = [1, false, true]
  assert.deepEqual(go('1.2.0 map', '1.3.0 map'), kept)
  assert.deepEqual(go('1.2.0 map', '1.3.0'), back)
  assert.deepEqual(go('1.2.0', '1.3.0'), kept, 'the config was wrong before, or the old version does not say')
  assert.deepEqual(go('', '1.3.0'), kept)
  assert.deepEqual(go('1.2.0', '1.2.0'), back, 'not the version asked for')
})

test('without room for a backup the app is never stopped, whether it is missing at once or after the download', () => {
  for (const after of [false, true]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-updater-')), log = path.join(dir, 'log')
    fs.writeFileSync(path.join(dir, 'docker'), `#!/bin/sh
echo "$@" >> ${log}
case "$*" in
  *"ps -"*) echo box ;; *"/data/update/request"*) echo 1.3.0 ;; *package.json*) echo 1.2.0 ;;
  *"du -sk"*) if ${after} && ! grep -q "pull -q" ${log}; then echo 1; else echo 999999999999; fi ;;
esac
`, { mode: 0o755 })
    const r = spawnSync(path.join(import.meta.dirname, '../deploy/update.sh'), [], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, SITEGARDEN_BACKUPS: path.join(dir, 'backups') }, encoding: 'utf8' }), did = fs.readFileSync(log, 'utf8')
    assert.equal(r.status, 1)
    assert.match(r.stdout, /not enough disk space[^]*failed 1\.3\.0/)
    assert.deepEqual([/ stop | up -d/.test(did), /pull -q/.test(did)], [false, after])
  }
})

test('a request that the updater never picks up is taken back and said, and can be made again', async () => {
  const { updates, put, asked, state, dir } = setup()
  put('status', 'done 1.2.0')
  fs.utimesSync(path.join(dir, 'update/status'), state.now / 1000 - 60, state.now / 1000 - 60)
  put('request', '1.3.0')
  assert.equal((await updates.info()).last?.state, 'requested')
  assert.equal(updates.backup()?.version, '1.2.0') // the last backup is still there
  state.now += 11 * 60_000
  assert.deepEqual([(await updates.info()).last?.state, asked(), updates.backup()?.version], ['unheard', null, '1.2.0'])
  put('agent')
  fs.utimesSync(path.join(dir, 'update/agent'), state.now / 1000, state.now / 1000)
  assert.equal(await updates.ask('1.3.0'), null)
  fs.utimesSync(path.join(dir, 'update/request'), state.now / 1000, state.now / 1000)
  assert.equal((await updates.info()).last?.state, 'requested')
})

test('a backup by hand stops the app, checks what it wrote, and starts the app again whatever happens', () => {
  for (const [how, data, code] of [['good', 'tar -C "$DATA" -cf - .', 0], ['no archive', 'echo nonsense', 1], ['cut off', 'exit 1', 1], ['no database', 'tar -C "$DATA" --exclude=./sitegarden.db -cf - .', 1], ['unreadable', 'tar -C "$DATA" -cf - .; exit 1', 1], ['still running', 'echo never >&2', 1]] as const) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-backup-')), log = path.join(dir, 'log'), backups = path.join(dir, 'backups'), DATA = path.join(dir, 'data')
    fs.mkdirSync(DATA)
    fs.writeFileSync(path.join(DATA, 'sitegarden.db'), 'x')
    fs.writeFileSync(path.join(dir, 'docker'), `#!/bin/sh
echo "$@" >> ${log}
case "$*" in
  *"ps -"*) echo box ;; *package.json*) echo 1.2.0 ;; *api/health*) echo 1.2.0 map ;;
  *"du -sk"*) echo 1 ;; *"tar -C /data -cf"*) ${data} ;; *State.Status*) echo ${how === 'still running' ? 'running' : 'exited'} ;;
esac
`, { mode: 0o755 })
    const r = spawnSync(path.join(import.meta.dirname, '../deploy/update.sh'), ['backup'], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, SITEGARDEN_BACKUPS: backups, DATA }, encoding: 'utf8' }), did = fs.readFileSync(log, 'utf8')
    const files = fs.readdirSync(backups).filter((f) => f !== '.lock')
    assert.deepEqual([r.status, files.length, /stop sitegarden[^]*start sitegarden/.test(did)], [code, code ? 0 : 1, true], `${how}: ${r.stdout}${r.stderr}`)
    if (!code) assert.deepEqual([/^manual-1\.2\.0-\w+\.tar\.gz$/.test(files[0]), fs.statSync(path.join(backups, files[0])).mode & 0o777], [true, 0o600])
  }
})

test('Ctrl-C while the app is being stopped, for a backup or an update, never leaves it down; an update that has begun goes to its end', async () => {
  // Like Docker: a stop goes on when the command that asked for it is gone, and a start before its end comes to nothing.
  const go = async (cmd: string[], when: RegExp, times = 1) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-ctrl-c-')), DATA = path.join(dir, 'data'), app = path.join(dir, 'app'), log = path.join(dir, 'log')
    fs.mkdirSync(DATA)
    fs.writeFileSync(path.join(DATA, 'sitegarden.db'), 'x')
    fs.writeFileSync(app, 'up')
    fs.writeFileSync(log, '')
    fs.writeFileSync(path.join(dir, 'docker'), `#!/bin/bash
echo "$@" >> ${log}
case "$*" in
  *"ps -"*) echo box ;; *"/data/update/request; fi"*) echo 1.3.0 ;; *package.json*) echo 1.2.0 ;; *"/data/update/status"*) ;;
  *api/health*) if [ "$(cat ${app})" = up ]; then if grep -q "up -d" ${log}; then echo 1.3.0 map; else echo 1.2.0 map; fi; fi ;;
  *"du -sk"*) echo 1 ;; *"tar -C /data -cf"*) tar -C "$DATA" -cf - . ;; *State.Status*) if [ "$(cat ${app})" = up ]; then echo running; else echo exited; fi ;;
  *"stop sitegarden"*) if [ "$(cat ${app})" = up ]; then (trap '' INT TERM HUP; sleep 1; echo down > ${app}) & wait; fi ;;
  *"start sitegarden"*) echo up > ${app} ;; *"up -d sitegarden"*) sleep 1; echo up > ${app} ;;
esac
`, { mode: 0o755 })
    const p = spawn(path.join(import.meta.dirname, '../deploy/update.sh'), cmd, { detached: true, env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, SITEGARDEN_BACKUPS: path.join(dir, 'backups'), SITEGARDEN_UPDATE_WAIT: '4', DATA } })
    const code = new Promise<number | null>((r) => p.on('close', r))
    let out = ''
    p.stdout.on('data', (d) => { out += d })
    while (!when.test(fs.readFileSync(log, 'utf8'))) await new Promise((r) => setTimeout(r, 20))
    for (let i = 0; i < times; i++) { await new Promise((r) => setTimeout(r, 150)); try { process.kill(-p.pid!, 'SIGINT') } catch { /* over already */ } }
    const ended = await code
    await new Promise((r) => setTimeout(r, 1300)) // a stop that was left behind would show now
    return { code: ended, app: fs.readFileSync(app, 'utf8').trim(), out, left: fs.readdirSync(path.join(dir, 'backups')).filter((f) => f.endsWith('.part')) }
  }
  const [once, thrice, update, late] = await Promise.all([go(['backup'], /stop sitegarden/), go(['backup'], /stop sitegarden/, 3), go([], /stop sitegarden/), go([], /up -d/)])
  assert.deepEqual([once.code, once.app, once.left], [1, 'up', []], once.out)
  assert.deepEqual([thrice.code, thrice.app], [1, 'up'], thrice.out)
  assert.deepEqual([update.code, update.app, /failed 1\.3\.0/.test(update.out)], [1, 'up', true], update.out)
  assert.deepEqual([late.code, late.app, /done 1\.3\.0/.test(late.out)], [0, 'up', true], late.out)
})

// A stand-in for Docker with an app that is up or down, and data that says which version wrote it. FAIL: what goes wrong.
function box(FAIL = '', data = 'now') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-restore-')), DATA = path.join(dir, 'data'), app = path.join(dir, 'app'), log = path.join(dir, 'log'), backups = path.join(dir, 'backups'), db = path.join(DATA, 'sitegarden.db')
  fs.mkdirSync(DATA)
  if (data) fs.writeFileSync(db, data)
  fs.writeFileSync(app, '1.2.0')
  fs.writeFileSync(log, '')
  fs.writeFileSync(path.join(dir, 'docker'), `#!/bin/bash
echo "$SITEGARDEN_VERSION $@" >> ${log}
case "$FAIL $*" in
  "stop "*"stop sitegarden") echo "cannot stop" >&2; exit 1 ;;
  *"ps -"*) echo box ;; *"/data/update/request; fi"*) echo 1.3.0 ;; *package.json*) echo 1.2.0 ;; *"/data/update/status"*) ;; *"du -sk"*) echo 1 ;;
  *State.Status*) if [ "$(cat ${app})" = down ]; then echo exited; else echo running; fi ;;
  *api/health*) if [ "$FAIL $(cat ${db})" != "unhealthy then" ]; then cat ${app}; fi ;;
  *config_revs*) tar -xOf - ./version 2>/dev/null || echo null ;;
  *"tar -C /data -cf"*) tar -C "$DATA" -cf - . ;;
  *"tar -C /data -xpf"*) sleep 0.3; echo "said by docker" >&2; rm -f "$DATA"/*; if [ "$FAIL" = both ] || { [ "$FAIL" = once ] && [ ! -e ${dir}/once ]; }; then touch ${dir}/once; exit 1; fi; tar -C "$DATA" -xpf - ;;
  *"stop sitegarden") echo down > ${app} ;; *" start sitegarden") echo 1.2.0 > ${app} ;;
  *"up -d"*) if [ "$FAIL $SITEGARDEN_VERSION" = "bad 1.3.0" ]; then echo none; else echo "$SITEGARDEN_VERSION"; fi > ${app} ;;
esac
`, { mode: 0o755 })
  const old = path.join(dir, 'old')
  fs.mkdirSync(old)
  fs.writeFileSync(path.join(old, 'sitegarden.db'), 'then')
  const pack = (name: string, version?: string) => {
    if (version) fs.writeFileSync(path.join(old, 'version'), version)
    spawnSync('tar', ['-C', old, '-czf', path.join(dir, name), '.'])
    return path.join(dir, name)
  }
  const env = { ...process.env, PATH: `${dir}:${process.env.PATH}`, SITEGARDEN_BACKUPS: backups, SITEGARDEN_UPDATE_WAIT: '1', DATA, FAIL }
  // hangUp: the terminal goes away when this was said
  const run = async (cmd: string[], hangUp?: RegExp) => {
    const p = spawn(path.join(import.meta.dirname, '../deploy/update.sh'), cmd, { detached: true, env })
    let out = ''
    const hear = (d: Buffer) => {
      out += d
      if (hangUp?.test(out)) { p.stdout.destroy(); p.stderr.destroy(); try { process.kill(-p.pid!, 'SIGHUP') } catch { /* over already */ } }
    }
    p.stdout.on('data', hear); p.stderr.on('data', hear)
    const code = await new Promise<number | null>((r) => p.on('exit', r))
    return { code, out, app: fs.readFileSync(app, 'utf8').trim(), data: fs.existsSync(db) ? fs.readFileSync(db, 'utf8') : '', log: fs.readFileSync(log, 'utf8'), kept: fs.existsSync(backups) ? fs.readdirSync(backups).filter((f) => f.startsWith('manual-')).length : 0 }
  }
  return { dir, pack, run }
}
const seen = (r: Awaited<ReturnType<ReturnType<typeof box>['run']>>) => [r.code, r.data, r.app, r.kept]

test('a backup is put back only when it is one and not from a newer version, whatever its name', async () => {
  const { dir, pack, run } = box()
  fs.writeFileSync(path.join(dir, 'x.tar.gz'), 'x')
  for (const bad of ['', path.join(dir, 'none'), path.join(dir, 'x.tar.gz'), pack('manual-1.1.0-x.tar.gz', '1.10.0')]) {
    const r = await run(['restore', bad])
    assert.deepEqual([seen(r), /stop sitegarden/.test(r.log)], [[1, 'now', '1.2.0', 0], false], bad)
  }
  assert.deepEqual(seen(await run(['restore', pack('before-1.2.0-x.tar.gz', '1.1.0')])), [0, 'then', '1.2.0', 1])
  const older = box()
  assert.deepEqual(seen(await older.run(['restore', older.pack('renamed:old.tar.gz')])), [0, 'then', '1.2.0', 1], 'too old to say')
})

test('a restore that fails brings back what was there, also with the terminal gone; an app that is not down is left alone', async () => {
  const go = async (FAIL: string, hangUp?: RegExp, data?: string) => { const b = box(FAIL, data); return b.run(['restore', b.pack('old.tar.gz')], hangUp) }
  const [stop, once, unhealthy, both, empty, emptyFails, gone, goneFails] = await Promise.all([go('stop'), go('once'), go('unhealthy'), go('both'), go('', undefined, ''), go('both', undefined, ''), go('', /backup of/), go('once', /backup of/)])
  assert.deepEqual([seen(stop), /tar -C \/data/.test(stop.log)], [[1, 'now', '1.2.0', 0], false], stop.out)
  assert.deepEqual(seen(once), [1, 'now', '1.2.0', 1], once.out)
  assert.deepEqual([seen(unhealthy), /it is back, and also in .*manual-/.test(unhealthy.out)], [[1, 'now', '1.2.0', 1], true], unhealthy.out)
  assert.deepEqual([seen(both), /Do not start sitegarden, first run as root: .* restore .*manual-/.test(both.out)], [[1, '', 'down', 1], true], both.out)
  assert.deepEqual([seen(empty), /no database here now/.test(empty.out)], [[0, 'then', '1.2.0', 0], true], empty.out)
  assert.deepEqual(seen(emptyFails), [1, '', 'down', 0], emptyFails.out)
  assert.deepEqual(seen(gone), [0, 'then', '1.2.0', 1], gone.out)
  assert.deepEqual(seen(goneFails), [1, 'now', '1.2.0', 1], goneFails.out)
})

test('an update goes back to the old version also with the terminal gone, and is given up when the app cannot be stopped', async () => {
  const gone = await box('bad').run([], /did not come up/), stop = await box('stop').run([])
  assert.deepEqual([gone.code, gone.data, gone.app, /sh rolledback 1\.3\.0/.test(gone.log)], [1, 'now', '1.2.0', true], gone.out)
  assert.deepEqual([stop.code, stop.data, stop.app, /sh failed 1\.3\.0/.test(stop.log), /tar -C \/data|up -d/.test(stop.log)], [1, 'now', '1.2.0', true, false], stop.out)
})

test('recreate keeps the version that is there, and makes it the one that Compose takes by itself', async () => {
  const r = await box().run(['recreate'])
  assert.deepEqual([r.code, r.app], [0, '1.2.0'], r.out)
  assert.match(r.log, /tag \S+:1\.2\.0 \S+:latest[^]*1\.2\.0 compose .* up -d --no-deps sitegarden/)
})
