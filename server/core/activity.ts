import type { AuditRow, Db } from './db'

// One time line of what happened, from what is stored anyway: events (and their archive) and the audit log.
export const KINDS = ['status', 'deploys', 'people', 'config'] as const
export type Kind = (typeof KINDS)[number]
export type Entry = { key: string; at: number } & (
  | { kind: 'status'; node: string; status: string; from?: string; check?: string }
  | { kind: 'deploys'; node: string; to: string | null; result: string | null } // null: it started
  | { kind: 'people'; who: string; action: string; target: string; result: string; detail: string | null; times: number }
  | { kind: 'config'; rev: number; source: string }
  | { kind: 'config'; version: string; from: string | null })
export interface Query {
  before?: string // `next` of the page before
  kinds?: readonly Kind[]
  limit?: number
  people: boolean // whether the one who asks may read the audit log
  // Only what these nodes had to do with. sources: where deploys to them come from. named: whether the target of an action is about them.
  only?: { nodes: string[]; sources: { from: string; to: string }[]; named(target: string): boolean }
}

const TYPES: Partial<Record<Kind, string[]>> = { status: ['node.status'], deploys: ['flow.started', 'flow.finished'], config: ['config.applied', 'app.updated'] }
const LAST = Number.MAX_SAFE_INTEGER
interface Row { at: number; source: 'e' | 'a'; id: number; entry(): Entry }
// Newest first. At the same time events come before the audit log, then the later one: every row has its one place, so a cursor neither repeats nor skips any.
const order = (a: Row, b: Row) => b.at - a.at || (a.source === b.source ? b.id - a.id : a.source === 'e' ? -1 : 1)

export function parseCursor(v: string | undefined): { at: number; source: 'e' | 'a'; id: number } | null {
  const m = /^(\d{1,15})\.([ea])(\d{1,15})$/.exec(v ?? '')
  return m && { at: Number(m[1]), source: m[2] as 'e' | 'a', id: Number(m[3]) }
}

export function activity(db: Db, { before, kinds = KINDS, limit = 100, people, only }: Query): { entries: Entry[]; next: string | null } {
  const c = parseCursor(before) ?? { at: LAST, source: 'e', id: LAST }, rows = new Map<string, Row>(), want = limit + 1
  const put = (r: Row) => rows.set(`${r.source}${r.id}`, r)
  for (const kind of new Set(kinds)) for (const type of TYPES[kind] ?? []) {
    const of: ([string, string?] | [])[] = !only ? [[]] : kind === 'config' ? [] : [...only.nodes.map((n): [string] => [n]), ...(kind === 'deploys' ? only.sources.map((s): [string, string] => [s.from, s.to]) : [])]
    for (const x of of) for (const e of db.logged(type, x, c.at, c.source === 'e' ? c.id : 0, want)) put({ at: e.at, source: 'e', id: e.id, entry: () => event(e.id, e.at, type, JSON.parse(e.data)) })
  }
  if (people && kinds.includes('people')) {
    const from = c.source === 'a' ? c.id : LAST, list = only ? db.auditBefore(c.at, from, LAST).filter((r) => only.named(r.target)).slice(0, want) : db.auditBefore(c.at, from, want) // it is short: see LIMITS in audit.ts
    for (const r of list) put({ at: r.at, source: 'a', id: r.id, entry: () => action(r) })
  }
  const all = [...rows.values()].sort(order), page = all.slice(0, limit), last = page.at(-1)
  return { entries: page.map((r) => r.entry()), next: all.length > limit && last ? `${last.at}.${last.source}${last.id}` : null }
}

function event(id: number, at: number, type: string, d: Record<string, any>): Entry {
  const e = { key: `e${id}`, at }
  if (type === 'node.status') return { ...e, kind: 'status', node: d.node, status: d.status, from: d.from, check: d.check }
  if (type === 'config.applied') return { ...e, kind: 'config', rev: d.rev, source: d.source }
  if (type === 'app.updated') return { ...e, kind: 'config', version: d.version, from: d.from ?? null }
  return { ...e, kind: 'deploys', node: d.node, to: d.to ?? null, result: type === 'flow.started' ? null : d.result ?? 'unknown' }
}
const action = ({ id, at, who, action, target, result, detail, times }: AuditRow): Entry => ({ key: `a${id}`, at, kind: 'people', who, action, target, result, detail, times })
