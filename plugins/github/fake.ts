// A small GitHub for tests: repos in memory, ETags, a request limit, and a log of what was asked. Used by the unit tests and by e2e.
import type { HttpInit, HttpResponse } from '../../server/core/http'

export interface FakeRepo { branch: string; private?: boolean; now?: string; runs: any[]; commits: any[]; pulls: any[]; workflows: any[]; attempts?: any[]; files?: Record<string, string>; deny?: string[] }
export const DEPLOY_TOKEN = 'github_pat_11FAKE1deploy'
export const TOKEN = 'github_pat_11FAKE0token'
const sha = (n: number) => n.toString(16).padStart(2, '0').repeat(20)
export const run = (id: number, o: Record<string, unknown> = {}) => ({
  id, workflow_id: 1, name: 'Tests', event: 'push', status: 'completed', conclusion: 'success', path: '.github/workflows/tests.yml', head_branch: 'main', head_sha: sha(id), display_title: `Change ${id}`,
  created_at: '2027-01-10T10:00:00Z', run_started_at: '2027-01-10T10:00:00Z', updated_at: '2027-01-10T10:03:20Z', actor: { login: 'wren' }, head_commit: { message: `${o.display_title ?? `Change ${id}`}\n\nWhy it was made` }, repository: { id: 1 }, head_repository: { id: 1 }, ...o,
})
export const commit = (n: number, message = `Change ${n}`) => ({ sha: sha(n), commit: { message, author: { name: 'Wren', date: '2027-01-10T09:59:00Z' }, committer: { date: '2027-01-10T09:59:00Z' } }, author: { login: 'wren' } })
export const pull = (number: number, title = `Idea ${number}`, o = {}) => ({ number, title, user: { login: 'mossy' }, draft: false, created_at: '2027-01-08T10:00:00Z', ...o })
export const repo = (o: Partial<FakeRepo> = {}): FakeRepo => ({ branch: 'main', runs: [run(10)], commits: [commit(10)], pulls: [], workflows: [{ id: 1, name: 'Tests', state: 'active' }], ...o })

export function fakeGithub(repos: Record<string, FakeRepo>, now: () => number = Date.now) {
  const gh = {
    repos, log: [] as { path: string; auth?: string; tag?: string; status: number; method?: string; body?: string }[],
    limit: 60, left: 60, reset: now() + 3_600_000,
    down: false as boolean | number, // true: no connection, a number: that status
    answer: undefined as undefined | ((path: string) => { status: number; headers?: Record<string, string>; body?: string } | undefined), // an answer of the test's own
    skew: 0, // how far GitHub's clock is ahead of the test's
    valid: true, // whether the token is accepted
    // What a writing request does: `works` gives 200 and the run id, `quiet` works with a 204, `lost` works but its answer never comes, `dead` is lost before it arrives; or an answer of its own.
    write: 'works' as 'works' | 'quiet' | 'lost' | 'dead' | { status: number; body?: string; headers?: Record<string, string> },
    hide: false, // whether a new run is still missing from the lists
    nextRun: 1000,
    http: async (url: string, init: HttpInit = {}): Promise<HttpResponse> => {
      const u = new URL(url), path = u.pathname + u.search, auth = init.headers?.Authorization, tag = init.headers?.['If-None-Match']
      if (u.origin !== 'https://api.github.com') throw new Error(`plugin github may not call ${u.host} (permissions.network)`)
      const method = init.method ?? 'GET'
      const reply = (status: number, body: unknown, headers: Record<string, string> = {}): HttpResponse => {
        gh.log.push({ path, auth, tag, status, ...(method !== 'GET' && { method, body: String(init.body ?? '') }) })
        const text = typeof body === 'string' ? body : JSON.stringify(body)
        return { status, headers: new Headers({ 'x-ratelimit-limit': String(gh.limit), 'x-ratelimit-remaining': String(gh.left), 'x-ratelimit-reset': String(Math.ceil((gh.reset + gh.skew) / 1000)), date: new Date(now() + gh.skew).toUTCString(), ...headers }), text: async () => text, json: async () => JSON.parse(text) }
      }
      if (gh.down === true) { gh.log.push({ path, auth, tag, status: 0 }); throw new Error('connect ECONNREFUSED') }
      if (now() >= gh.reset) { gh.left = gh.limit; gh.reset = now() + 3_600_000 }
      const own = gh.answer?.(path)
      if (own) return reply(own.status, own.body ?? '{}', own.headers)
      if (typeof gh.down === 'number') return reply(gh.down, 'unicorn')
      if (!gh.left) return reply(403, { message: 'API rate limit exceeded' })
      if (auth && !gh.valid) { gh.left--; return reply(401, { message: 'Bad credentials' }) }
      if (method !== 'GET') return write(path, auth, String(init.body ?? ''), reply)
      const [, name, rest] = /^\/repos\/([^/]+\/[^/?]+)(.*)$/.exec(path) ?? [], found = Object.keys(repos).find((k) => k.toLowerCase() === name?.toLowerCase())
      let r = found ? repos[found] : undefined, called = found
      if (r?.now) { called = r.now; r = repos[r.now] } // renamed: GitHub redirects, ctx.http follows
      if (!r || (r.private && !auth)) { gh.left--; return reply(404, { message: 'Not Found' }) }
      const file = /^\/contents\/\.github\/workflows\/([^?]+)/.exec(rest)?.[1], of = /^\/actions\/workflows\/([^/?]+)\/runs\?branch=([^&]+)/.exec(rest)
      if (file || of) {
        const kind = file ? 'contents' : 'deploys'
        if (r.deny?.includes(kind)) return reply(403, { message: 'Resource not accessible by personal access token' })
        const w = of && r.workflows.find((x) => x.path === `.github/workflows/${of[1]}`), text = file && r.files?.[file]
        if (file ? text === undefined : !w) return reply(404, { message: 'Not Found' })
        const list = r.runs.filter((x) => w && x.workflow_id === w.id && x.head_branch === decodeURIComponent(of![2]) && !(gh.hide && x.id >= 1000))
        const body = JSON.stringify(file ? { encoding: 'base64', content: Buffer.from(text!).toString('base64') } : { total_count: list.length, workflow_runs: list.slice(0, 10) })
        const etag = `W/"${[...body].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 0)}"`
        if (tag !== etag || !auth) gh.left--
        return tag === etag ? reply(304, '', { etag }) : reply(200, body, { etag })
      }
      const part = rest === '' ? 'info' : /^\/(actions\/runs|actions\/workflows|commits|pulls)[?/]/.exec(rest)![1], one = /^\/actions\/runs\/(\d+)$/.exec(rest)?.[1], size = Number(u.searchParams.get('per_page'))
      if (r.deny?.includes(part)) { gh.left--; return reply(403, { message: 'Resource not accessible by personal access token' }) }
      const [, of2, nth] = /^\/actions\/runs\/(\d+)\/attempts\/(\d+)$/.exec(rest) ?? []
      if (of2) { gh.left--; const a = r.attempts?.find((x) => x.id === Number(of2) && (x.run_attempt ?? 1) === Number(nth)); return a ? reply(200, a) : reply(404, { message: 'Not Found' }) }
      const the = one && !gh.hide && r.runs.find((x) => x.id === Number(one))
      if (one && !the) { gh.left--; return reply(404, { message: 'Not Found' }) }
      const body = JSON.stringify(the ? the : part === 'info' ? { full_name: called, default_branch: r.branch } : part === 'commits' ? r.commits : part === 'pulls' ? r.pulls.slice(0, 10)
        : part === 'actions/runs' ? { total_count: r.runs.length, workflow_runs: r.runs.slice(0, size).map((x) => ({ ...x, repository: { ...x.repository, full_name: called } })) } : { total_count: r.workflows.length, workflows: r.workflows })
      const etag = `W/"${[...body].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 0)}"`
      if (tag === etag) { if (!auth) gh.left--; return reply(304, '', { etag }) } // free only with a token
      gh.left--
      return reply(200, body, { etag, ...(part === 'pulls' && r.pulls.length > 10 && { link: '<https://api.github.com/x?page=2>; rel="next"' }) })
    },
  }
  // Starts, runs again and cancels in memory, with the rules GitHub has.
  function write(path: string, auth: string | undefined, sent: string, reply: (status: number, body: unknown, headers?: Record<string, string>) => HttpResponse): HttpResponse {
    const w = gh.write
    if (w === 'dead') { reply(0, ''); throw new Error('request timed out after 15000 ms') }
    if (typeof w === 'object') return reply(w.status, w.body ?? '{}', w.headers)
    if (auth !== `Bearer ${DEPLOY_TOKEN}` && auth !== 'Bearer ${secret:GITHUB_DEPLOY}') return reply(403, { message: 'Resource not accessible by personal access token' })
    const [, name, act, arg, verb] = /^\/repos\/([^/]+\/[^/]+)\/actions\/(workflows|runs)\/([^/]+)\/([\w-]+)$/.exec(path) ?? [], r = repos[name]
    if (!r) return reply(404, { message: 'Not Found' })
    const stamp = new Date(now()).toISOString(), done = (status: number, body: unknown) => { const a = reply(status, body); if (w === 'lost') throw new Error('request timed out after 15000 ms'); return a }
    if (act === 'workflows') {
      const flow = r.workflows.find((x) => x.path === `.github/workflows/${arg}`), { ref, return_run_details: tell } = JSON.parse(sent)
      if (!flow || verb !== 'dispatches') return reply(404, { message: 'Not Found' })
      const id = gh.nextRun++
      r.runs.unshift(run(id, { workflow_id: flow.id, name: flow.name, path: flow.path, event: 'workflow_dispatch', head_branch: ref, status: 'queued', conclusion: null, created_at: stamp, run_started_at: stamp, updated_at: stamp, display_title: flow.name, actor: { login: 'owner' } }))
      return done(w === 'quiet' || !tell ? 204 : 200, w === 'quiet' || !tell ? '' : { workflow_run_id: id, run_url: `https://api.github.com/repos/${name}/actions/runs/${id}`, html_url: `https://github.com/${name}/actions/runs/${id}` })
    }
    const one = r.runs.find((x) => x.id === Number(arg))
    if (!one) return reply(404, { message: 'Not Found' })
    if (verb === 'cancel') {
      if (one.status === 'completed') return reply(409, { message: 'Cannot cancel a workflow run that is completed.' })
      Object.assign(one, { status: 'completed', conclusion: 'cancelled', updated_at: stamp })
      return done(202, {})
    }
    if (verb !== 'rerun-failed-jobs' || one.conclusion !== 'failure') return reply(403, { message: 'This workflow run cannot be retried' })
    Object.assign(one, { status: 'queued', conclusion: null, run_attempt: (one.run_attempt ?? 1) + 1, run_started_at: stamp, updated_at: stamp })
    return done(201, {})
  }
  return gh
}
