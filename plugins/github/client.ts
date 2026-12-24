import type { CheckNode, CheckResult, PluginContext } from '../../server/core/sdk'
import { failing, isRepo, readCommits, readInactive, readPulls, readRuns } from './read'
import type { Commit, Details, Failing, Pull, Run } from './types'

const SECOND = 1000, MIN = 60 * SECOND, HOUR = 60 * MIN, DAY = 24 * HOUR
const COST = 3.5 // requests per look: runs, commits, pull requests, and now and then the repo or its workflows
const RUNS = 20, SHOWN = 10 // runs asked for (half a page: one takes about 14 KB) and kept for the details
const AGAIN = 15 * SECOND // "Check now" asks GitHub at most this often

type Part = 'info' | 'runs' | 'commits' | 'pulls' | 'workflows'
const NEEDS: Record<Part, string> = { info: 'Metadata', runs: 'Actions', workflows: 'Actions', commits: 'Contents', pulls: 'Pull requests' }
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
  failing: Failing[]
  idle: { of: string; at: number; workflows: number[] } // which of the failing workflows are disabled or gone
  commits: Commit[] | null
  pulls: Pull[] | null
  morePulls: boolean
  problem: Problem | null
}
const empty = () => ({ tags: {}, runs: null, failing: [], idle: { of: '', at: 0, workflows: [] }, commits: null, pulls: null, morePulls: false })
const blank = (name: string): Repo => ({ name, branch: null, infoAt: 0, at: 0, problem: null, ...empty() })
// The deploy workflow has a check of its own, which tells about its failures: they are not told twice.
type Told = { workflow: number | null; ref: string } | undefined
const whole = (v: string | null) => (v !== null && /^\d{1,15}$/.test(v.trim()) ? Number(v) : null)

export function createGithub(ctx: Pick<PluginContext, 'http' | 'secret' | 'store'>, now: () => number = Date.now) {
  const repos = new Map<string, Repo>(), tried = new Map<string, number>(), seen = new Map<string, number>(), told = new Map<string, string>()
  // One queue and one limit for all repos. While `hold` lasts nothing is asked on a timer, and when it is `hard` not by hand either.
  let queue: Promise<unknown> = Promise.resolve()
  let limit: number | null = null, failures = 0, hold: { until: number; hard: boolean; problem: Problem | null } = { until: 0, hard: false, problem: null }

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
    seen.forEach((t, k) => { if (now() - t > 15 * MIN) seen.delete(k) }) // no longer on the map
    const authed = token() === 'set'
    return Math.max(authed ? 2 * MIN : 10 * MIN, (seen.size * COST * HOUR) / ((limit ?? (authed ? 5000 : 60)) * 0.6))
  }

  // Every answer says what is left of the limit. The last part of it is kept for "Check now".
  function account(h: Headers, status: number, body: string) {
    const max = whole(h.get('x-ratelimit-limit')), left = whole(h.get('x-ratelimit-remaining')), reset = whole(h.get('x-ratelimit-reset')), after = h.get('retry-after')
    if (max) limit = max
    const renewed = reset === null ? now() + HOUR : Math.min(Math.max(reset * SECOND, now() + 5 * SECOND), now() + 65 * MIN) // our clock may be off
    if (status === 429 || (status === 403 && (left === 0 || after !== null || /rate limit/i.test(body)))) {
      const wait = whole(after) !== null ? whole(after)! * SECOND : after !== null ? Date.parse(after) - now() : NaN
      const until = Number.isFinite(wait) ? now() + Math.min(Math.max(wait, 5 * SECOND), DAY) : left === 0 ? renewed : now() + Math.min(MIN * 2 ** failures++, HOUR)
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
    try { const res = await ctx.http(`https://api.github.com${path}`, { headers }); status = res.status; h = res.headers; body = await res.text() } catch { throw new Trouble('offline', 'GitHub does not answer.') }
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
    if (etag && etag.length < 200) r.tags[part] = etag // only now: a tag of an answer that was not understood would keep it away for good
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
    await may('runs', `${at}/actions/runs?branch=${branch}&per_page=${RUNS}&exclude_pull_requests=true`, (j) => {
      const { runs, oldest, repo: name } = readRuns(j)
      r.failing = failing(runs, oldest, r.failing)
      r.runs = runs.slice(0, SHOWN)
      if (name && name !== r.name) r.infoAt = 0 // renamed since: ask about the repo next time
    }, () => { r.runs = null; r.failing = [] })
    const suspects = r.failing.map((f) => f.workflow), of = r.failing.map((f) => f.run).join()
    if (suspects.length && (r.idle.of !== of || now() - r.idle.at > HOUR)) {
      let workflows: number[] = []
      await may('workflows', `${at}/actions/workflows?per_page=100`, (j) => { workflows = readInactive(j, suspects) }, () => {})
      delete r.tags.workflows // the answer depends on what was asked about
      r.idle = { of, at: now(), workflows }
    }
    await may('commits', `${at}/commits?sha=${branch}&per_page=5`, (j) => { r.commits = readCommits(j) }, () => { r.commits = null })
    await may('pulls', `${at}/pulls?state=open&per_page=10`, (j, more) => { r.pulls = readPulls(j); r.morePulls = more }, () => { r.pulls = null; r.morePulls = false })
    r.at = now()
    r.problem = denied.size ? { kind: 'denied', text: `GitHub does not let ${token() === 'set' ? 'this token' : 'us'} read everything here. Missing permission: ${[...denied].join(', ')} (read-only).` } : null
    failures = 0
  }

  // Looks when it is time to, or when somebody asks. Says whether it did.
  async function visit(repo: string, r: Repo, asked: boolean): Promise<boolean> {
    const k = keyOf(repo), last = tried.get(k)
    const due = asked ? now() - (last ?? -DAY) >= AGAIN : now() - Math.max(last ?? 0, r.at) >= rest() * 0.85 || (last === undefined && (!!r.problem || !r.at))
    if (!due) return false
    if (now() < hold.until && (hold.hard || !asked)) {
      r.problem = hold.problem ?? r.problem ?? (r.at ? null : usedUp())
      return false
    }
    tried.set(k, now())
    try { await look(repo, r) } catch (e) {
      const { kind, message: text } = e instanceof Trouble ? e : new Trouble('garbled', GARBLED)
      r.problem = { kind, text }
      if (kind === 'offline') hold = { until: now() + Math.min(MIN * 2 ** failures++, 15 * MIN), hard: false, problem: r.problem }
      if (kind === 'missing') Object.assign(r, empty(), { branch: null, name: repo })
    }
    return true
  }

  const broken = (r: Repo, but: Told) => r.failing.filter((f) => !r.idle.workflows.includes(f.workflow) && !(f.workflow === but?.workflow && r.branch === but.ref))
  function status(r: Repo, but: Told): CheckResult {
    const p = r.problem, on = `on ${r.branch}`
    if (p && (p.kind === 'token' || p.kind === 'missing' || (p.kind === 'denied' && !r.runs))) return { status: 'unknown', detail: p.text }
    if (!r.at || !r.runs || now() - r.at > DAY) return { status: 'unknown', detail: p?.text ?? 'GitHub has not been asked yet.' }
    const bad = broken(r, but)
    if (bad.length) return { status: 'degraded', detail: `CI failed ${on}: ${bad.slice(0, 3).map((f) => f.name).join(', ')}${bad.length > 3 ? ` and ${bad.length - 3} more` : ''}` }
    return { status: 'ok', detail: !r.runs.length ? `no CI runs ${on}` : r.runs.some((x) => x.state === 'passed') ? `CI passed ${on}` : `no finished CI run ${on}` }
  }
  const facts = (repo: string, r: Repo, but: Told) => ({
    repo: r.name, renamed: r.name.toLowerCase() !== repo.toLowerCase(), branch: r.branch, failing: broken(r, but), runs: r.runs, commits: r.commits, pulls: r.pulls, morePulls: r.morePulls,
    problem: r.problem?.text ?? (token() === 'unreadable' ? 'The app cannot read the file in GITHUB_READ_FILE, so it asks GitHub without a token.' : null),
  })

  return {
    // For the scheduler: nothing when there was no reason to look, `same` when GitHub had nothing new.
    async check(node: CheckNode, repo: string, asked: boolean, pinned: () => Told = () => undefined): Promise<CheckResult | undefined> {
      const r = get(repo), k = keyOf(repo), all = () => JSON.stringify([status(r, pinned()), facts(repo, r, pinned())]), before = told.get(node.id) ?? all(), stored = JSON.stringify(r), first = !told.has(node.id)
      seen.set(k, now())
      const turn = queue.then(() => visit(repo, r, asked))
      queue = turn.catch(() => {})
      const looked = await turn, after = all()
      if (JSON.stringify(r) !== stored) ctx.store.cache.set(k, r)
      told.set(node.id, after)
      if (asked || before !== after) return status(r, pinned())
      return looked || first ? { ...status(r, pinned()), same: true } : undefined
    },
    details(repo: string, but?: Told): Details {
      const r = get(repo), waits = r.problem?.kind === 'limit' || r.problem?.kind === 'offline'
      return { ...facts(repo, r, but), at: r.at || null, retryAt: waits && now() < hold.until ? hold.until : null }
    },
    // For deploy.ts: the same queue, limit and read token.
    shared: {
      queued<T>(f: () => Promise<T>): Promise<T> { const turn = queue.then(f); queue = turn.catch(() => {}); return turn },
      read: ask, rest, token,
      held: (asked: boolean) => now() < hold.until && (hold.hard || !asked) ? hold.problem ?? usedUp() : null,
    },
  }
}
