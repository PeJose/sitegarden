import fs from 'node:fs'
import path from 'node:path'
import type { Db } from './core/db'
import { log } from './core/log'
import { writeAtomic } from './store'

const RELEASE = 'https://api.github.com/repos/PeJose/sitegarden/releases/latest'
const MINUTE = 60_000, HOUR = 60 * MINUTE
const CHECK_EVERY = 6 * HOUR, RETRY_AFTER = 10 * MINUTE, IMAGE_LAG = 30 * MINUTE, AGENT_SILENT = 5 * MINUTE, STUCK = 40 * MINUTE
const VERSION = /^\d+\.\d+\.\d+$/

export const newer = (a: string, b: string) => {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number)), i = x.findIndex((n, k) => n !== y[k])
  return i >= 0 && x[i] > y[i]
}
const major = (v: string) => v.split('.')[0]

export type UpdateState = 'requested' | 'updating' | 'done' | 'rolledback' | 'nopull' | 'failed'
export interface UpdateInfo { enabled: boolean; current: string; latest: string | null; available: boolean; auto: boolean; agent: boolean; last: { state: UpdateState; version: string; at: number } | null }
interface Deps { db: Db; dir: string; current: string; enabled: boolean; now?: () => number; get?: typeof fetch }

export function createUpdates({ db, dir, current, enabled, now = Date.now, get = fetch }: Deps) {
  const file = (name: string) => path.join(dir, 'update', name)
  const read = (name: string) => { try { return { text: fs.readFileSync(file(name), 'utf8').trim(), at: fs.statSync(file(name)).mtimeMs } } catch { return null } }
  let failedAt = 0

  async function latest(): Promise<string | null> {
    const known = db.cacheGet('update.latest'), version = (known?.value as string | undefined) ?? null
    if (known && now() - known.fetched_at < CHECK_EVERY || now() - failedAt < RETRY_AFTER) return version
    try {
      const res = await get(RELEASE, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'sitegarden' }, signal: AbortSignal.timeout(5000) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const body = await res.json() as { tag_name?: unknown; published_at?: unknown }
      const found = String(body.tag_name).replace(/^v/, '')
      if (!VERSION.test(found)) throw new Error('unexpected release tag')
      if (now() - Date.parse(String(body.published_at)) < IMAGE_LAG) { failedAt = now(); return version }
      db.cacheSet('update.latest', found)
      return found
    } catch (e) {
      failedAt = now()
      log.warn(`[update] could not check for a new version: ${(e as Error).message}`)
      return version
    }
  }
  const settings = db.kv('core')
  const auto = () => settings.get('update.auto') === true
  const agent = () => { const seen = read('agent'); return !!seen && now() - seen.at < AGENT_SILENT }
  function last(): UpdateInfo['last'] {
    const asked = read('request')
    if (asked) return { state: 'requested', version: asked.text, at: asked.at }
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
      const found = enabled ? await latest() : null
      return { enabled, current, latest: found, available: !!found && newer(found, current), auto: auto(), agent: agent(), last: last() }
    },
    async ask(version: unknown): Promise<string | null> {
      if (!enabled) return 'updates are turned off'
      if (!agent()) return 'the updater is not running on the server'
      if (busy()) return 'an update is already under way'
      const known = await latest()
      if (!known || version !== known || !newer(known, current)) return 'no such update'
      request(known)
      return null
    },
    setAuto: (on: boolean) => settings.set('update.auto', on),
    async tick() {
      if (!enabled || !auto() || !agent() || busy()) return
      const found = await latest(), previous = last()
      if (!found || !newer(found, current) || major(found) !== major(current)) return
      if (previous?.state === 'rolledback' && previous.version === found) return
      request(found)
    },
  }
}
