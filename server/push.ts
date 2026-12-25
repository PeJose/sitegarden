import { createHash } from 'node:crypto'
import net from 'node:net'
import type { Db, PushDevice } from './core/db'
import type { HttpInit, HttpResponse } from './core/http'
import { log } from './core/log'
import { realTimers, type Timers } from './core/scheduler'
import type { Secrets } from './core/secrets'
import { soon } from './soon'
import { encrypt, generateVapid, keysValid, loadVapid, MAX_TEXT, vapidHeader, type Vapid } from './core/webpush'

export const PROJECT = 'https://github.com/PeJose/sitegarden'
const PUBLIC = 'SITEGARDEN_VAPID_PUBLIC_KEY', PRIVATE = 'SITEGARDEN_VAPID_PRIVATE_KEY'
export const MAX_DEVICES = 20 // per user; TOTAL for everyone
const TOTAL = 100, MAX_ENDPOINT = 2048, SENDERS = 3, MINUTE = 60_000
export const WAITS = [5000, 30_000, 2 * MINUTE, 10 * MINUTE] // before each new try
const LONGEST_WAIT = 60 * MINUTE, TEST_EVERY = 5000

// What the service worker shows (public/sw.js). A message replaces the one with the same tag, on the device and at the push service while it is undelivered.
export interface Message {
  title: string; body: string; tag: string
  node?: string // opened by a tap
  close?: string[] // tags this message takes the place of
  quiet?: boolean // replaces without a new sound
  urgent?: boolean
  ttl?: number // seconds the push service keeps it for a device that is off
}
export type Outcome = 'ok' | 'gone' | 'refused' | 'unreachable'
interface Job { device: number; msg: Message; tries: number; running: boolean; queued: boolean; notBefore: number; next?: Message; closed?: boolean; cancel?: () => void }
export type SubscribeResult = { id: number } | { removed: true } | { error: string; status: 400 | 409 }

// null for an address the server may send to. Names are resolved and checked again for every request, by the guarded client (core/http.ts).
export function endpointIssue(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > MAX_ENDPOINT || !URL.canParse(v)) return 'endpoint must be a URL of at most 2048 characters'
  const { protocol, hostname, port, username, password } = new URL(v)
  if (protocol !== 'https:') return 'endpoint must be https'
  return port || username || password || !hostname.includes('.') || net.isIP(hostname) || hostname.startsWith('[') ? 'endpoint must be the address of a push service' : null
}

// What the device gets. Too long, it loses tags to close (the last ones matter least), then text, but it is never dropped.
export function payload(msg: Message & { at?: number }): string {
  const m = { ...msg, urgent: undefined, ttl: undefined } // these are headers
  for (;;) {
    const s = JSON.stringify(m)
    if (Buffer.byteLength(s) <= MAX_TEXT) return s
    const n = m.close?.length ?? 0
    if (n > 20) m.close = m.close!.slice(0, Math.max(20, Math.floor(n * 0.9)))
    else if (m.node && m.node.length > 200) m.node = undefined // the tap opens the map
    else if (m.body.length > 100) m.body = `${m.body.slice(0, m.body.length >> 1)}…`
    else if (n) m.close = undefined
    else return JSON.stringify({ ...m, title: m.title.slice(0, 100), body: '', node: undefined })
  }
}

// "Chrome on Android", from the browser's own description of itself.
export function deviceLabel(ua = '') {
  const first = (list: [RegExp, string][], other: string) => list.find(([re]) => re.test(ua))?.[1] ?? other
  const browser = first([[/Edg/, 'Edge'], [/OPR\//, 'Opera'], [/SamsungBrowser/, 'Samsung Internet'], [/Firefox|FxiOS/, 'Firefox'], [/Chrome|CriOS/, 'Chrome'], [/Safari/, 'Safari']], 'Browser')
  return `${browser} on ${first([[/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android'], [/Windows/, 'Windows'], [/Mac OS X/, 'Mac'], [/CrOS/, 'ChromeOS'], [/Linux/, 'Linux']], 'an unknown device')}`
}

interface Deps {
  db: Db
  secrets: Secrets
  request: (url: string, init: HttpInit) => Promise<Pick<HttpResponse, 'status' | 'headers'>>
  allowed?: (user: string) => boolean // may this user still read the statuses?
  subject?: string
  now?: () => number
  timers?: Timers
  patience?: number // how long somebody waits for the outcome of a test
}
export function createPush({ db, secrets, request, allowed = () => true, subject, now = Date.now, timers = realTimers, patience = 3000 }: Deps) {
  const kv = db.kv('_push') // not a possible plugin id
  const sub = subject && /^(https:\/\/|mailto:)\S+$/.test(subject) ? subject : PROJECT
  if (subject && sub !== subject) log.warn('[push] SITEGARDEN_VAPID_SUBJECT must start with https:// or mailto:, using the project address')

  let keys: Vapid | null | undefined // null: the configured ones are unusable
  function vapid() {
    if (keys !== undefined) return keys
    const own = [secrets.value(PUBLIC), secrets.value(PRIVATE)], unread = secrets.missing([PUBLIC, PRIVATE]).filter((m) => m.message.includes('could not be read'))
    if (own[0] || own[1] || unread.length) {
      keys = loadVapid(own[0] ?? '', own[1] ?? '')
      if (!keys) log.error(`[push] notifications are off: ${unread[0]?.message ?? `${PUBLIC} and ${PRIVATE} are not a pair of keys`}`)
      return keys
    }
    let made = kv.get('vapid') as ReturnType<typeof generateVapid> | undefined
    if (!made) kv.set('vapid', made = generateVapid())
    secrets.keep(PRIVATE, made.privateKey)
    return (keys = loadVapid(made.publicKey, made.privateKey))
  }

  const audience = () => db.pushDevices().filter((d) => allowed(d.user))
  const hash = (endpoint: string) => createHash('sha256').update(endpoint).digest('hex')
  const name = (d: PushDevice) => `device ${d.id} (${d.label}) at ${new URL(d.endpoint).host}`

  // Grows with every message, over restarts and a clock set back, so the worker can tell which of two is newer.
  let newest = 0
  const stamp = () => { newest = Math.max(now(), Number(kv.get('last') ?? 0) + 1, newest + 1); db.attempt(() => kv.set('last', newest)); return newest }

  async function attempt(d: PushDevice, m: Message & { at?: number }): Promise<{ outcome: Outcome; retry?: boolean; wait?: number; why?: string }> {
    const { urgent, ttl = 86_400 } = m, v = vapid()
    if (!v) return { outcome: 'refused', why: 'no valid keys' }
    let res: Awaited<ReturnType<Deps['request']>>
    try {
      res = await request(d.endpoint, {
        method: 'POST', timeoutMs: 10_000, maxBytes: 65_536,
        body: encrypt(payload(m), d),
        headers: {
          Authorization: vapidHeader(v, d.endpoint, sub, now()), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
          TTL: String(ttl), Urgency: urgent ? 'high' : 'normal', Topic: createHash('sha256').update(m.tag).digest('base64url').slice(0, 32),
        },
      })
    } catch (e) {
      const why = (e as Error).message.replace(/https?:\/\/\S+/g, 'another address') // the text may name the endpoint
      return { outcome: 'unreachable', why, retry: !/^(blocked|more than|unsupported|message of)/.test(why) }
    }
    if (res.status >= 200 && res.status < 300) { db.attempt(() => db.pushDelivered(d.id, now())); return { outcome: 'ok' } }
    const why = `HTTP ${res.status}`
    if (res.status === 404 || res.status === 410) {
      db.removePushDevice(d.id)
      log.info(`[push] ${name(d)} is no longer subscribed`)
      return { outcome: 'gone', why }
    }
    const after = res.headers.get('retry-after')?.trim() ?? '', wait = /^\d+$/.test(after) ? Number(after) * 1000 : Math.max(0, Date.parse(after) - now()) || 0
    return res.status === 429 || res.status >= 500 ? { outcome: 'unreachable', retry: true, wait, why } : { outcome: 'refused', why }
  }

  // One job per device and tag, so messages about one node arrive in order and a newer one takes the place of one still waiting.
  const jobs = new Map<string, Job>(), ready: Job[] = []
  let active = 0, stopped = false
  function arm(j: Job, ms: number) {
    j.cancel?.()
    j.cancel = timers.set(() => { j.cancel = undefined; j.queued = true; ready.push(j); pump() }, ms)
  }
  function pump() {
    while (!stopped && active < SENDERS && ready.length) {
      const j = ready.shift()!
      j.queued = false; j.running = true
      active++
      void run(j).catch((e) => { jobs.delete(`${j.device}:${j.msg.tag}`); log.error(`[push] ${(e as Error).message}`) }).finally(() => { active--; pump() })
    }
  }
  async function run(j: Job) {
    const key = `${j.device}:${j.msg.tag}`, d = db.pushDevice(j.device) // read again: it may have been removed, or have new keys
    const r = d && allowed(d.user) ? await attempt(d, j.msg) : { outcome: 'gone' as const }
    j.running = false
    if (stopped) return
    const wait = r.wait ?? 0
    if (r.outcome === 'ok') failing.delete(j.device)
    if (r.outcome === 'gone' || wait > LONGEST_WAIT) jobs.delete(key)
    else if (j.next) { // whatever became of the old message, the new one is due
      j.msg = j.next; j.next = undefined; j.closed = false; j.tries = 0; j.notBefore = now() + wait
      arm(j, wait)
    } else if (r.retry && !j.closed && j.tries < WAITS.length) {
      j.notBefore = now() + wait
      arm(j, Math.max(WAITS[j.tries++], wait))
    } else jobs.delete(key)
    if (d && r.why && r.outcome !== 'gone' && !j.closed && !jobs.has(key)) { failing.set(d.id, { at: now(), why: r.why }); log.warn(`[push] could not notify ${name(d)}: ${r.why}`) }
  }

  // Another message took the place of this one: it must not arrive after it.
  function close(key: string) {
    const j = jobs.get(key)
    if (!j) return
    if (j.running) { j.next = undefined; j.closed = true; return }
    j.cancel?.()
    if (j.queued) ready.splice(ready.indexOf(j), 1)
    jobs.delete(key)
  }

  const failing = new Map<number, { at: number; why: string }>() // devices the last message did not reach, since the server started
  const testedAt = new Map<number, number>()
  return {
    key: () => vapid()?.publicKey ?? null,
    any: () => audience().length > 0,
    // How many devices did not get their last message, and why the latest of them did not. After a day without another one it is old news.
    failing() { const all = audience().flatMap((d) => failing.get(d.id) ?? []).filter((f) => Math.abs(now() - f.at) < 1440 * MINUTE); return { devices: all.length, why: all.sort((a, b) => b.at - a.at)[0]?.why ?? null } },
    // `user` null: auth is off, and everyone sees every device.
    devices: (user: string | null) => db.pushDevices().filter((d) => user === null || d.user === user),
    // `sync`: the page or the worker reports the subscription it has, without anyone asking. That does not bring back a device that was removed in Settings.
    subscribe(user: string | null, label: string, b: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } | null; replaces?: unknown; sync?: unknown } | null): SubscribeResult {
      const issue = endpointIssue(b?.endpoint), { p256dh, auth } = b?.keys ?? {}
      if (issue) return { error: issue, status: 400 }
      if (typeof p256dh !== 'string' || typeof auth !== 'string' || p256dh.length > 100 || auth.length > 30 || !keysValid({ p256dh, auth })) return { error: 'keys must be the p256dh and auth of a push subscription', status: 400 }
      const endpoint = new URL(b!.endpoint as string).href, replaces = endpointIssue(b!.replaces) ? null : new URL(b!.replaces as string).href
      if (b!.sync && [endpoint, replaces].some((x) => x && db.pushRemoved(hash(x)))) return { removed: true }
      const all = db.pushDevices(), known = all.find((d) => d.endpoint === endpoint), old = all.find((d) => d.endpoint === replaces && d !== known), rest = all.filter((d) => d !== known && d !== old)
      if (rest.length >= TOTAL || rest.filter((d) => user === null || d.user === user).length >= MAX_DEVICES) return { error: 'too many devices get notifications; remove one first', status: 409 }
      if (old) db.removePushDevice(old.id)
      db.setPushRemoved(hash(endpoint), false)
      return { id: db.savePushDevice({ endpoint, p256dh, auth, label: label.slice(0, 64), user: user ?? 'anyone', created: known?.created ?? old?.created ?? now() }) }
    },
    remove(user: string | null, id: number): boolean {
      const d = db.pushDevice(id)
      if (!d || (user !== null && d.user !== user)) return false
      db.setPushRemoved(hash(d.endpoint), true)
      db.removePushDevice(id)
      return true
    },
    // Tried once, so the person who asked hears what happened. null: asked again too soon; 'slow': the push service has not answered yet, and may still.
    async test(d: PushDevice): Promise<Outcome | 'slow' | null> {
      if (now() - (testedAt.get(d.id) ?? -Infinity) < TEST_EVERY) return null
      testedAt.set(d.id, now())
      const sent = attempt(d, { title: 'Notifications work', body: 'This is how sitegarden tells you when something goes down.', tag: 'test', urgent: true, ttl: 60, at: stamp() }).then((r) => {
        if (r.outcome === 'ok') failing.delete(d.id)
        if (r.why) log.warn(`[push] the test for ${name(d)} failed: ${r.why}`)
        return r.outcome
      })
      return await soon(sent, patience) ? sent : 'slow'
    },
    // Returns at once; delivery runs on its own and nothing waits for it.
    send(m: Message) {
      const msg = { ...m, at: stamp() }
      for (const { id: device } of audience()) {
        m.close?.forEach((t) => close(`${device}:${t}`))
        const key = `${device}:${msg.tag}`, j = jobs.get(key)
        if (j?.running) j.next = msg
        else if (j) { j.msg = msg; j.tries = 0; if (!j.queued) arm(j, Math.max(0, j.notBefore - now())) }
        else { const fresh: Job = { device, msg, tries: 0, running: false, queued: false, notBefore: 0 }; jobs.set(key, fresh); arm(fresh, 0) }
      }
    },
    stop() { stopped = true; jobs.forEach((j) => j.cancel?.()) },
  }
}
export type Push = ReturnType<typeof createPush>
