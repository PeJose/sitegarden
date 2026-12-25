// The real server with GitHub replaced by a small one on this machine (plugins/github/fake.ts), reached through the app's own HTTP client. PORT + 1 takes changes to it and tells what it was asked.
import { mkdirSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { commit, DEPLOY_TOKEN, fakeGithub, pull, repo, run, TOKEN } from '../plugins/github/fake'

const data = process.env.SITEGARDEN_DATA!, secret = path.join(data, 'github_read')
mkdirSync(data, { recursive: true })
writeFileSync(secret, `${TOKEN}\n`)
process.env.GITHUB_READ_FILE = secret
writeFileSync(`${secret}_deploy`, DEPLOY_TOKEN)
process.env.GITHUB_DEPLOY_FILE = `${secret}_deploy`

const MIN = 60_000, at = (min: number) => new Date(Date.now() - min * MIN).toISOString()
const EVIL = `<img src=x onerror="window.__hacked=1"> ${'a very long title without an end '.repeat(20)}`
const r = (id: number, min: number, o = {}) => run(id, { created_at: at(min), run_started_at: at(min), updated_at: at(min - 3.4), ...o })
const dated = (n: number, min: number, text: string) => { const c = commit(n, text); c.commit.committer.date = c.commit.author.date = at(min); return c }
const DEPLOY = { workflow_id: 2, name: 'Deploy to the server', path: '.github/workflows/deploy.yml' }
const workflows = [{ id: 1, name: 'Tests', path: '.github/workflows/tests.yml', state: 'active' }, { id: 2, name: 'Deploy to the server', path: DEPLOY.path, state: 'active' }]
const files = { 'tests.yml': 'on: push', 'deploy.yml': 'on:\n  workflow_dispatch:\n' }
const gh = fakeGithub({
  'acme/fernhill': repo({
    workflows, files,
    runs: [r(60, 4, { status: 'in_progress', conclusion: null, display_title: 'Try a smaller image' }), r(50, 42, { ...DEPLOY, conclusion: 'failure', display_title: 'Add photos of the new greenhouse' }), r(49, 42, { display_title: 'Add photos of the new greenhouse' }), r(40, 190, { ...DEPLOY, conclusion: 'cancelled', display_title: EVIL, actor: { login: '<b>wren</b>' } }), r(39, 200, { display_title: 'Fix the opening hours', actor: { login: 'dependabot[bot]' } })],
    commits: [dated(60, 5, 'Try a smaller image'), dated(50, 43, 'Add photos of the new greenhouse'), dated(40, 191, EVIL), dated(39, 201, 'Fix the opening hours'), dated(38, 3000, 'First version')],
    pulls: [pull(12, 'Show prices with tax', { created_at: at(300) }), pull(11, EVIL, { created_at: at(3000), draft: true })],
  }),
  'acme/notes': repo({ workflows, runs: [r(20, 60, { display_title: 'Sort notes by date' })], commits: [dated(20, 61, 'Sort notes by date')] }),
})
gh.limit = gh.left = 5000

const fake = http.createServer(async (q, s) => {
  try {
    let body = ''
    for await (const c of q) body += c
    const a = await gh.http(`https://api.github.com${q.url}`, { method: q.method, body, headers: { ...(q.headers.authorization && { Authorization: q.headers.authorization }), ...(q.headers['if-none-match'] && { 'If-None-Match': q.headers['if-none-match'] }) } })
    s.writeHead(a.status, Object.fromEntries(a.headers)).end([204, 304].includes(a.status) ? undefined : await a.text())
  } catch { q.socket.destroy() }
})
await new Promise<void>((done) => fake.listen(0, '127.0.0.1', done))
const port = (fake.address() as AddressInfo).port
http.createServer(async (q, s) => {
  let body = ''
  for await (const c of q) body += c
  const { run: change, ...rest } = body ? JSON.parse(body) : {}
  if (change) Object.assign(gh.repos['acme/fernhill'].runs.find((x) => x.id === change.id), change)
  Object.assign(gh, rest)
  s.end(JSON.stringify(gh.log.map((l) => ({ ...l, auth: l.auth === `Bearer ${TOKEN}`, deploy: l.auth === `Bearer ${DEPLOY_TOKEN}` }))))
}).listen(Number(process.env.PORT) + 1, '127.0.0.1')

const { http: client, secrets } = await import('../server/config')
const { createHttp } = await import('../server/core/http')
const lookup = ((_h: string, _o: unknown, cb: (e: null, a: { address: string; family: number }[]) => void) => cb(null, [{ address: '127.0.0.1', family: 4 }])) as never
const local = createHttp({ secrets, lookup, isBlocked: () => false }), real = client.forPlugin
client.forPlugin = (m, hops) => {
  if (m.id !== 'github') return real(m, hops)
  const f = local.forPlugin(m, hops)
  return (url, init) => f(url.replace('https://api.github.com/', `http://api.github.com:${port}/`), init)
}
await import('../server/index')
