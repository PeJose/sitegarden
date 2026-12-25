import fs from 'node:fs'
import path from 'node:path'
import type { Db } from './core/db'
import { log } from './core/log'
import { soon } from './soon'
import { writeAtomic } from './store'

const RELEASE = 'https://github.com/PeJose/sitegarden/releases/latest'
const TOKEN = 'https://ghcr.io/token?scope=repository:pejose/sitegarden:pull'
const MANIFEST = 'https://ghcr.io/v2/pejose/sitegarden/manifests/'
const MINUTE = 60_000
const CHECK_EVERY = 30 * MINUTE, RETRY_AFTER = 10 * MINUTE, BY_HAND = 30_000, AGENT_SILENT = 5 * MINUTE, STUCK = 40 * MINUTE, UNHEARD = 10 * MINUTE /* the updater looks every minute */, AGAIN = 1440 * MINUTE
const VERSION = /^\d+\.\d+\.\d+$/

export const newer = (a: string, b: string) => {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number)), i = x.findIndex((n, k) => n !== y[k])
  return i >= 0 && x[i] > y[i]
}
const major = (v: string) => v.split('.')[0]

export type UpdateState = 'requested' | 'updating' | 'done' | 'rolledback' | 'nopull' | 'failed' | 'unheard'
export interface UpdateInfo { enabled: boolean; current: string; latest: string | null; checkedAt: number | null; failed: boolean; available: boolean; checking: boolean; auto: boolean; agent: boolean; last: { state: UpdateState; version: string; at: number } | null }
interface Deps { db: Db; dir: string; current: string; enabled: boolean; now?: () => number; get?: typeof fetch; patience?: { page: number; button: number } }

export function createUpdates({ db, dir, current, enabled, now = Date.now, get = fetch, patience = { page: 1000, button: 3000 } }: Deps) {
  const file = (name: string) => path.join(dir, 'update', name)
  const read = (name: string) => { try { return { text: fs.readFileSync(file(name), 'utf8').trim(), at: fs.statSync(file(name)).mtimeMs } } catch { return null } }
  let askedAt = 0, failed = false, running: Promise<void> | null = null

  async function hasImage(version: string) {
    const signal = AbortSignal.timeout(5000)
    const { token } = await (await get(TOKEN, { signal })).json() as { token: string }
    const Accept = 'application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json'
    return (await get(MANIFEST + version, { method: 'HEAD', headers: { Authorization: `Bearer ${token}`, Accept }, signal })).ok
  }
  const known = () => db.cacheGet('update.latest')
  async function check() {
    askedAt = now()
    try {
      const res = await get(RELEASE, { redirect: 'manual', signal: AbortSignal.timeout(5000) })
      const found = res.headers.get('location')?.split('/releases/tag/v')[1] ?? ''
      if (!VERSION.test(found)) throw new Error(`no release in the answer (HTTP ${res.status})`)
      if (newer(found, current) && !await hasImage(found)) throw new Error(`the image of ${found} is not published yet`)
      db.cacheSet('update.latest', found)
      failed = false
    } catch (e) {
      failed = true
      log.warn(`[update] could not check for a new version: ${(e as Error).message}`)
    }
  }
  // Whoever asks while a check runs waits for that one, but no longer than `wait`: GitHub may be slow, and what is known already is an answer too.
  async function latest(byHand = false, wait = Infinity): Promise<string | null> {
    const last = known()
    const due = byHand ? now() - Math.max(askedAt, last?.fetched_at ?? 0) >= BY_HAND : failed ? now() - askedAt >= RETRY_AFTER : !last || now() - last.fetched_at >= CHECK_EVERY
    if (running || due) {
      running ??= check().finally(() => { running = null })
      await (wait === Infinity ? running : soon(running, wait))
    }
    return (known()?.value as string | undefined) ?? null
  }
  const settings = db.kv('core')
  const auto = () => settings.get('update.auto') === true
  const agent = () => { const seen = read('agent'); return !!seen && now() - seen.at < AGENT_SILENT }
  // A request that nobody picked up is taken back, so that the updater does not act on it days later. One rename: the updater either has it or it has not.
  function last(): UpdateInfo['last'] {
    const asked = read('request')
    if (asked && now() - asked.at < UNHEARD) return { state: 'requested', version: asked.text, at: asked.at }
    if (asked) try { fs.renameSync(file('request'), file('unheard')) } catch { /* picked up just now */ }
    const lost = read('unheard'), done = reported()
    return lost && lost.at > (done?.at ?? 0) ? { state: 'unheard', version: lost.text, at: lost.at } : done
  }
  function reported(): UpdateInfo['last'] {
    const status = read('status'), [state, version] = status?.text.split(' ') ?? []
    if (!status || !version) return null
    return { state: state === 'updating' && now() - status.at > STUCK ? 'failed' : state as UpdateState, version, at: status.at }
  }
  const busy = () => ['requested', 'updating'].includes(last()?.state ?? '')
  function request(version: string) {
    fs.mkdirSync(path.join(dir, 'update'), { recursive: true })
    writeAtomic(file('request'), `${version}\n`)
    log.info(`[update] ${version} requested`)
  }

  return {
    async info(): Promise<UpdateInfo> {
      const found = enabled ? await latest(false, patience.page) : null
      return { enabled, current, latest: found, checkedAt: known()?.fetched_at ?? null, failed, checking: !!running, available: !!found && newer(found, current), auto: auto(), agent: agent(), last: last() }
    },
    // For the watchtower, from what is known already: the version that waits, and the backup the updater made before the last update.
    waiting: () => { const v = enabled ? known()?.value as string | undefined : undefined; return v && newer(v, current) ? v : null },
    backup: () => { const l = reported(); return l && (l.state === 'done' || l.state === 'rolledback') ? { version: l.version, at: l.at } : null },
    // The button in Settings: asks at most once in 30 s, whoever presses it. Whether the check is over; if not, `info` tells when it is.
    async check() { if (enabled) await latest(true, patience.button); return !running },
    async ask(version: unknown): Promise<string | null> {
      if (!enabled) return 'updates are turned off'
      if (!agent()) return 'the updater is not running on the server'
      if (busy()) return 'an update is already under way'
      const found = await latest(false, patience.button)
      if (!found || version !== found || !newer(found, current)) return 'no such update'
      request(found)
      return null
    },
    setAuto: (on: boolean) => settings.set('update.auto', on),
    async tick() {
      if (!enabled || !auto() || !agent() || busy()) return
      const found = await latest(), previous = last()
      if (!found || !newer(found, current) || major(found) !== major(current)) return
      // What failed, for example for lack of disk space, most likely fails again, and each try may stop the app: by itself only once a day. The button always may.
      if (previous?.version === found && (previous.state === 'rolledback' || (previous.state === 'failed' && Math.abs(now() - previous.at) < AGAIN))) return
      request(found)
    },
  }
}
