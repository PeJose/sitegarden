import type { CheckNode } from '../../server/core/sdk'
import type { Commit, Failing, Pull, Run, RunState } from './types'

// Reading GitHub's answers. Nothing in them is trusted: a row that is not what it should be is left out, a wrong shape throws.
export type Row = Record<string, any>
const REPO = /^(?!\.{1,2}\/)[\w.-]{1,100}\/(?!\.{1,2}$)[\w.-]{1,100}$/
export const isRepo = (v: unknown): v is string => typeof v === 'string' && REPO.test(v)

// One line of plain text: no control characters, no invisible ones that reorder or hide text, at most `max` characters.
export function line(v: unknown, max: number): string {
  const t = [...(typeof v === 'string' ? v.trimStart().slice(0, 1000) : '').split(/[\r\n\u2028\u2029]/)[0].replace(/[\p{Cc}\p{Cf}\p{Co}]/gu, ' ').replace(/\s+/g, ' ').trim()]
  return t.length > max ? `${t.slice(0, max - 1).join('')}…` : t.join('')
}
export const time = (v: unknown) => { const t = typeof v === 'string' ? Date.parse(v) : NaN; return Number.isFinite(t) ? t : 0 }
export const id = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0
export const sha = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{40,64}$/.test(v)
export const rows = (v: unknown, what: string): Row[] => { if (!Array.isArray(v)) throw new Error(`no ${what} in the answer`); return v.filter((x) => x && typeof x === 'object') }

// First parts of github.com addresses that are pages of GitHub, not accounts.
const PAGES = new Set('about account apps blog codespaces collections contact copilot customer-stories dashboard discussions enterprise events explore features issues join login logout marketplace mobile models new nonprofit notifications organizations orgs pricing pulls readme resources search security sessions settings signup site solutions sponsors stars team topics trending users watching'.split(' '))
// The repo of a node: `repo:`, else the one that all of its GitHub links lead to.
export function repoOf(n: CheckNode): string | null {
  if (n.repo !== undefined) return isRepo(n.repo) ? n.repo : null
  const found = new Map((Array.isArray(n.links) ? n.links as { url: string }[] : []).flatMap(({ url }) => {
    const r = /^https:\/\/github\.com\/([^/?#]+\/[^/?#]+)/i.exec(url)?.[1].replace(/\.git$/, '')
    return isRepo(r) && !PAGES.has(r.split('/')[0].toLowerCase()) ? [[r.toLowerCase(), r]] : []
  }))
  return found.size === 1 ? [...found.values()][0] : null
}

const FAILED = ['failure', 'timed_out', 'startup_failure'], PASSED = ['success', 'neutral']
export const state = (r: Row): RunState => r.status === 'completed'
  ? FAILED.includes(r.conclusion) ? 'failed' : PASSED.includes(r.conclusion) ? 'passed' : r.conclusion === 'skipped' ? 'skipped' : r.conclusion === 'action_required' ? 'waiting' : 'cancelled'
  : r.status === 'in_progress' ? 'running' : 'waiting'
// Started by the branch itself. A pull request from a fork whose branch has the same name is in the list too, and so are Dependabot's own jobs.
const STARTED_BY = ['push', 'schedule', 'workflow_dispatch', 'repository_dispatch', 'workflow_run', 'dynamic']
export const counts = (r: Row) => STARTED_BY.includes(r.event) && !(typeof r.path === 'string' && r.path.startsWith('dynamic/dependabot'))
  && (!r.head_repository || !r.repository || r.head_repository.id === r.repository.id)

// Newest first. `oldest`: how far back the answer reaches; null when it holds every run there is. `last`: the newest run, whether it counts or not.
export function readRuns(json: any): { runs: Run[]; oldest: number | null; last: number; repo?: string } {
  const all = rows(json?.workflow_runs, 'runs')
  const runs = all.filter((r) => id(r.id) && id(r.workflow_id) && counts(r)).map((r): Run => {
    const s = state(r), began = time(r.run_started_at) || time(r.created_at), ended = time(r.updated_at)
    return {
      id: r.id, workflow: r.workflow_id, name: line(r.name, 60) || 'workflow', title: line(r.head_commit?.message, 120) || line(r.display_title, 120), sha: sha(r.head_sha) ? r.head_sha.slice(0, 7) : '',
      who: line(r.triggering_actor?.login ?? r.actor?.login, 40), state: s, at: began, ms: (s === 'passed' || s === 'failed') && ended >= began && began ? ended - began : null,
    }
  }).sort((a, b) => b.id - a.id)
  const full = typeof json.total_count === 'number' && json.total_count <= all.length
  const ids = all.map((r) => r.id).filter(id)
  return { runs, oldest: full || !all.length ? null : Math.min(...ids), last: Math.max(0, ...ids), repo: isRepo(all[0]?.repository?.full_name) ? all[0].repository.full_name : undefined }
}

// Which workflows fail: per workflow the newest run with a verdict. A failure known from before stands until a newer run has one,
// also when it left the list or is being run again; it goes when its run was deleted.
export function failing(runs: Run[], oldest: number | null, before: Failing[]): Failing[] {
  const verdict = new Map<number, Failing | null>()
  for (const r of runs) if ((r.state === 'passed' || r.state === 'failed') && !verdict.has(r.workflow)) verdict.set(r.workflow, r.state === 'failed' ? { workflow: r.workflow, name: r.name, run: r.id, at: r.at } : null)
  for (const f of before) {
    const run = runs.find((r) => r.id === f.run), newer = runs.some((r) => r.workflow === f.workflow && r.id > f.run && (r.state === 'passed' || r.state === 'failed'))
    if (newer || run?.state === 'passed' || run?.state === 'failed') continue
    if (run || (oldest !== null && f.run < oldest)) verdict.set(f.workflow, f)
  }
  return [...verdict.values()].filter((x) => x !== null).sort((a, b) => a.name.localeCompare(b.name) || a.workflow - b.workflow)
}

// Workflows whose old failures no longer mean anything: disabled, or gone from a list that is complete.
export function readInactive(json: any, asked: number[]): number[] {
  const all = rows(json?.workflows, 'workflows'), whole = typeof json.total_count === 'number' && json.total_count <= all.length
  return asked.filter((w) => { const f = all.find((x) => x.id === w); return f ? f.state !== 'active' : whole })
}
export const readCommits = (json: unknown): Commit[] => rows(json, 'commits').filter((c) => sha(c.sha)).slice(0, 5).map((c) => ({ sha: c.sha, title: line(c.commit?.message, 120), who: line(c.author?.login ?? c.commit?.author?.name, 40), at: time(c.commit?.committer?.date ?? c.commit?.author?.date) }))
export const readPulls = (json: unknown): Pull[] => rows(json, 'pull requests').filter((p) => id(p.number)).slice(0, 10).map((p) => ({ number: p.number, title: line(p.title, 120), who: line(p.user?.login, 40), draft: p.draft === true, at: time(p.created_at) }))
