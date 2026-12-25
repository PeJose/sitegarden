import { parse } from 'yaml'
import type { ActionResult, CheckNode, CheckResult, DeployRow, PluginContext } from '../../server/core/sdk'
import { Trouble, type createGithub } from './client'
import { counts, id, isRepo, line, repoOf, rows, sha, state, time, type Row } from './read'
import type { Ask, Choice, DeployDetails, DeployRun } from './types'

const SECOND = 1000, MIN = 60 * SECOND, HOUR = 60 * MIN, DAY = 24 * HOUR
const SHOWN = 10, KEPT = 50 // runs asked for, and kept per workflow for the list of all deploys
const REST = MIN, REFUSED = 15 * SECOND, MANY = 10 // between two starts; after a start GitHub refused; starts in an hour
const LOOK_FOR = { taken: 45 * SECOND, lost: 60 * SECOND } // how old the list must be before the only new run in it is taken for the one started here
const NOT_STARTED = 3 * MIN, NEVER_SHOWN = 10 * MIN
const AGAIN = 15 * SECOND
const LATE = MIN // a start that waited longer for its turn is not sent: whoever asked has given up on it

interface Pin { repo: string; workflow: string; ref: string }
// What is known about the deploys of one repo, workflow and branch. Stored, so a restart loses neither a running deploy nor a start whose answer is missing.
interface Deploys {
  runs: DeployRun[] // newest first
  listed: number[] // those of them that GitHub's list holds; the others were asked about one by one
  at: number // the last answer
  tags: Partial<Record<string, string>>
  past?: { run: number; attempt: number; state: DeployRun['state'] | null; at: number } // how the attempts before this cancelled one ended; null: nobody can say
  problem: { kind: string; text: string } | null
  ask: Ask | null
  mine: DeployDetails['mine']
  note: DeployDetails['note']
  starts: number[]; until: number // starts of the last hour; when the next one may be
}
type Past = DeployRun & { by?: string }
const blank = (): Deploys => ({ runs: [], listed: [], at: 0, tags: {}, problem: null, ask: null, mine: null, note: null, starts: [], until: 0 })
const decided = (r: { state: DeployRun['state'] | null }) => r.state === 'passed' || r.state === 'failed'
const WRITES = /^\/repos\/[\w.-]+\/[\w.-]+\/actions\/(workflows\/[\w.-]+\.ya?ml\/dispatches|runs\/\d+\/(rerun-failed-jobs|cancel))$/
const no = (why: 'busy' | 'wait' | 'changed' | 'refused' | 'failed', say: string, target?: string): ActionResult => ({ ok: false, why, say, target })
const secs = (ms: number) => ms < 90 * SECOND ? `${Math.max(1, Math.ceil(ms / SECOND))} s` : `${Math.ceil(ms / MIN)} min`

// What `deploy:` on the node says; the schema in plugins/essentials checked its form.
export function pinOf(n: CheckNode): Pin | null {
  const repo = repoOf(n), d = n.deploy as { workflow: string; ref: string } | undefined
  return repo && d && !n.mock ? { repo, workflow: d.workflow, ref: d.ref } : null
}
// Runs of the pinned workflow on the pinned branch, and nothing else, whatever the answer holds.
export function readDeploys(all: Row[], p: Pin): DeployRun[] {
  return all.filter((r) => id(r.id) && id(r.workflow_id) && counts(r) && r.head_branch === p.ref && typeof r.path === 'string' && r.path.split('@')[0] === `.github/workflows/${p.workflow}`).map((r): DeployRun => {
    const s = state(r), at = time(r.run_started_at) || time(r.created_at), ended = time(r.updated_at), live = r.status !== 'completed'
    return {
      id: r.id, attempt: id(r.run_attempt) ? r.run_attempt : 1, workflow: r.workflow_id, name: line(r.name, 60) || p.workflow, title: line(r.head_commit?.message, 120) || line(r.display_title, 120),
      who: line(r.triggering_actor?.login ?? r.actor?.login, 40), sha: sha(r.head_sha) ? r.head_sha.slice(0, 7) : '', event: line(r.event, 40), state: s, live, at, ms: !live && at && ended >= at ? ended - at : null,
    }
  }).sort((a, b) => b.id - a.id)
}
// Whether a workflow file can be started by hand without filling anything in; null when it can.
export function startable(text: string): string | null {
  let on: unknown
  try { on = (parse(text) as { on?: unknown } | null)?.on } catch { return 'its file could not be read' }
  const has = on === 'workflow_dispatch' || (Array.isArray(on) && on.includes('workflow_dispatch')) || (!!on && typeof on === 'object' && 'workflow_dispatch' in on)
  if (!has) return 'cannot be started by hand (it has no workflow_dispatch)'
  const inputs = (on as { workflow_dispatch?: { inputs?: Record<string, { required?: unknown; default?: unknown } | null> } }).workflow_dispatch?.inputs
  return inputs && typeof inputs === 'object' && Object.values(inputs).some((i) => i?.required === true && i.default === undefined) ? 'needs inputs, which cannot be given here' : null
}

type Github = ReturnType<typeof createGithub>['shared']
export function createDeploys(ctx: Pick<PluginContext, 'http' | 'secret' | 'store' | 'flows'>, github: Github, now: () => number = Date.now) {
  const known = new Map<string, Deploys>(), tried = new Map<string, number>(), told = new Map<string, string>(), cancelled = new Map<string, { run: number; at: number }>()
  const offers = new Map<string, { at: number; branch: string; list: Choice[] }>()
  const pins = new Map<string, string>() // node -> what the config says now; a start may wait in the queue while it changes
  const keyOf = (p: Pin) => `deploy:${p.repo.toLowerCase()}|${p.workflow}|${p.ref}`
  const label = (p: Pin, run?: number) => `${p.repo} ${p.workflow} on ${p.ref}${run ? `, run ${run}` : ''}`
  // After the clock was set back, what lies ahead counts as now: nothing is locked, or waited for, until the old time comes again.
  function sane(d: Deploys, k: string) {
    const t = now()
    d.at = Math.min(d.at, t)
    d.until = Math.min(d.until, t + REST)
    d.starts = d.starts.map((x) => Math.min(x, t))
    if (d.ask) d.ask.at = Math.min(d.ask.at, t)
    if ((tried.get(k) ?? 0) > t) tried.set(k, t)
    if (d.note) d.note.at = Math.min(d.note.at, t)
    return d
  }
  const recent = (at: number, ms: number) => Math.abs(now() - at) < ms
  // What the person was shown is only compared with the config, it never chooses anything.
  const changed = (p: Pin, was: Partial<Record<string, string>> | undefined) => was?.repo === p.repo && was.workflow === p.workflow && was.ref === p.ref ? null
    : no('changed', was ? `The workflow was changed, look again: it is now ${p.workflow} on ${p.ref} of ${p.repo}. Nothing was sent.` : 'Say in `expect` which repo, workflow and ref you mean.', label(p))
  // What GitHub's short list has shown so far, newest first. A run that was going on and is nowhere any more was deleted there.
  const pastKey = (p: Pin) => `runs:${keyOf(p)}`, stored = (p: Pin) => (ctx.store.kv.get(pastKey(p)) ?? []) as Past[]
  function past(was: Past[], d: Deploys): Past[] {
    const all = new Map(was.filter((r) => !r.live).map((r) => [r.id, r]))
    for (const r of d.runs) {
      const old = was.find((x) => x.id === r.id && x.attempt === r.attempt), by = d.mine?.run === r.id && d.mine.attempt === r.attempt && !d.mine.likely ? d.mine.by : old?.by
      all.set(r.id, by ? { ...r, by } : r)
    }
    return [...all.values()].sort((a, b) => b.id - a.id).slice(0, KEPT)
  }
  function save(p: Pin, d: Deploys) {
    ctx.store.kv.set(keyOf(p), d)
    const was = stored(p), next = past(was, d)
    if (JSON.stringify(next) !== JSON.stringify(was)) ctx.store.kv.set(pastKey(p), next)
  }
  // What GitHub says next replaces it anyway, so a full disk is no reason to stop.
  const trySave = (p: Pin, d: Deploys) => { try { save(p, d) } catch { /* the server says so in its log */ } }
  function get(p: Pin): Deploys {
    const k = keyOf(p)
    let d = known.get(k)
    if (!d) {
      d = { ...blank(), ...(ctx.store.kv.get(k) as Partial<Deploys> | undefined) }
      if (d.ask?.state === 'sending') d.ask = { ...d.ask, state: 'lost' } // the server stopped before the answer came
      known.set(k, d)
    }
    return sane(d, k)
  }
  const active = (d: Deploys) => !!d.ask || d.runs.some((r) => r.live)
  // Nothing is known about it any more: refused, or no answer for a day.
  const blind = (d: Deploys) => now() - d.at > DAY || ['token', 'denied', 'missing'].includes(d.problem?.kind ?? '')
  // How often a deploy under way is looked at: less often the longer it takes.
  function pace(d: Deploys) {
    const since = Math.max(...[d.ask?.at, ...d.runs.filter((r) => r.live).map((r) => r.at)].filter((x) => x !== undefined))
    return github.token() === 'set' ? Math.min(Math.max((now() - since) / 20, 15 * SECOND), 2 * MIN) : 3 * MIN
  }

  const explain = (e: unknown, p: Pin): { kind: string; text: string } => {
    const { kind, message, status } = e instanceof Trouble ? e : new Trouble('garbled', 'GitHub sent an answer that could not be read.')
    if (kind !== 'denied') return { kind, text: message }
    return { kind, text: status === 404 ? `GitHub finds no workflow ${p.workflow} in ${p.repo}${github.token() === 'set' ? ' with the token in GITHUB_READ' : '. A private repo needs a token in GITHUB_READ'}.` : `GitHub does not let ${github.token() === 'set' ? 'the token in GITHUB_READ' : 'us'} read the runs of ${p.repo}. Missing permission: Actions (read-only).` }
  }
  // Reads the list of runs. A run that was going on and left the list is asked about by itself.
  async function read(p: Pin, d: Deploys) {
    tried.set(keyOf(p), now())
    try {
      let list = d.runs.filter((r) => d.listed.includes(r.id)) // what an unchanged answer stands for
      await github.read(d, 'deploys', `/repos/${p.repo}/actions/workflows/${p.workflow}/runs?branch=${encodeURIComponent(p.ref)}&per_page=${SHOWN}&exclude_pull_requests=true`, (j) => { list = readDeploys(rows(j?.workflow_runs, 'runs'), p) })
      const listed = list.map((r) => r.id)
      const lost = [...new Set([...d.runs.filter((r) => r.live).map((r) => r.id), ...d.ask?.act === 'deploy' && d.ask.run ? [d.ask.run] : []])].filter((x) => !listed.includes(x)).slice(0, 3)
      for (const x of lost) await github.read({ tags: {} }, 'run', `/repos/${p.repo}/actions/runs/${x}`, (j) => { list = [...list, ...readDeploys([j], p)] }).catch((e) => { if (!(e instanceof Trouble && e.status === 404)) throw e })
      d.runs = list.sort((a, b) => b.id - a.id)
      d.listed = listed
      d.at = now()
      d.problem = null
      await before(p, d)
    } catch (e) { d.problem = explain(e, p); delete d.tags.deploys; throw new Trouble('offline', d.problem.text) }
  }
  // The run that says how the last deploy went. One that goes again hides how it ended before.
  const telling = (d: Deploys) => d.runs.find((r) => decided(r) || r.attempt > 1)
  // Cancelled when it went again: what counts is the attempt before. Asked once.
  async function before(p: Pin, d: Deploys) {
    const r = telling(d)
    if (!r || r.live || decided(r) || (d.past?.run === r.id && d.past.attempt === r.attempt)) return
    let was: DeployRun | undefined
    try {
      for (let a = r.attempt - 1; a > 0 && a >= r.attempt - 3 && !(was && decided(was)); a--) await github.read({ tags: {} }, 'run', `/repos/${p.repo}/actions/runs/${r.id}/attempts/${a}`, (j) => { was = readDeploys([j], p)[0] })
    } catch (e) { if (!(e instanceof Trouble && e.status === 404)) return } // another time
    d.past = { run: r.id, attempt: r.attempt, state: was?.state ?? null, at: was ? was.at + (was.ms ?? 0) : 0 }
  }
  // Finds the run that came of a start. Rather none than a wrong one.
  function settle(d: Deploys) {
    const a = d.ask
    if (!a || a.state === 'sending') return
    const seen = d.at - a.at // how long after the start the list was read
    const claim = (r: DeployRun, likely: boolean) => { d.mine = { run: r.id, attempt: r.attempt, by: a.by, likely, ...(a.act === 'deploy' && a.state === 'taken' && !a.run && { asked: a.at }) }; // asked: it had a row before it had an id
      d.ask = null; d.note = null }
    const drop = (text: string) => { d.ask = null; d.note = { text, at: now() } }
    if (a.act === 'rerun') {
      const r = d.runs.find((x) => x.id === a.run)
      if (r && r.attempt > a.attempt) return claim(r, a.state === 'lost')
      if (seen >= (a.state === 'lost' ? NOT_STARTED : NEVER_SHOWN)) drop(a.state === 'lost' ? 'The failed jobs were not run again: GitHub did not answer, and nothing has started since.' : 'GitHub accepted running the failed jobs again, but does not show it. Look at the run on GitHub.')
      return
    }
    if (a.run) {
      const r = d.runs.find((x) => x.id === a.run)
      if (r) return claim(r, false)
      if (seen >= NEVER_SHOWN) drop(`GitHub started run ${a.run}, but does not show it. Look at the runs on GitHub before you deploy again.`)
      return
    }
    const fresh = d.runs.filter((r) => r.id > a.after && r.event === 'workflow_dispatch')
    if (seen < LOOK_FOR[a.state]) return
    if (fresh.length === 1) return claim(fresh[0], a.state === 'lost')
    if (fresh.length > 1) return drop('Several deploys were started by hand at that moment, and GitHub does not say which one is yours.')
    if (a.state === 'lost' && seen >= NOT_STARTED) drop('The deploy did not start: GitHub did not answer, and no new run has shown up since.')
    if (a.state === 'taken' && seen >= NEVER_SHOWN) drop('GitHub accepted the deploy, but no run of it has shown up. Look at the runs on GitHub before you deploy again.')
  }
  // Tells the map what began and what ended. What is on its way from this node but does not belong to its workflow and branch, because they were changed meanwhile, is over too.
  function flow(n: CheckNode, p: Pin, d: Deploys) {
    const begin = (run: number, attempt: number, t0: number) => {
      const f = `${ours}${run}.${attempt}`
      going.add(f)
      ctx.flows.start({ id: f, kind: 'deploy', node: n.id, check: 'deploy', t0 })
    }, ours = `github:${p.repo.toLowerCase()}:`, going = new Set<string>()
    if (!blind(d)) for (const r of d.runs) if (r.live) begin(r.id, r.attempt, r.at)
    if (d.ask?.state === 'taken' && d.ask.act === 'deploy' && d.ask.run) begin(d.ask.run, 1, d.ask.at)
    for (const f of ctx.flows.open(n.id)) if (f.startsWith('github:') && !going.has(f)) {
      const r = d.runs.find((x) => f === `${ours}${x.id}.${x.attempt}`)
      ctx.flows.finish(f, n.id, !r || r.live ? 'unknown' : r.state === 'passed' ? 'ok' : r.state === 'failed' ? 'failed' : 'cancelled', r && r.ms !== null ? r.at + r.ms : undefined)
    }
    // How the last one went, also when it was over before anybody looked. While GitHub cannot say it any more no path is red, and it is again when GitHub answers.
    const r = blind(d) ? undefined : telling(d), went = r && !decided(r) && d.past?.run === r.id && d.past.attempt === r.attempt ? d.past : r && { state: r.state, at: r.at + (r.ms ?? 0) }
    if (!went || decided(went)) ctx.flows.last({ kind: 'deploy', node: n.id, check: 'deploy', ok: went ? went.state === 'passed' : null, at: went?.at ?? 0 })
  }

  // The only place that uses GITHUB_DEPLOY. Never sends anything twice; `lost`: whether it worked is not known.
  async function write(path: string, body?: unknown): Promise<{ is: 'yes'; json: any } | { is: 'no'; status: number; text: string } | { is: 'lost' }> {
    if (!WRITES.test(path)) throw new Error('not a request this plugin makes')
    let status: number, headers: Headers, text: string
    try {
      const r = await ctx.http(`https://api.github.com${path}`, {
        method: 'POST', redirect: 'manual', timeoutMs: 15 * SECOND, body: body === undefined ? undefined : JSON.stringify(body),
        headers: { Accept: 'application/vnd.github+json', 'Content-Type': 'application/json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'sitegarden', Authorization: 'Bearer ${secret:GITHUB_DEPLOY}' },
      })
      status = r.status; headers = r.headers; text = await r.text()
    } catch { return { is: 'lost' } }
    if (status >= 500 || status === 408) return { is: 'lost' }
    let json: any = null
    try { json = JSON.parse(text) } catch { /* empty, or not JSON */ }
    if (status >= 200 && status < 300) return { is: 'yes', json }
    const said = line(json?.message, 160)
    if (status === 429 || (status === 403 && (headers.get('x-ratelimit-remaining') === '0' || headers.has('retry-after') || /rate limit/i.test(said)))) return { is: 'no', status, text: "GitHub's request limit is used up. Try again later." }
    return { is: 'no', status, text: status === 401 ? 'GitHub refused the token in GITHUB_DEPLOY. It may have expired or been copied incompletely: make a new one.'
      : status === 403 || status === 404 ? `GitHub does not allow this. The token in GITHUB_DEPLOY must include this repo and have the permission Actions: Read and write.${status === 403 && said ? ` GitHub says: ${said}` : ''}`
      : status < 400 ? 'This repo has moved or been renamed on GitHub. Change its name in the config first.' : `GitHub refused (${status})${said ? `: ${said}` : '.'}` }
  }
  const why = (): string | null => {
    const s = ctx.secret('GITHUB_DEPLOY')
    return s === 'set' ? null : s === 'unreadable' ? 'The app cannot read the file in GITHUB_DEPLOY_FILE, so nothing can be started from here.' : 'Nothing can be started from here yet: the server has no token for it (GITHUB_DEPLOY). The README says how to add one, under "Deploy from the map".'
  }

  // The shared part of starting and running again: `make` looks at fresh runs and says what to send, `null` for a start.
  async function begin(n: CheckNode, by: string, act: Ask['act'], was: Partial<Record<string, string>> | undefined, run?: number): Promise<ActionResult> {
    const p = pinOf(n)
    if (!p) return no('refused', 'This node has no deploy workflow.')
    const target = label(p, run), missing = why(), d = get(p), other = changed(p, was), asked = now()
    if (missing) return no('refused', missing, target)
    if (other) return other
    if (run && !d.runs.some((r) => r.id === run)) return no('refused', 'The server knows no such deploy of this repo.', target)
    return github.queued(async () => {
      const wait = (): ActionResult | null => {
        const live = sane(d, keyOf(p)).runs.find((r) => r.live)
        d.starts = d.starts.filter((t) => now() - t < HOUR)
        if (!recent(asked, LATE)) return no('wait', 'Asking GitHub took too long, nothing was started. Try again.', target)
        if ((pins.get(n.id) ?? keyOf(p)) !== keyOf(p)) return no('changed', 'The workflow was changed at the same moment, look again. Nothing was started.', target)
        if (d.ask) return no('busy', `${d.ask.act === 'deploy' ? 'A deploy' : 'Running the failed jobs again'} was already asked for ${secs(now() - d.ask.at)} ago by ${d.ask.by}. Nothing was started now.`, target)
        if (live) return no('busy', `A deploy is already ${live.state === 'running' ? 'running' : 'waiting'} (run ${live.id}). Nothing was started now.`, target)
        if (now() < d.until) return no('wait', `One was started a moment ago. Try again in ${secs(d.until - now())}.`, target)
        return d.starts.length >= MANY ? no('wait', `${MANY} deploys were started in the last hour. Try again in ${secs(d.starts[0] + HOUR - now())}.`, target) : null
      }
      const early = wait(), held = github.held(true)
      if (early) return early
      if (held) return no('failed', `${held.text} Nothing was started.`, target)
      try { await read(p, d) } catch (e) { return no('failed', `${(e as Error).message} Nothing was started.`, target) } finally { flow(n, p, d); trySave(p, d) }
      const late = wait(), newest = d.runs[0]
      if (late) return late
      if (act === 'rerun' && (newest?.id !== run || newest?.state !== 'failed')) return no('refused', newest?.id !== run ? 'There is a newer deploy, so the old one is not run again.' : 'This deploy did not fail, so there is nothing to run again.', target)
      const ask: Ask = d.ask = { act, by, at: now(), state: 'sending', after: newest?.id ?? 0, run: run ?? null, attempt: act === 'rerun' ? newest.attempt : 0 }
      d.starts.push(ask.at); d.until = ask.at + REST; d.note = null
      try { save(p, d) } catch { d.ask = null; return no('failed', 'The server could not write to its database. Nothing was started.', target) } // before it leaves: whatever happens now, a restart knows of it
      const r = act === 'deploy' ? await write(`/repos/${p.repo}/actions/workflows/${p.workflow}/dispatches`, { ref: p.ref, return_run_details: true }) : await write(`/repos/${p.repo}/actions/runs/${run}/rerun-failed-jobs`)
      if (r.is === 'no') { d.ask = null; d.until = now() + REFUSED } else {
        ask.state = r.is === 'yes' ? 'taken' : 'lost'
        if (r.is === 'yes' && act === 'deploy' && id(r.json?.workflow_run_id) && r.json.workflow_run_id > ask.after) ask.run = r.json.workflow_run_id
      }
      flow(n, p, d); trySave(p, d)
      if (r.is === 'no') return no('failed', `${r.text} Nothing was started.`, target)
      if (r.is === 'lost') return { ok: true, lost: true, say: 'GitHub did not answer, so it may or may not have started. The server is looking and sends nothing again.', target }
      return { ok: true, say: act === 'rerun' ? 'The failed jobs run again.' : ask.run ? `Deploy started (run ${ask.run}).` : 'Deploy started. GitHub has not shown its run yet.', target: label(p, ask.run ?? undefined) }
    })
  }

  // The repo's workflows and which of them can be chosen.
  async function choices(repo: string) {
    const last = offers.get(repo)
    if (last && recent(last.at, MIN)) return last
    const held = github.held(true)
    if (held) throw new Trouble('limit', held.text)
    const ask = (part: string, path: string, read: (json: any) => void) => github.queued(() => github.read({ tags: {} }, part, path, read)) // one by one: the others get their turn in between
    let branch = '', name = '', files: { file: string; name: string }[] = []
    const at = `/repos/${repo}`
    await ask( 'info', at, (j) => {
      if (!isRepo(j?.full_name) || typeof j.default_branch !== 'string' || !j.default_branch) throw new Error()
      branch = j.default_branch; name = j.full_name
    })
    if (name.toLowerCase() !== repo.toLowerCase()) throw new Trouble('missing', `This repo is now called ${name}. Change it in the config first.`)
    await ask( 'workflows', `${at}/actions/workflows?per_page=100`, (j) => {
      files = rows(j?.workflows, 'workflows').filter((w) => w.state === 'active').flatMap((w) => { const m = /^\.github\/workflows\/([\w.-]{1,100}\.ya?ml)$/.exec(String(w.path)); return m ? [{ file: m[1], name: line(w.name, 60) || m[1] }] : [] }).slice(0, 30)
    })
    const list: Choice[] = []
    for (const f of files) {
      let reason: string | null = 'its file could not be read: GITHUB_READ needs Contents (read-only)'
      await ask( 'file', `${at}/contents/.github/workflows/${f.file}?ref=${encodeURIComponent(branch)}`, (j) => { reason = startable(Buffer.from(String(j?.content ?? ''), 'base64').toString()) }).catch((e) => { if (!(e instanceof Trouble && e.kind === 'denied')) throw e })
      list.push({ ...f, why: reason })
    }
    const found = { at: now(), branch, list: list.sort((a, b) => +!!a.why - +!!b.why || a.name.localeCompare(b.name)) }
    offers.set(repo, found)
    return found
  }

  return {
    // For every node, whenever the config was read: whether it has a workflow.
    follow(n: CheckNode) { const p = pinOf(n); pins.set(n.id, p ? keyOf(p) : ''); return !!p },
    pinned: (n: CheckNode) => { const p = pinOf(n); return p ? { workflow: get(p).runs[0]?.workflow ?? null, ref: p.ref } : undefined },
    async check(n: CheckNode, asked: boolean): Promise<CheckResult | undefined> {
      const p = pinOf(n)!, d = get(p), k = keyOf(p)
      github.expect(k)
      const looked = await github.queued(async () => {
        const last = tried.get(k) ?? 0, going = active(d)
        const due = asked ? now() - last >= AGAIN : going ? now() - last >= pace(d) * 0.9 : now() - Math.max(last, d.at) >= github.rest() * 0.85 || (!last && (!d.at || !!d.problem))
        if (!due || github.held(asked)) return false
        const before = JSON.stringify(d)
        await read(p, d).catch(() => {})
        settle(d)
        flow(n, p, d)
        if (JSON.stringify(d) !== before) trySave(p, d)
        return true
      })
      if (!looked) flow(n, p, d) // the config may have changed
      const res = { ...status(p, d), soon: active(d) ? pace(d) : undefined }, now_ = JSON.stringify([res.status, res.detail, facts(p, d)]), same = told.get(n.id) === now_, first = !told.has(n.id)
      told.set(n.id, now_)
      if (asked || !same) return { ...res, same: first && !asked }
      return looked || active(d) ? { ...res, same: true } : undefined
    },
    details: (n: CheckNode, token = false): DeployDetails => {
      const p = pinOf(n)!, d = get(p), f = { ...facts(p, d), at: d.at || null }
      return token ? { ...f, ask: f.ask && { ...f.ask, by: 'someone' }, mine: f.mine && { ...f.mine, by: 'someone' } } : f
    },
    deploys: (n: CheckNode, token = false): DeployRow[] => {
      const p = pinOf(n)!, d = get(p), list = past(stored(p), d), a = d.ask, on = `https://github.com/${p.repo}/actions`
      const asked = a?.act === 'deploy' && a.state === 'taken' && !list.some((r) => r.id === a.run) // GitHub said yes and has not shown it yet
        ? [{ id: a.run ? `${p.repo}:${a.run}` : `${p.repo}:asked ${a.at}`, title: 'Just started, GitHub has not shown it yet', name: p.workflow, branch: p.ref, who: '', state: 'waiting', live: true, at: a.at, ms: null, url: a.run ? `${on}/runs/${a.run}` : on, by: token ? undefined : a.by }] : []
      return [...asked, ...list.map(({ id: run, attempt, title, name, who, state: s, live, at, ms, by }) => ({
        id: `${p.repo}:${run}`, title: title || `Run ${run}`, name: attempt > 1 ? `${name}, attempt ${attempt}` : name, branch: p.ref, who, state: s, live, at, ms, url: `${on}/runs/${run}`, by: token ? undefined : by,
        was: d.mine?.run === run && d.mine.asked ? `${p.repo}:asked ${d.mine.asked}` : undefined,
      }))]
    },
    start: (n: CheckNode, by: string, was?: Partial<Record<string, string>>) => begin(n, by, 'deploy', was),
    rerun: async (n: CheckNode, run: number | undefined, by: string, was?: Partial<Record<string, string>>) => run ? begin(n, by, 'rerun', was, run) : no('refused', 'Say which run.'),
    async cancel(n: CheckNode, run: number | undefined, was?: Partial<Record<string, string>>): Promise<ActionResult> {
      const p = pinOf(n)
      if (!p) return no('refused', 'This node has no deploy workflow.')
      const target = label(p, run), missing = why(), d = get(p), k = keyOf(p), other = changed(p, was)
      if (missing) return no('refused', missing, target)
      if (other) return other
      return github.queued(async () => {
        if (!run || !d.runs.some((r) => r.id === run && r.live)) return no('refused', 'The server knows no such running deploy of this repo.', target)
        const last = cancelled.get(k), held = github.held(true)
        if (last?.run === run && recent(last.at, AGAIN)) return no('wait', 'Cancelling was just asked for. Give it a moment.', target)
        if (held) return no('failed', held.text, target)
        cancelled.set(k, { run, at: now() })
        const r = await write(`/repos/${p.repo}/actions/runs/${run}/cancel`)
        if (r.is === 'yes') return { ok: true, say: 'GitHub is stopping the deploy.', target }
        if (r.is === 'lost') return { ok: true, lost: true, say: 'GitHub did not answer. If the deploy goes on, cancel it again.', target }
        cancelled.delete(k)
        return r.status === 409 ? no('failed', 'GitHub cannot cancel it any more: it may just have finished.', target) : no('failed', r.text, target)
      })
    },
    async options(n: CheckNode): Promise<ActionResult> {
      const repo = repoOf(n)
      if (!repo || n.mock) return no('refused', 'This node has no repo on GitHub.')
      try { const { branch, list } = await choices(repo); return { ok: true, say: `${list.length} workflows`, target: repo, data: { branch, workflows: list } } } catch (e) { return no('failed', e instanceof Trouble && e.message ? e.message : `GitHub does not let ${github.token() === 'set' ? 'the token in GITHUB_READ' : 'us'} read the workflows of ${repo}${github.token() === 'set' ? '' : '. A private repo needs a token in GITHUB_READ'}.`, repo) }
    },
    // The choice must be one of those just offered; the branch is the default one.
    async setUp(n: CheckNode, choice: string | null | undefined): Promise<ActionResult> {
      const repo = repoOf(n)
      if (!repo || n.mock) return no('refused', 'This node has no repo on GitHub.')
      if (choice === null) return { ok: true, say: 'Deploys from the map are off for this repo.', target: `${repo}: none`, set: { deploy: null } }
      const o = offers.get(repo), found = o && recent(o.at, 10 * MIN) ? o.list.find((x) => x.file === choice && !x.why) : undefined
      if (!found) return no('refused', 'Choose one of the workflows from the list. It may be out of date: open it again.', repo)
      return { ok: true, say: `${found.name} on ${o!.branch} is now what Deploy starts.`, target: `${repo} ${found.file} on ${o!.branch}`, set: { deploy: { kind: 'workflow_dispatch', workflow: found.file, ref: o!.branch } } }
    },
  }

  function facts(p: Pin, d: Deploys): Omit<DeployDetails, 'at'> {
    const c = cancelled.get(keyOf(p))
    return {
      ...p, why: why(), problem: d.problem?.text ?? null, runs: d.runs, ask: d.ask && { act: d.ask.act, by: d.ask.by, at: d.ask.at, state: d.ask.state }, mine: d.mine, note: d.note,
      cancelling: c && recent(c.at, 2 * MIN) && d.runs.some((r) => r.id === c.run && r.live) ? c.run : null,
    }
  }
  function status(p: Pin, d: Deploys): CheckResult {
    const on = `on ${p.ref}`, last = d.runs.find((r) => r.state === 'passed' || r.state === 'failed')
    if (!d.at || blind(d)) return { status: 'unknown', detail: d.problem?.text ?? 'GitHub has not been asked yet.' }
    if (d.runs.some((r) => r.live) || d.ask?.state === 'taken') return { status: 'working', detail: `${p.workflow} runs ${on}` }
    return last?.state === 'failed' ? { status: 'degraded', detail: `the last deploy failed ${on}` } : { status: 'ok', detail: last ? `the last deploy passed ${on}` : `no finished deploy ${on}` }
  }
}
