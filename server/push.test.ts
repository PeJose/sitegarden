import assert from 'node:assert/strict'
import { createECDH } from 'node:crypto'
import dns from 'node:dns'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { openDb } from './core/db'
import { createHttp } from './core/http'
import { sink } from './core/log'
import { createSecrets } from './core/secrets'
import { generateVapid } from './core/webpush'
import { createPush, deviceLabel, endpointIssue, MAX_DEVICES, PROJECT, WAITS, type Message } from './push'
import { clock } from './test-clock'

// A push service on this machine: answers with the statuses in `answers`, then 201.
interface Hit { path: string; headers: http.IncomingHttpHeaders; bytes: number }
const hits: Hit[] = [], answers: { status: number; headers?: Record<string, string>; after?: Promise<void> }[] = []
let open = 0, peak = 0
const service = http.createServer((req, res) => {
  let bytes = 0
  peak = Math.max(peak, ++open)
  req.on('data', (d: Buffer) => { bytes += d.length })
  req.on('end', async () => {
    hits.push({ path: req.url!, headers: req.headers, bytes })
    const a = answers.shift() ?? { status: 201 }
    await a.after
    open--
    res.writeHead(a.status, a.headers).end()
  })
})
await new Promise<void>((r) => service.listen(0, '127.0.0.1', r))
const port = (service.address() as AddressInfo).port
after(() => { service.closeAllConnections(); service.close() })

const deviceKeys = () => { const e = createECDH('prime256v1'); e.generateKeys(); return { p256dh: e.getPublicKey('base64url'), auth: Buffer.alloc(16, 1).toString('base64url') } }
const perms = { id: 'push', permissions: { network: ['*'], secrets: [], actions: [] } }
const to = (addr: string) => ((_h: string, _o: unknown, cb: (...a: unknown[]) => void) => cb(null, [{ address: addr, family: 4 }])) as unknown as typeof dns.lookup
const START = 1_800_000_000_000
// The real guarded client; https://push.example is sent to the service above, which speaks plain HTTP.
function setup(env: Record<string, string> = {}, o: { file?: string; allowed?: (u: string) => boolean; subject?: string } = {}) {
  hits.length = answers.length = 0; peak = 0
  const c = clock(START), file = o.file ?? path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sg-push-')), 'sg.db'), db = openDb(file, c.now), secrets = createSecrets(env)
  const client = createHttp({ secrets, lookup: to('127.0.0.1'), isBlocked: () => false }).forPlugin(perms, 0)
  const push = createPush({ db, secrets, allowed: o.allowed, subject: o.subject, now: c.now, timers: c.timers, request: (url, init) => client(url.replace('https://push.example', `http://push.example:${port}`), init) })
  const add = (id: string, user: string | null = 'owner') => push.subscribe(user, 'Chrome on Android', { endpoint: `https://push.example/${id}`, keys: deviceKeys() }) as { id: number }
  // Lets real requests finish, then moves the clock.
  const settle = async (ms = 0) => { await c.advance(ms); for (let i = 0, n = -1; i < 200 && (open || n !== hits.length || i < 5); i++) { n = hits.length; await new Promise((r) => setTimeout(r, 4)); await c.advance(0) } }
  return { c, db, file, secrets, push, add, settle }
}
const msg = (title: string, o: Partial<Message> = {}): Message => ({ title, body: 'b', tag: 'node:a', ...o })
const quiet = async (f: () => unknown) => {
  const lines: string[] = [], was = { info: console.log, warn: console.warn, error: console.error }
  console.log = console.warn = console.error = (m: string) => void lines.push(m)
  try { await f() } finally { console.log = was.info; console.warn = was.warn; console.error = was.error }
  return lines.join('\n')
}

test('a message arrives encrypted, signed for its service, with the headers push services want', async () => {
  const t = setup()
  t.add('one')
  t.push.send(msg('a is down', { urgent: true }))
  assert.equal(hits.length, 0) // the caller does not wait
  await t.settle()
  const [{ path, headers: h, bytes }] = hits
  assert.deepEqual([path, h['content-encoding'], h.ttl, h.urgency, h['content-type']], ['/one', 'aes128gcm', '86400', 'high', 'application/octet-stream'])
  assert.match(h.topic as string, /^[\w-]{1,32}$/)
  assert.ok(bytes > 100 && bytes < 4096)
  const claims = JSON.parse(Buffer.from(h.authorization!.split('.')[1], 'base64url').toString())
  assert.deepEqual([claims.aud, claims.sub], ['https://push.example', PROJECT])
  assert.ok(h.authorization!.endsWith(`k=${t.push.key()}`))
  assert.equal(t.push.devices('owner')[0].last_ok, START)
})

test('404 and 410 delete the device, 403 keeps it, neither is tried again', async () => {
  const t = setup()
  t.add('x'); t.add('y'); t.add('z')
  answers.push({ status: 404 }, { status: 410 }, { status: 403 })
  const log = await quiet(async () => { t.push.send(msg('1')); await t.settle(); await t.settle(60 * 60_000) })
  assert.equal(hits.length, 3)
  assert.equal(t.push.devices('owner').length, 1)
  assert.match(log, /could not notify device \d \(Chrome on Android\) at push\.example: HTTP 403/)
  assert.doesNotMatch(log, /push\.example\//) // never the whole endpoint
})

test('429 and 5xx are tried again with growing waits, then given up', async () => {
  const t = setup()
  t.add('one')
  answers.push(...Array(9).fill({ status: 503 }))
  const log = await quiet(async () => {
    t.push.send(msg('1'))
    await t.settle()
    for (const [i, w] of WAITS.entries()) { await t.settle(w - 1); assert.equal(hits.length, i + 1); await t.settle(1); assert.equal(hits.length, i + 2) }
    await t.settle(24 * 3600_000)
  })
  assert.equal(hits.length, WAITS.length + 1)
  assert.equal(log.split('\n').length, 1)
  assert.equal(t.push.devices('owner').length, 1)
})

test('a message that finds no network is tried again: the server may have lost its own', async () => {
  const t = setup()
  let calls = 0
  const push = createPush({ db: t.db, secrets: t.secrets, now: t.c.now, timers: t.c.timers, request: async () => { if (++calls < 3) throw new Error('getaddrinfo ENOTFOUND push.example'); return { status: 201, headers: new Headers() } } })
  t.add('one')
  push.send(msg('1'))
  await t.settle(60 * 60_000)
  assert.deepEqual([calls, t.push.devices('owner')[0].last_ok], [3, START + WAITS[0] + WAITS[1]])
})

test('Retry-After is honoured, in seconds and as a date, also by a newer message; an absurd one ends it', async () => {
  const t = setup()
  t.add('one')
  answers.push({ status: 429, headers: { 'retry-after': '90' } }, { status: 503, headers: { 'retry-after': new Date(START + 90_000 + 300_000).toUTCString() } })
  t.push.send(msg('1'))
  await t.settle()
  await t.settle(60_000)
  t.push.send(msg('2'))
  await t.settle(29_000)
  assert.equal(hits.length, 1)
  await t.settle(1000)
  assert.equal(hits.length, 2)
  await t.settle(299_000)
  assert.equal(hits.length, 2)
  await t.settle(1000)
  assert.equal(hits.length, 3)
  answers.push({ status: 429, headers: { 'retry-after': '999999' } })
  await quiet(async () => { t.push.send(msg('3')); await t.settle(); await t.settle(48 * 3600_000) })
  assert.equal(hits.length, 4)
})

test('a newer message about the same node replaces one that is waiting, and follows one being sent', async () => {
  const t = setup()
  t.add('one')
  answers.push({ status: 503 })
  t.push.send(msg('a is down'))
  await t.settle()
  t.push.send(msg('a is back up'))
  await t.settle(); await t.settle(60 * 60_000)
  assert.equal(hits.length, 2)
  let answer!: () => void
  answers.push({ status: 503, after: new Promise((r) => { answer = r }) })
  t.push.send(msg('down'))
  await t.c.advance(0)
  while (hits.length < 3) await new Promise((r) => setTimeout(r, 2))
  t.push.send(msg('up')); t.push.send(msg('down again'))
  answer()
  await t.settle(); await t.settle(60 * 60_000)
  assert.equal(hits.length, 4)
  assert.equal(new Set(hits.map((h) => h.headers.topic)).size, 1)
})

test('at most three requests at once', async () => {
  const t = setup()
  for (let i = 0; i < 9; i++) t.add(`d${i}`)
  t.push.send(msg('1'))
  await t.settle()
  assert.equal(hits.length, 9)
  assert.ok(peak <= 3, String(peak))
})

test('a redirect, a private address and a name that resolves to one are refused, and not tried again', async () => {
  for (const isBlocked of [undefined, () => false]) {
    const t = setup(), client = createHttp({ secrets: t.secrets, lookup: to('127.0.0.1'), isBlocked }).forPlugin(perms, 0)
    const push = createPush({ db: t.db, secrets: t.secrets, now: t.c.now, timers: t.c.timers, request: (url, init) => client(url.replace('https://push.example', `http://push.example:${port}`), init) })
    t.add('secret-path')
    if (isBlocked) answers.push({ status: 307, headers: { location: `http://push.example:${port}/secret-next` } })
    const log = await quiet(async () => { push.send(msg('1')); await t.settle(); await t.settle(3600_000) })
    assert.equal(hits.length, isBlocked ? 1 : 0)
    assert.match(log, isBlocked ? /more than 0 redirects, last to another address/ : /blocked address 127\.0\.0\.1/)
    assert.doesNotMatch(log, /secret-/)
  }
})

test('endpoints: https on a public name only', () => {
  assert.equal(endpointIssue('https://fcm.googleapis.com/fcm/send/abc:def'), null)
  for (const bad of [undefined, 5, '', 'x', 'http://push.example/a', 'file:///etc/passwd', 'https://127.0.0.1/a', 'https://2130706433/a', 'https://0x7f.1/a', 'https://[::1]/a', 'https://[fd00:ec2::254]/', 'https://localhost/a', 'https://sitegarden/a', 'https://push.example:8443/a', 'https://u:p@push.example/a', `https://push.example/${'x'.repeat(2048)}`]) assert.ok(endpointIssue(bad), String(bad))
})

test('subscribing: keys are checked, the same endpoint stays one device, the number is capped per user', () => {
  const t = setup(), sub = (b: object, user = 'owner') => t.push.subscribe(user, 'L', b as never)
  assert.ok('error' in sub({ endpoint: 'https://push.example/a' }) && 'error' in sub({ endpoint: 'https://push.example/a', keys: { p256dh: 'AAAA', auth: 'AAAA' } }) && 'error' in t.push.subscribe('owner', 'L', null))
  const a = t.add('a'), again = t.add('a')
  assert.deepEqual([a.id, t.push.devices('owner').length], [again.id, 1])
  for (let i = 1; i < MAX_DEVICES; i++) t.add(`d${i}`)
  const full = sub({ endpoint: 'https://push.example/more', keys: deviceKeys() })
  assert.equal('status' in full && full.status, 409)
  assert.ok('id' in sub({ endpoint: 'https://push.example/new', keys: deviceKeys(), replaces: 'https://push.example/a' })) // takes the place of the old one
  assert.ok('id' in sub({ endpoint: 'https://push.example/other', keys: deviceKeys() }, 'second'))
  assert.equal(t.push.devices('owner').length, MAX_DEVICES)
})

test('a device removed in Settings does not come back by itself, only when turned on again; one the server lost does', () => {
  const t = setup(), body = { endpoint: 'https://push.example/a', keys: deviceKeys() }, sub = (o: object) => t.push.subscribe('owner', 'L', { ...body, ...o })
  const { id } = sub({}) as { id: number }
  assert.equal(t.push.remove('someone-else', id), false)
  assert.equal(t.push.remove('owner', id), true)
  assert.deepEqual([sub({ sync: true }), sub({ sync: true, endpoint: 'https://push.example/b', replaces: body.endpoint })], [{ removed: true }, { removed: true }])
  assert.ok('id' in sub({}))
  t.db.removePushDevice(t.push.devices('owner')[0].id) // as after a 410 or a restored backup
  assert.ok('id' in sub({ sync: true }))
})

test('a user who may no longer sign in gets nothing', async () => {
  const may = new Set(['owner']), t = setup({}, { allowed: (u) => may.has(u) })
  t.add('one')
  assert.equal(t.push.any(), true)
  may.clear()
  t.push.send(msg('1'))
  await t.settle()
  assert.deepEqual([t.push.any(), hits.length], [false, 0])
})

test('a test says what happened, once in five seconds', async () => {
  const t = setup(), { id } = t.add('one'), d = t.db.pushDevice(id)!
  const run = (f: () => Promise<unknown>) => { let r: unknown; return quiet(async () => { r = await f() }).then(() => r) }
  assert.equal(await run(() => t.push.test(d)), 'ok')
  assert.equal(await run(() => t.push.test(d)), null)
  for (const [status, want] of [[403, 'refused'], [500, 'unreachable'], [410, 'gone']] as const) {
    await t.c.advance(5000)
    answers.push({ status })
    assert.equal(await run(() => t.push.test(d)), want)
  }
})

test('VAPID keys: made once and kept, the private one redacted; configured ones win; a wrong pair turns notifications off without showing it', async () => {
  const t = setup(), key = t.push.key()!
  const { privateKey } = t.db.kv('_push').get('vapid') as { privateKey: string }
  assert.equal(Buffer.from(key, 'base64url').length, 65)
  assert.equal(t.secrets.redact(`x ${privateKey} y`), 'x [secret:SITEGARDEN_VAPID_PRIVATE_KEY] y')
  t.db.close()
  assert.equal(setup({}, { file: t.file }).push.key(), key)
  const own = generateVapid(), secretFile = path.join(path.dirname(t.file), 'key')
  fs.writeFileSync(secretFile, `${own.privateKey}\n`)
  assert.equal(setup({ SITEGARDEN_VAPID_PUBLIC_KEY: own.publicKey, SITEGARDEN_VAPID_PRIVATE_KEY_FILE: secretFile }, { file: t.file }).push.key(), own.publicKey)
  const wrong: Record<string, string>[] = [{ SITEGARDEN_VAPID_PUBLIC_KEY: key, SITEGARDEN_VAPID_PRIVATE_KEY: own.privateKey }, { SITEGARDEN_VAPID_PRIVATE_KEY: own.privateKey }, { SITEGARDEN_VAPID_PRIVATE_KEY_FILE: '/nope' }]
  for (const env of wrong) {
    const bad = setup(env, { file: t.file }), was = sink.redact
    sink.redact = (s) => s // even unredacted
    const log = await quiet(() => assert.equal(bad.push.key(), null))
    sink.redact = was
    assert.match(log, /notifications are off/)
    assert.ok(!log.includes(own.privateKey))
  }
})

test('the VAPID subject is the project unless a valid one is configured', async () => {
  for (const [subject, want] of [['mailto:sg@example.com', 'mailto:sg@example.com'], ['me', PROJECT]]) {
    let t!: ReturnType<typeof setup>
    await quiet(() => { t = setup({}, { subject }) })
    t.add('one'); t.push.send(msg('1')); await t.settle()
    assert.equal(JSON.parse(Buffer.from(hits[0].headers.authorization!.split('.')[1], 'base64url').toString()).sub, want)
  }
})

test('device labels', () => {
  const ua = (s: string) => `Mozilla/5.0 (${s}`
  assert.deepEqual([
    ua('Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36'),
    ua('iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1'),
    ua('X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0'),
    ua('Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0'),
    undefined,
  ].map(deviceLabel), ['Chrome on Android', 'Safari on iPhone', 'Firefox on Linux', 'Edge on Windows', 'Browser on an unknown device'])
})
