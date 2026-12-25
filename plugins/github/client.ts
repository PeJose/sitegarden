import type { CheckNode, CheckResult, PluginContext } from '../../server/core/sdk'
import { failing, isRepo, readCommits, readInactive, readPulls, readRuns } from './read'
import type { Commit, Details, Failing, Pull, Run } from './types'

const SECOND = 1000, MIN = 60 * SECOND, HOUR = 60 * MIN, DAY = 24 * HOUR
const COST = 3.5 // requests per look, at least: runs, commits, pull requests, and now and then the repo or its workflows. With old failures it can be twice that, so it is counted
const RUNS = 20, MANY = 100, SHOWN = 10 // runs asked for each time (one takes about 14 KB), when that does not reach what is known, and kept for the details
const AGAIN = 15 * SECOND // "Check now" asks GitHub at most this often

type Part = 'info' | 'runs' | 'commits' | 'pulls' | 'many' | 'run' | 'workflows'
const TAGGED = ['info', 'runs', 'commits', 'pulls', 'deploys'] // asked again and again with the same address
const NEEDS: Record<Part, string> = { info: 'Metadata', runs: 'Actions', many: 'Actions', run: 'Actions', workflows: 'Actions', commits: 'Contents', pulls: 'Pull requests' }
type Kind = 'offline' | 'garbled' | 'limit' | 'token' | 'missing' | 'denied'
export interface Problem { kind: Kind; text: string }
export class Trouble extends Error { kind: Kind; status: number; constructor(kind: Kind, text: string, status = 0) { super(text); this.kind = kind; this.status = status } }
const GARBLED = 'GitHub sent an answer that could not be read.'
const BAD_TOKEN = 'GitHub refused the token. It may have expired or been copied incompletely: make a new one and put it in GITHUB_READ.'

// What is known about one repo. Kept in the plugin's cache, so a restart asks GitHub nothing it already knows.
interface Repo {
  name: string // as GitHub calls it; the configured name until it said so
  branch: string | null
  infoAt: number
  at: number // the last complete look
  tags: Partial<Record<Part, string>>
  runs: Run[] | null // null: not known
  last: number // the newest run seen
  gap: boolean // the last list did not reach back to it
  partial: boolean // there are older runs that were never seen
  failing: Failing[]
  idle: { of: string; at: number; workflows: number[] } // which of the failing workflows are disabled or gone
  commits: Commit[] | null
  pulls: Pull[] | null
  morePulls: boolean
  problem: Problem | null
}
const empty = () => ({ tags: {}, runs: null, last: 0, gap: false, partial: false, failing: [], idle: { of: '', at: 0, workflows: [] }, commits: null, pulls: null, morePulls: false })
const blank = (name: string): Repo => ({ name, branch: null, infoAt: 0, at: 0, problem: null, ...empty() })
// The deploy workflow has a check of its own, which tells about its failures: they are not told twice.
type Told = { workflow: number | null; ref: string } | undefined
const whole = (v: string | null) => (v !== null && /^\d{1,15}$/.test(v.trim()) ? Number(v) : null)

export function createGithub(ctx: Pick<PluginContext, 'http' | 'secret' | 'store'>, now: () => number = Date.now) {
  const repos = new Map<string, Repo>(), tried = new Map<string, number>(), seen = new Map<string, number>(), told = new Map<string, string>()
  const cost = new Map<string, number>() // requests per look, where it is not COST
  // One queue and one limit for all repos. While `hold` lasts nothing is asked on a timer, and when it is `hard` not by hand either.
  let queue: Promise<unknown> = Promise.resolve()
  let paid = 0, limit: number | null = null, failures = 0, failedAt = 0, hold: { until: number; hard: boolean; problem: Problem | null } = { until: 0, hard: false, problem: null }

  const token = () => ctx.secret('GITHUB_READ')
  const keyOf = (repo: string) => `repo:${repo.toLowerCase()}`
  function get(repo: string): Repo {
    const k = keyOf(repo)
    let r = repos.get(k)
    if (!r) repos.set(k, (r = { ...blank(repo), ...(ctx.store.cache.get(k)?.value as Partial<Repo> | undefined) }))
    return r
  }
  const usedUp = (): Problem => ({ kind: 'limit', text: `GitHub's request limit is used up.${token() === 'set' ? '' : ' A token raises it from 60 requests an hour to 5000.'}` })

  // How long a repo rests between two looks: long enough for all of them to share the limit of an hour.
  function rest() {
    seen.forEach((t, k) => { if (now() - t > HOUR) seen.delete(k) }) // no longer on the map
    const authed = token() === 'set'
    return Math.max(authed ? 2 * MIN : 10 * MIN, ([...seen.keys()].reduce((n, k) => n + (cost.get(k) ?? COST), 0) * HOUR) / ((limit ?? (authed ? 5000 : 60)) * 0.6))
  }

  // Every answer says what is left of the limit. The last part of it is kept for "Check now".
  function account(h: Headers, status: number, body: string) {
    const max = whole(h.get('x-ratelimit-limit')), left = whole(h.get('x-ratelimit-remaining')), reset = whole(h.get('x-ratelimit-reset')), after = h.get('retry-after')
    if (max) limit = max
    const date = Date.parse(h.get('date') ?? ''), theirs = Number.isFinite(date) ? date : now() // times in the answer are by GitHub's clock, ours may be off
    const renewed = now() + (reset === null ? HOUR : Math.min(Math.max(reset * SECOND - theirs, 5 * SECOND), 65 * MIN))
    if (status === 429 || (status === 403 && (left === 0 || after !== null || /rate limit/i.test(body)))) {
      const wait = whole(after) !== null ? whole(after)! * SECOND : after !== null ? Date.parse(after) - theirs : NaN
      const until = Number.isFinite(wait) ? now() + Math.min(Math.max(wait, 5 * SECOND), DAY) : Math.max(left === 0 ? renewed : 0, now() + Math.min(MIN * 2 ** failures++, HOUR)) // longer each time, should the reset make no sense
      hold = { until, hard: true, problem: usedUp() }
      throw new Trouble('limit', hold.problem!.text)
    }
    if (left !== null && max && left <= Math.max(10, max / 10)) hold = { until: renewed, hard: left === 0, problem: left === 0 ? usedUp() : null }
    else if (status < 400) hold = { until: 0, hard: false, problem: null }
  }

  // One request; `read` gets the answer unless GitHub says it is still the last one.
  async function ask(r: { tags: Partial<Record<string, string>> }, part: string, path: string, read: (json: any, more: boolean) => void) {
    const tag = r.tags[part], headers: Record<string, string> = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'sitegarden' }
    if (token() === 'set') headers.Authorization = 'Bearer ${secret:GITHUB_READ}'
    if (tag) headers['If-None-Match'] = tag
    let status: number, h: Headers, body: string
    try { const res = await ctx.http(`https://api.github.com${path}`, { headers, ...(part === 'many' && { timeoutMs: 30 * SECOND }) }); status = res.status; h = res.headers; body = await res.text() } catch { throw new Trouble('offline', 'GitHub does not answer.') }
    if (status !== 304 || token() !== 'set') paid++ // "nothing new" is free with a token
    account(h, status, body)
    if (status === 304) return
    if (status === 401) {
      hold = { until: now() + 15 * MIN, hard: false, problem: { kind: 'token', text: BAD_TOKEN } } // GitHub locks out who keeps trying
      throw new Trouble('token', BAD_TOKEN)
    }
    if (status === 409 && part === 'commits') return read([], false) // a repo without a commit
    if ([403, 404, 410, 451].includes(status)) throw new Trouble(part === 'info' && status === 404 ? 'missing' : 'denied', '', status)
    if (status !== 200) throw new Trouble('offline', `GitHub has a problem (it answered ${status}).`)
    try { read(JSON.parse(body), /rel="next"/.test(h.get('link') ?? '')) } catch { throw new Trouble('garbled', GARBLED) }
    const etag = h.get('etag')
    if (etag && etag.length < 200 && TAGGED.includes(part)) r.tags[part] = etag // only now: a tag of an answer that was not understood would keep it away for good
    else delete r.tags[part]
  }

  // Asks GitHub about one repo.
  async function look(repo: string, r: Repo) {
    const denied = new Set<string>()
    const may = async (part: Part, path: string, read: (json: any, more: boolean) => void, lost: () => void) => {
      try { await ask(r, part, path, read) } catch (e) {
        if (!(e instanceof Trouble) || e.kind !== 'denied') throw e
        denied.add(NEEDS[part]); delete r.tags[part]; lost()
      }
    }
    if (!r.branch || now() - r.infoAt > DAY || r.problem?.kind === 'missing' || r.problem?.kind === 'denied') {
      await ask(r, 'info', `/repos/${repo}`, (j) => {
        if (!isRepo(j?.full_name) || typeof j.default_branch !== 'string' || !j.default_branch || j.default_branch.length > 255) throw new Error(GARBLED)
        if (j.default_branch !== r.branch) Object.assign(r, empty(), { branch: j.default_branch })
        r.name = j.full_name
      }).catch((e) => {
        if (e instanceof Trouble && e.kind === 'denied') e.message = `GitHub does not let ${token() === 'set' ? 'this token' : 'us'} read ${repo}.`
        if (e instanceof Trouble && e.kind === 'missing') e.message = token() === 'set' ? `GitHub finds no repo ${repo} with this token. Check the name, and that the token includes this repo.`
          : `GitHub finds no public repo ${repo}. Check the name. A private repo needs a token in GITHUB_READ${token() === 'unreadable' ? ', and the app cannot read the file in GITHUB_READ_FILE' : ''}.`
        throw e
      })
      r.infoAt = now()
    }
    const at = `/repos/${r.name}`, branch = encodeURIComponent(r.branch!)
    const list = (part: 'runs' | 'many') => may(part, `${at}/actions/runs?branch=${branch}&per_page=${part === 'runs' ? RUNS : MANY}&exclude_pull_requests=true`, (j) => {
      const { runs, oldest, last, repo: name } = readRuns(j)
      if (name && name !== r.name) r.infoAt = 0 // renamed since: ask about the repo next time
      r.gap = oldest !== null && oldest > r.last
      if (r.gap && part === 'runs') return
      r.failing = failing(runs, oldest, r.failing)
      // Of the runs that left the list only the finished ones are kept: nobody would tell how the others ended.
      r.runs = [...runs, ...(oldest === null ? [] : r.runs ?? []).filter((x) => x.id < oldest! && x.state !== 'running' && x.state !== 'waiting')].slice(0, SHOWN)
      r.partial = oldest !== null && (r.gap || r.partial)
      r.last = last
      r.gap = false // once is enough
    }, () => Object.assign(r, { runs: null, last: 0, gap: false, partial: false, failing: [] }))
    if (r.runs && !r.gap) await list('runs')
    if (r.gap || (!r.runs && !denied.size)) await list('many')
    const of = () => r.failing.map((f) => f.run).join()
    if (r.failing.length && (r.idle.of !== of() || now() - r.idle.at > HOUR)) {
      const suspects = r.failing.map((f) => f.workflow)
      let workflows: number[] = []
      await may('workflows', `${at}/actions/workflows?per_page=100`, (j) => { workflows = readInactive(j, suspects) }, () => {})
      // A failure that is no longer in the list: was its run deleted, or passed when it was run again? Three of them an hour, in turn.
      const old = r.failing.filter((f) => !workflows.includes(f.workflow) && !r.runs?.some((x) => x.id === f.run)), from = old.length > 3 ? Math.floor(now() / HOUR) * 3 % old.length : 0
      for (const f of [...old.slice(from), ...old.slice(0, from)].slice(0, 3)) {
        let over = false
        await ask(r, 'run', `${at}/actions/runs/${f.run}`, (j) => { over = readRuns({ workflow_runs: [j] }).runs[0]?.state === 'passed' }).catch((e) => {
          if (!(e instanceof Trouble) || e.kind !== 'denied') throw e
          if (e.status === 404) over = r.partial = true // what came before it is not known
        })
        if (over) r.failing = r.failing.filter((x) => x !== f)
      }
      r.idle = { of: of(), at: now(), workflows }
    }
    await may('commits', `${at}/commits?sha=${branch}&per_page=5`, (j) => { r.commits = readCommits(j) }, () => { r.commits = null })
    await may('pulls', `${at}/pulls?state=open&per_page=10`, (j, more) => { r.pulls = readPulls(j); r.morePulls = more }, () => { r.pulls = null; r.morePulls = false })
    r.at = now()
    r.problem = denied.size ? { kind: 'denied', text: `GitHub does not let ${token() === 'set' ? 'this token' : 'us'} read everything here. Missing permission: ${[...denied].join(', ')} (read-only).` } : null
    failures = failedAt = 0
  }

  // Looks when it is time to, or when somebody asks. Says whether it did.
  async function visit(repo: string, r: Repo, asked: boolean): Promise<boolean> {
    const k = keyOf(repo), last = tried.get(k)
    const ours = r.problem && r.problem.kind !== 'limit' && r.problem.kind !== 'offline' // a restart may have brought what was missing
    const due = asked ? now() - (last ?? -DAY) >= AGAIN : now() - Math.max(last ?? 0, r.at) >= rest() * 0.85 || (last === undefined && (!!ours || !r.at))
    if (!due) return false
    if (now() < hold.until && (hold.hard || !asked || now() - failedAt < AGAIN)) { // "Check everything" does not wait for a dead line once per repo
      r.problem = hold.problem ?? r.problem ?? (r.at ? null : usedUp())
      return false
    }
    const before = paid
    tried.set(k, now())
    try { await look(repo, r) } catch (e) {
      const { kind, message: text } = e instanceof Trouble ? e : new Trouble('garbled', GARBLED)
      r.problem = { kind, text }
      if (kind === 'offline') failedAt = now()
      if (kind === 'offline') hold = { until: now() + Math.min(MIN * 2 ** failures++, 15 * MIN), hard: false, problem: r.problem }
      if (kind === 'missing') Object.assign(r, empty(), { branch: null, name: repo })
    }
    cost.set(k, Math.max(COST, ((cost.get(k) ?? COST) + paid - before) / 2))
    return true
  }

  const broken = (r: Repo, but: Told) => r.failing.filter((f) => !r.idle.workflows.includes(f.workflow) && !(f.workflow === but?.workflow && r.branch === but.ref))
  function status(r: Repo, but: Told): CheckResult {
    const p = r.problem, on = `on ${r.branch}`
    if (p && (p.kind === 'token' || p.kind === 'missing' || (p.kind === 'denied' && !r.runs))) return { status: 'unknown', detail: p.text }
    if (!r.at || !r.runs || now() - r.at > DAY) return { status: 'unknown', detail: p?.text ?? 'GitHub has not been asked yet.' }
    const bad = broken(r, but)
    if (bad.length) return { status: 'degraded', detail: `CI failed ${on}: ${bad.slice(0, 3).map((f) => f.name).join(', ')}${bad.length > 3 ? ` and ${bad.length - 3} more` : ''}` }
    return { status: 'ok', detail: r.partial ? `no failed CI run among the latest ${on}` : !r.runs.length ? `no CI runs ${on}` : r.runs.some((x) => x.state === 'passed') ? `CI passed ${on}` : `no finished CI run ${on}` }
  }
  const facts = (repo: string, r: Repo, but: Told) => ({
    repo: r.name, renamed: r.name.toLowerCase() !== repo.toLowerCase(), branch: r.branch, failing: broken(r, but), runs: r.runs, partial: r.partial, commits: r.commits, pulls: r.pulls, morePulls: r.morePulls,
    problem: r.problem?.text ?? (token() === 'unreadable' ? 'The app cannot read the file in GITHUB_READ_FILE, so it asks GitHub without a token.' : null),
  })

  return {
    // A repo that is on the map: it gets its share of the limit before it is looked at.
    expect: (repo: string) => void seen.set(keyOf(repo), now()),
    // For the scheduler: nothing when there was no reason to look, `same` when GitHub had nothing new.
    async check(node: CheckNode, repo: string, asked: boolean, pinned: () => Told = () => undefined): Promise<CheckResult | undefined> {
      const r = get(repo), k = keyOf(repo), all = () => JSON.stringify([status(r, pinned()), facts(repo, r, pinned())]), before = told.get(node.id) ?? all(), stored = JSON.stringify(r), first = !told.has(node.id)
      seen.set(k, now())
      const turn = queue.then(() => visit(repo, r, asked))
      queue = turn.catch(() => {})
      const looked = await turn, after = all()
      if (JSON.stringify(r) !== stored) try { ctx.store.cache.set(k, r) } catch { /* a full disk; it is asked for again after a restart */ }
      told.set(node.id, after)
      if (asked || before !== after) return status(r, pinned())
      return looked || first ? { ...status(r, pinned()), same: true } : undefined
    },
    details(repo: string, but?: Told): Details {
      const r = get(repo), waits = r.problem?.kind === 'limit' || r.problem?.kind === 'offline'
      return { ...facts(repo, r, but), at: r.at || null, retryAt: waits && now() < hold.until ? hold.until : null }
    },
    // Why GitHub cannot be asked at all, until an answer comes again. What it says about one repo is not here.
    problem: () => hold.problem?.text ?? null,
    // For deploy.ts: the same queue, limit and read token. `expect`: one more request each time, so that it is part of the share.
    shared: {
      expect(k: string) { seen.set(k, now()); cost.set(k, 1) },
      queued<T>(f: () => Promise<T>): Promise<T> { const turn = queue.then(f); queue = turn.catch(() => {}); return turn },
      read: ask, rest, token,
      held: (asked: boolean) => now() < hold.until && (hold.hard || !asked) ? hold.problem ?? usedUp() : null,
    },
  }
}
