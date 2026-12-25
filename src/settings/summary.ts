import type { Category } from './route'

// The one line each category says about itself in the list. `mark`: something is wrong, or something new waits; the text always says it too.
export interface Line { text: string; mark?: 'bad' | 'new' }
export interface Problem { id: string; text: string }
export type Got<T> = { data: T | null; problem: 'failed' | 'denied' | null; slow?: boolean }

// Where a problem of sitegarden itself (server/health.ts) is dealt with.
export const placeOf = (id: string): Category => (/^(plugin|source):/.test(id) ? 'integrations' : id === 'push' ? 'notifications' : 'advanced')
// Being late passes by itself. Everything else waits for the owner.
export const needsOwner = (p: Problem) => !/^(late$|slow:)/.test(p.id)
const short = (p: Problem) => (p.id.startsWith('source:') ? `${p.id.slice(7)} needs a look` : p.text.split(/[:.](?=\s|$)/)[0])
const wrong = (ps: Problem[]): Line => ({ text: ps.length === 1 ? short(ps[0]) : `${ps.length} things need a look`, mark: 'bad' })
const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
const waiting = (g: Got<unknown>): Line => ({ text: g.problem === 'denied' ? 'Sign in to see this' : g.problem ? 'Could not be loaded' : g.slow ? 'The server is slow to answer' : 'Loading…' })

export interface UpdateLike { enabled: boolean; current: string; latest: string | null; failed: boolean; available: boolean; last: { state: string; version: string } | null }
export function generalLine(update: Got<UpdateLike>, version: string | undefined): Line {
  const u = update.data
  if (!u) return version ? { text: `Version ${version}` } : waiting(update)
  if (u.last?.state === 'requested' || u.last?.state === 'updating') return { text: `Updating to ${u.last.version}` }
  if (u.enabled && u.available) return u.last?.version === u.latest && u.last?.version !== u.current && u.last?.state !== 'done' ? { text: `The update to ${u.latest} failed`, mark: 'bad' } : { text: `${u.latest} is available`, mark: 'new' }
  return { text: u.enabled && !u.failed && u.latest !== null ? `${u.current}, newest` : `Version ${u.current}` }
}

export interface PushLike { blocked: 'blocked' | 'other' | null; keys: boolean; on: boolean; unsure: boolean; busy: boolean; others: number }
export function notificationsLine(push: Got<unknown>, p: PushLike, here: string, problems: Problem[]): Line {
  if (!push.data) return waiting(push)
  if (p.unsure) return { text: `Not sure whether they are on for this ${here}`, mark: 'bad' }
  if (problems.length) return wrong(problems)
  const others = p.others ? `, on for ${many(p.others, 'other device')}` : ''
  return { text: !p.keys ? 'Off: the keys on the server do not work' : p.busy && !p.on && !p.blocked ? 'Loading…' : p.on ? `On for this ${here}${p.others ? ` and ${many(p.others, 'other')}` : ''}` : `${p.blocked === 'blocked' ? 'Blocked on' : p.blocked ? 'Not possible on' : 'Off for'} this ${here}${others}` }
}

export interface InfoLike { plugins: { id: string; status: string }[]; offers: { id: string; on: boolean; secrets: { name: string; state: string }[] }[]; deploys?: unknown[]; readOnly?: boolean; signIn?: { mode: string }; config: { rev: number } | null }
const NAME: Record<string, string> = { github: 'GitHub' }
export function integrationsLine(info: Got<InfoLike>, problems: Problem[]): Line {
  const i = info.data
  if (!i) return waiting(info)
  const failed = i.plugins.filter((p) => p.status === 'failed'), unreadable = i.offers.flatMap((o) => (o.on ? o.secrets.filter((s) => s.state === 'unreadable') : []))
  const all = [...failed.map((p) => ({ id: `plugin:${p.id}`, text: `The plugin ${p.id} did not load` })), ...unreadable.map((s) => ({ id: s.name, text: `${s.name} cannot be read` })), ...problems.filter((p) => !failed.some((f) => p.id === `plugin:${f.id}`))]
  if (all.length) return wrong(all)
  const n = i.deploys?.length ?? 0
  return { text: [...i.offers.map((o) => `${NAME[o.id] ?? o.id} is ${o.on ? 'on' : 'off'}`), ...(n ? [n === 1 ? '1 repo deploys' : `${n} repos deploy`] : [])].join(', ') || many(i.plugins.length, 'plugin') }
}

export function securityLine(tokens: Got<unknown[]>, info: InfoLike | null): Line {
  const n = tokens.data ? (tokens.data.length ? many(tokens.data.length, 'token') : 'No tokens') : waiting(tokens).text
  const text = [info?.readOnly && 'read-only', info?.signIn?.mode === 'off' && 'sign-in is off', tokens.data ? n.toLowerCase() : n].filter(Boolean).join(', ')
  return { text: text[0].toUpperCase() + text.slice(1) }
}

// current: the server is heard now, so having no problem means something.
export function advancedLine(info: Got<InfoLike>, problems: Problem[], current: boolean): Line {
  if (problems.length) return wrong(problems)
  if (!info.data) return waiting(info)
  return { text: !info.data.config ? 'No config yet' : `${current ? 'All well, config' : 'Config'} revision ${info.data.config.rev}` }
}
