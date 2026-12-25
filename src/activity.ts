import type { Status, Words } from './mock/types'

// What `GET /api/activity` sends (server/core/activity.ts), and how the list tells it.
export type Kind = 'status' | 'deploys' | 'people' | 'config'
export interface StatusEntry { key: string; at: number; kind: 'status'; node: string; status: Status; from?: Status; check?: string }
export interface DeployEntry { key: string; at: number; kind: 'deploys'; node: string; to: string | null; result: string | null }
export interface PersonEntry { key: string; at: number; kind: 'people'; who: string; action: string; target: string; result: 'asked' | 'done' | 'refused' | 'failed' | 'unknown'; detail: string | null; times: number }
export interface ConfigEntry { key: string; at: number; kind: 'config'; rev?: number; source?: string; version?: string; from?: string | null }
export type Entry = StatusEntry | DeployEntry | PersonEntry | ConfigEntry
export interface Page { entries: Entry[]; next: string | null; people: boolean; readOnly: boolean }

// A line of the list. flaps: the changes of a node that went back and forth, told as one. to: every site of one deploy. rev: the config revision that came of what somebody did.
export interface Line { key: string; at: number; e: Entry; flaps?: StatusEntry[]; to?: string[]; rev?: number }

const FLAP_GAP = 3_600_000, FLAPS = 4 // changes of one node closer together than this belong together; two rounds down and back are still told one by one
const SAME = 2000 // a deploy along several paths starts and ends on all of them at once
const APPLIED = 15_000 // a revision is stored while the action that made it runs

export function lines(entries: Entry[]): Line[] {
  const runs = new Map<string, StatusEntry[][]>()
  for (const e of entries) if (e.kind === 'status') {
    const mine = runs.get(e.node) ?? [], last = mine.at(-1)
    if (last && last.at(-1)!.at - e.at <= FLAP_GAP) last.push(e)
    else mine.push([e])
    runs.set(e.node, mine)
  }
  const flapping = new Map([...runs.values()].flat().filter((r) => r.length >= FLAPS).flatMap((r) => r.map((e, i) => [e.key, i ? null : r] as const)))
  const out: Line[] = []
  for (const e of entries) {
    const line: Line = { key: e.key, at: e.at, e }
    if (e.kind === 'status') {
      const run = flapping.get(e.key)
      if (run === null) continue // told where its newest one is
      if (run) { line.flaps = run; line.key = `flaps:${run.at(-1)!.key}` }
    } else if (e.kind === 'deploys') {
      const same = out.findLast((l) => l.at - e.at < SAME && l.e.kind === 'deploys' && l.e.node === e.node && l.e.result === e.result && e.to !== null && !l.to!.includes(e.to))
      if (same) { same.to!.unshift(e.to!); continue }
      line.to = e.to ? [e.to] : []
    } else if (e.kind === 'people' && e.result === 'done') {
      const i = out.findLastIndex((l) => l.e.kind === 'config' && l.e.rev !== undefined && l.at - e.at < APPLIED && l.at >= e.at)
      if (i >= 0 && MAKES.includes(e.action)) { line.rev = (out[i].e as ConfigEntry).rev; out.splice(i, 1) }
    }
    out.push(line)
  }
  return out
}

const MAKES = ['config.apply', 'plugin', 'estate.plant', 'estate.remove', 'deploy-setup'] // actions that store a config revision
const WHAT: Record<string, string> = {
  deploy: 'Deploy', rerun: 'Run failed jobs again', cancel: 'Cancel a deploy', 'deploy-setup': 'Choose the deploy workflow', 'token.create': 'Create an API token', 'token.revoke': 'Revoke an API token',
  update: 'Update', 'update.auto': 'Automatic updates', 'config.apply': 'Change the config', plugin: 'Plugin', 'estate.plant': 'Plant an estate', 'estate.remove': 'Remove an estate', 'map.arrange': 'Arrange the map',
}
export const RESULT = { asked: 'no result noted', done: 'done', refused: 'refused', failed: 'failed', unknown: 'result not known' }
export const doing = (action: string, target: string) => `${WHAT[action] ?? 'Something else'}${target && `: ${target}`}`
const SOURCE: Record<string, string> = { gui: 'changed in the app', cli: 'applied with sg' }

export type Mark = 'ok' | 'bad' | 'run' | ''
export interface Told { mark: Mark; title: string; more: string[]; node?: string; odd?: boolean }
interface Names { name: (id: string) => string; words: Words; own: (id: string) => boolean } // own: the checks of the node have words of their own, so "slow" would be wrong

// `said`: the words of a check ("Deploy failed"), which make no sentence with the name.
const became = (e: StatusEntry, { words, own }: Names): { mark: Mark; text: string; said?: boolean } =>
  e.status === 'down' ? { mark: 'bad', text: 'went down' }
    : e.status === 'degraded' ? { mark: 'run', ...(e.check && words[e.check]?.degraded ? { text: words[e.check].degraded!, said: true } : { text: own(e.node) ? 'needs a look' : 'is slow' }) }
      : e.status === 'ok' ? { mark: 'ok', text: e.from === 'down' ? 'is back up' : 'is fine again' }
        : { mark: '', text: e.status === 'paused' ? 'is paused' : 'gives no news' }

// One line in plain words. Every name in it is shown as text.
export function tell({ e, flaps, to, rev }: Line, n: Names): Told {
  if (e.kind === 'status') {
    const now = became(e, n)
    if (!flaps) return { mark: now.mark, title: `${n.name(e.node)}${now.said ? ':' : ''} ${now.text}`, more: [], node: e.node }
    const downs = flaps.filter((f) => f.status === 'down').length, bad = downs || flaps.filter((f) => f.status === 'degraded').length
    return { mark: now.mark, title: `${n.name(e.node)} ${downs ? 'went down' : 'had trouble'} ${bad} times`, more: [e.status === 'down' ? 'it is down now' : `now${now.said ? ':' : ' it'} ${now.text}`], node: e.node }
  }
  if (e.kind === 'deploys') {
    const way = [n.name(e.node), ...(to?.length ? [to.map(n.name).join(', ')] : [])].join(' → ')
    const [mark, what]: [Mark, string] = e.result === null ? ['run', 'Deploy started'] : e.result === 'ok' ? ['ok', 'Deployed'] : e.result === 'failed' ? ['bad', 'Deploy failed'] : ['', e.result === 'cancelled' ? 'Deploy cancelled' : 'Deploy ended, how is not known']
    return { mark, title: `${what}: ${way}`, more: [], node: e.node }
  }
  if (e.kind === 'people') return { mark: '', title: doing(e.action, e.target), more: [e.who, ...(e.result === 'done' ? [] : [RESULT[e.result]]), ...(rev ? [`config revision ${rev}`] : []), ...(e.times > 1 ? [`${e.times} times`] : []), ...(e.detail && e.result !== 'done' ? [e.detail] : [])], odd: e.result !== 'done', node: e.target }
  if (e.version) return { mark: '', title: `sitegarden is now ${e.version}`, more: e.from ? [`before it was ${e.from}`] : [] }
  return { mark: '', title: `Config revision ${e.rev}`, more: SOURCE[e.source ?? ''] ? [SOURCE[e.source!]] : [] }
}
export const changes = (flaps: StatusEntry[], n: Names) => flaps.map((e) => ({ key: e.key, at: e.at, ...became(e, n) }))

// Adds what came at the top, or, when so much came that the first page does not reach what is known, starts over from it. A refused attempt that is repeated moves up, so an entry may come again.
export function join(fresh: Page, known: Entry[], next: string | null): { entries: Entry[]; next: string | null } {
  const keys = new Set(fresh.entries.map((e) => e.key))
  if (fresh.next && !known.some((e) => keys.has(e.key))) return { entries: fresh.entries, next: fresh.next }
  return { entries: [...fresh.entries, ...known.filter((e) => !keys.has(e.key))], next: known.length ? next : fresh.next }
}
