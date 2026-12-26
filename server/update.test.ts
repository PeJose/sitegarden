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
  *"du -sk"*) echo 1 ;; *"tar -C /data -cf"*) echo x | gzip ;; run*) cat > /dev/null ;;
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
  for (const [how, data, code] of [['good', 'tar -C "$DATA" -cf - . | gzip', 0], ['no archive', 'echo nonsense', 1], ['cut off', 'exit 1', 1], ['no database', 'tar -C "$DATA" --exclude=./sitegarden.db -cf - . | gzip', 1]] as const) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-backup-')), log = path.join(dir, 'log'), backups = path.join(dir, 'backups'), DATA = path.join(dir, 'data')
    fs.mkdirSync(DATA)
    fs.writeFileSync(path.join(DATA, 'sitegarden.db'), 'x')
    fs.writeFileSync(path.join(dir, 'docker'), `#!/bin/sh
echo "$@" >> ${log}
case "$*" in
  *"ps -"*) echo box ;; *package.json*) echo 1.2.0 ;; *api/health*) echo 1.2.0 map ;;
  *"du -sk"*) echo 1 ;; *"tar -C /data -cf"*) ${data} ;;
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
  *"du -sk"*) echo 1 ;; *"tar -C /data -cf"*) tar -C "$DATA" -cf - . | gzip ;;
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

test('a backup is put back only when it is one and not from a newer version, and what was there comes back when it fails', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-restore-')), log = path.join(dir, 'log'), DATA = path.join(dir, 'data'), backups = path.join(dir, 'backups')
  fs.mkdirSync(DATA)
  fs.writeFileSync(path.join(DATA, 'sitegarden.db'), 'now')
  fs.writeFileSync(path.join(dir, 'docker'), `#!/bin/sh
echo "$@" >> ${log}
case "$*" in
  *"ps -"*) echo box ;; *package.json*) echo 1.2.0 ;; *api/health*) echo 1.2.0 map ;; *"du -sk"*) echo 1 ;;
  *"tar -C /data -cf"*) tar -C "$DATA" -cf - . | gzip ;;
  *"tar -C /data -xpf"*) rm -f "$DATA/sitegarden.db"; if [ -n "$BREAK" ] && [ ! -e "$BREAK" ]; then touch "$BREAK"; exit 1; fi; gzip -d | tar -C "$DATA" -xpf - ;;
esac
`, { mode: 0o755 })
  const old = path.join(dir, 'old'), db = () => fs.readFileSync(path.join(DATA, 'sitegarden.db'), 'utf8')
  fs.mkdirSync(old)
  fs.writeFileSync(path.join(old, 'sitegarden.db'), 'then')
  const pack = (name: string) => { spawnSync('tar', ['-C', old, '-czf', path.join(dir, name), '.']); return path.join(dir, name) }
  const run = (file: string, BREAK = '') => { fs.writeFileSync(log, ''); const r = spawnSync(path.join(import.meta.dirname, '../deploy/update.sh'), ['restore', file], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, SITEGARDEN_BACKUPS: backups, DATA, BREAK }, encoding: 'utf8' }); return [r.status, db(), /stop sitegarden/.test(fs.readFileSync(log, 'utf8')), /start sitegarden\n[^]*$/.test(fs.readFileSync(log, 'utf8'))] }
  fs.writeFileSync(path.join(dir, 'x.tar.gz'), 'x')
  for (const bad of ['', path.join(dir, 'none'), path.join(dir, 'x.tar.gz'), pack('manual-1.10.0-x.tar.gz')]) assert.deepEqual(run(bad), [1, 'now', false, false], bad)
  const good = pack('manual-1.1.0-x.tar.gz')
  assert.deepEqual(run(good, path.join(dir, 'broke')), [1, 'now', true, true])
  assert.deepEqual(run(good), [0, 'then', true, true])
})
