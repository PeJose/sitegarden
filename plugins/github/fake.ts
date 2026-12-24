// A small GitHub for tests: repos in memory, ETags, a request limit, and a log of what was asked. Used by the unit tests and by e2e.
import type { HttpInit, HttpResponse } from '../../server/core/http'

export interface FakeRepo { branch: string; private?: boolean; now?: string; runs: any[]; commits: any[]; pulls: any[]; workflows: any[]; deny?: string[] }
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
    repos, log: [] as { path: string; auth?: string; tag?: string; status: number }[],
    limit: 60, left: 60, reset: now() + 3_600_000,
    down: false as boolean | number, // true: no connection, a number: that status
    answer: undefined as undefined | ((path: string) => { status: number; headers?: Record<string, string>; body?: string } | undefined), // an answer of the test's own
    skew: 0, // how far GitHub's clock is ahead of the test's
    valid: true, // whether the token is accepted
    http: async (url: string, init: HttpInit = {}): Promise<HttpResponse> => {
      const u = new URL(url), path = u.pathname + u.search, auth = init.headers?.Authorization, tag = init.headers?.['If-None-Match']
      if (u.origin !== 'https://api.github.com') throw new Error(`plugin github may not call ${u.host} (permissions.network)`)
      const reply = (status: number, body: unknown, headers: Record<string, string> = {}): HttpResponse => {
        gh.log.push({ path, auth, tag, status })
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
      const [, name, rest] = /^\/repos\/([^/]+\/[^/?]+)(.*)$/.exec(path) ?? [], found = Object.keys(repos).find((k) => k.toLowerCase() === name?.toLowerCase())
      let r = found ? repos[found] : undefined, called = found
      if (r?.now) { called = r.now; r = repos[r.now] } // renamed: GitHub redirects, ctx.http follows
      if (!r || (r.private && !auth)) { gh.left--; return reply(404, { message: 'Not Found' }) }
      const part = rest === '' ? 'info' : /^\/(actions\/runs|actions\/workflows|commits|pulls)[?/]/.exec(rest)![1], one = /^\/actions\/runs\/(\d+)$/.exec(rest)?.[1], size = Number(u.searchParams.get('per_page'))
      if (r.deny?.includes(part)) { gh.left--; return reply(403, { message: 'Resource not accessible by personal access token' }) }
      const the = one && r.runs.find((x) => x.id === Number(one))
      if (one && !the) { gh.left--; return reply(404, { message: 'Not Found' }) }
      const body = JSON.stringify(the ? the : part === 'info' ? { full_name: called, default_branch: r.branch } : part === 'commits' ? r.commits : part === 'pulls' ? r.pulls.slice(0, 10)
        : part === 'actions/runs' ? { total_count: r.runs.length, workflow_runs: r.runs.slice(0, size).map((x) => ({ ...x, repository: { ...x.repository, full_name: called } })) } : { total_count: r.workflows.length, workflows: r.workflows })
      const etag = `W/"${[...body].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 0)}"`
      if (tag === etag) { if (!auth) gh.left--; return reply(304, '', { etag }) } // free only with a token
      gh.left--
      return reply(200, body, { etag, ...(part === 'pulls' && r.pulls.length > 10 && { link: '<https://api.github.com/x?page=2>; rel="next"' }) })
    },
  }
  return gh
}
