import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { Hono, type Context, type MiddlewareHandler, type Next } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { compress } from 'hono/compress'
import type { ConfigEstate, Positions } from '../src/gen/types'
import { rngFor } from '../src/gen/rng'
import { TOWER } from '../src/gen/tower'
import { createAlerts } from './alerts'
import { apply, want } from './apply'
import { arrange, arrangement, NoRoom } from './arrange'
import { computePlan, estimateMs, missing } from './plan'
import { createAuth } from './auth'
import { addEstate, authConfig, bootstrap, canEditConfig, bus, db, flows, forgetPosition, host, http, latestYaml, loadGraph, loadPositions, offered, paths, removeLastEstate, savePositions, schemaJson, secretWarnings, secrets, setNode, setPlugin, TokenError, tokenPins, tokenSections, toRenderConfig, validate } from './config'
import { activity, KINDS } from './core/activity'
import { createAudit, type Outcome } from './core/audit'
import { eventsHandler } from './core/events'
import { log } from './core/log'
import { ConfigError, diffGraphs, type Graph, type Issue } from './core/graph'
import { DriftError } from './core/db'
import { createHolder } from './core/holder'
import { createScheduler, nodeStatus } from './core/scheduler'
import { SDK_VERSION, type ActionResult } from './core/sdk'
import { makeEstate } from './mock'
import { createHealth, createSizes } from './health'
import { createUpdates } from './update'
import { createPush, deviceLabel } from './push'
import { ART, DATA, RENDERER, currentRelease, has, hash, writeAtomic } from './store'

export const app = new Hono<{ Variables: { user: string; cache: string; audit: { target?: string; result?: Outcome; detail?: string } } }>()
app.use(compress())
const auth = createAuth({ db, secrets, cfg: authConfig })
app.use(auth.mw)
app.route('/', auth.routes)

// Whoever a request came from. In tailscale mode the browser needs no cookie, so any page open in it could send one: only our own page may.
const who = (c: Context) => (c.get('user') as string | undefined) ?? 'anyone (auth off)'
const reads = (c: Context) => ['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)
app.use(async (c, next) => reads(c) || ['same-origin', 'none', undefined].includes(c.req.header('sec-fetch-site')) ? next() : c.json({ error: 'requests from other sites are refused' }, 403))

// Every other request to the API is an action: it is recorded, and refused in read-only mode, unless it is listed here as harmless.
const HARMLESS = /^\/api\/(refresh|want|plan|update\/check|artifacts\/missing|push(\/\d+(\/test)?)?)$/
const ACTIONS: [method: string, path: RegExp, name: string][] = [
  ['POST', /^\/api\/tokens$/, 'token.create'], ['DELETE', /^\/api\/tokens\/\d+$/, 'token.revoke'], ['POST', /^\/api\/update$/, 'update'], ['PUT', /^\/api\/update$/, 'update.auto'],
  ['POST', /^\/api\/apply$/, 'config.apply'], ['PUT', /^\/api\/plugins\/[a-z-]+$/, 'plugin'], ['POST', /^\/api\/estates$/, 'estate.plant'], ['DELETE', /^\/api\/estates\/last$/, 'estate.remove'],
  ['POST', /^\/api\/arrange$/, 'map.arrange'],
]
export const isOn = (v = '') => !['', '0', 'false', 'off', 'no'].includes(v.trim().toLowerCase())
export const mode = { readOnly: isOn(process.env.SITEGARDEN_READ_ONLY) } // tests change it
export const audit = createAudit({ db, redact: secrets.redact })
const act = async (c: Context, next: Next) => {
  const p = c.req.path, upload = c.req.method === 'PUT' && p.startsWith('/a/') // the tiles of an apply: too many to record
  if (reads(c) || HARMLESS.test(p)) return next()
  const id = /^\/api\/actions\/([\w-]+)$/.exec(p)?.[1], name = id ? (host.action(id) ? id : 'action') : ACTIONS.find(([m, re]) => m === c.req.method && re.test(p))?.[2] ?? 'other'
  const row = upload || (id && host.action(id)?.looks) ? null : audit.begin(who(c), name)
  if (mode.readOnly) {
    if (row) audit.end(row, 'refused', undefined, 'read-only mode')
    return c.json({ error: 'The server is in read-only mode (SITEGARDEN_READ_ONLY), so nothing can be started or changed.' }, 403)
  }
  await next()
  if (!row) return
  const s = c.res.status, said = c.get('audit') as { target?: string; result?: Outcome; detail?: string } | undefined
  audit.end(row, said?.result ?? (s < 400 ? 'done' : s < 500 ? 'refused' : 'failed'), said?.target, said?.detail)
}
app.use('/api/*', act)
app.use('/a/*', act)
const VERSION = (JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../package.json'), 'utf8')) as { version: string }).version
const startedAt = Date.now()
// `map`: whether the config could be loaded. deploy/update.sh takes a version back that cannot load what the one before could.
app.get('/api/health', (c) => c.json({ ok: true, version: VERSION, map: !!graph.get() }, 200, { 'Cache-Control': 'no-store' }))

const demo = () => host.plugins().some((p) => p.id === 'mock' && p.status === 'loaded')
const guard = async (c: Context, next: Next) => canEditConfig(c) ? next() : c.json({ error: 'config changes need an authorized user' }, 403)

// Everything the settings page shows. Plugin failure reasons stay in the log: never `error` or `dir`.
app.get('/api/settings', (c) => {
  const rev = db.latestRev(), r = rev ? db.getRev(rev) : undefined, a = authConfig()
  return c.json({
    version: VERSION, sdk: SDK_VERSION, renderer: RENDERER, demo: demo(), config: r ? { rev: r.rev, at: r.at, source: r.source } : null, plugins: host.plugins().map((p) => ({ id: p.id, version: p.version, status: p.status })), offers: offered().map(({ id, offer, on, secrets }) => ({ id, offer, on, secrets })),
    readOnly: mode.readOnly, signIn: { mode: a.enabled ? a.mode : 'off', user: a.enabled ? who(c).replace(/^token:/, '') : null, by: !a.enabled ? null : isToken(c) ? 'token' : who(c) === 'api' ? 'server' : who(c) === 'owner' ? 'password' : 'tailscale' }, // about whoever asks, nobody else
    deploys: (graph.get()?.nodes ?? []).flatMap((n) => { const d = (n as { deploy?: { workflow: string; ref?: string } }).deploy; return d && !n.mock ? [{ node: n.id, workflow: d.workflow, ref: d.ref ?? null }] : [] }),
  }, 200, { 'Cache-Control': 'no-store' })
})

// Generated API tokens: the value leaves the server once, in the POST response; only its SHA-256 is stored. A generated token cannot manage tokens.
const trusted = (c: Context) => !authConfig().enabled || (!!c.get('user') && !who(c).startsWith('token:'))
const manage = async (c: Context, next: Next) => trusted(c) ? next() : c.json({ error: 'this needs a signed-in user' }, 403)
app.use('/api/tokens*', manage)
app.get('/api/tokens', (c) => c.json(db.tokens(), 200, { 'Cache-Control': 'no-store' }))
app.post('/api/tokens', async (c) => {
  const b = (await c.req.json().catch(() => null)) as { name?: unknown } | null, name = typeof b?.name === 'string' ? b.name.trim() : ''
  if (!name || name.length > 64) return c.json({ error: 'name must be 1-64 characters' }, 400)
  const token = `sg_${randomBytes(32).toString('base64url')}`
  const id = db.addToken(name, createHash('sha256').update(token).digest('hex'), Date.now())
  c.set('audit', { target: name })
  log.info(`[auth] token ${JSON.stringify(name)} created by ${who(c)}`)
  return c.json({ id, name, token }, 201, { 'Cache-Control': 'no-store' })
})
app.delete('/api/tokens/:id', (c) => {
  const id = Number(c.req.param('id')), t = db.tokens().find((x) => x.id === id)
  if (!t || !db.removeToken(id)) return c.json({ error: 'no such token' }, 404)
  c.set('audit', { target: t.name })
  log.info(`[auth] token ${JSON.stringify(t.name)} revoked by ${who(c)}`)
  return c.body(null, 204)
})

export const updates = createUpdates({ db, dir: DATA, current: VERSION, enabled: process.env.SITEGARDEN_UPDATES !== 'off' })
const isJson = (c: Context) => !!c.req.header('content-type')?.startsWith('application/json')
const jsonOnly = async (c: Context, next: Next) => isJson(c) ? next() : c.json({ error: 'send JSON' }, 415)
app.get('/api/update', async (c) => c.json({ ...await updates.info(), readOnly: mode.readOnly }, 200, { 'Cache-Control': 'no-store' }))
app.on(['POST', 'PUT'], '/api/update', manage, guard, jsonOnly)
app.on('POST', '/api/update/check', manage, guard, jsonOnly)
app.post('/api/update', async (c) => {
  const b = (await c.req.json().catch(() => null)) as { version?: unknown } | null
  const refused = await updates.ask(b?.version)
  c.set('audit', { target: refused ? '' : String(b?.version), detail: refused ?? undefined })
  if (refused) return c.json({ error: refused }, 409)
  log.info(`[update] asked by ${who(c)}`)
  return c.json({ ok: true }, 202)
})
app.post('/api/update/check', async (c) => c.json(await updates.check() ? { ok: true } : { ok: true, pending: true }))
app.put('/api/update', async (c) => {
  const b = (await c.req.json().catch(() => null)) as { auto?: unknown } | null
  if (typeof b?.auto !== 'boolean') return c.json({ error: 'auto must be true or false' }, 400)
  updates.setAuto(b.auto)
  c.set('audit', { target: b.auto ? 'on' : 'off' })
  log.info(`[update] automatic updates turned ${b.auto ? 'on' : 'off'} by ${who(c)}`)
  void updateTick()
  return c.json({ ok: true })
})

// Phone notifications. A device belongs to a person, so no API token, generated or not, may add, list or remove one. What may be told follows the config: a login that is no longer allowed gets nothing.
const allowed = (user: string) => { const a = authConfig(); return !a.enabled || (user === 'owner' && !!secrets.value('SITEGARDEN_PASSWORD_HASH')) || (a.mode === 'tailscale' && a.users.some((u) => u.toLowerCase() === user)) }
export const push = createPush({ db, secrets, allowed, subject: process.env.SITEGARDEN_VAPID_SUBJECT, request: http.forPlugin({ id: 'push', permissions: { network: ['*'], secrets: [], actions: [] } }, 0) })
const person = async (c: Context, next: Next) => !authConfig().enabled || (c.get('user') && who(c) !== 'api' && !who(c).startsWith('token:')) ? next() : c.json({ error: 'notifications belong to a signed-in user' }, 403)
const owner = (c: Context) => authConfig().enabled ? who(c).toLowerCase() : null
export const updateTick = async () => { if (!mode.readOnly) await updates.tick() }
app.use('/api/push*', person)
app.get('/api/push', (c) => c.json({ key: push.key(), devices: push.devices(owner(c)).map(({ id, label, created, last_ok }) => ({ id, label, created, last_ok })) }, 200, { 'Cache-Control': 'no-store' }))
app.post('/api/push', jsonOnly, bodyLimit({ maxSize: 8192, onError: (c) => c.json({ error: 'too big' }, 413) }), async (c) => {
  const b = await c.req.json().catch(() => null), r = push.subscribe(owner(c), deviceLabel(c.req.header('user-agent')), b && typeof b === 'object' ? b : null)
  return 'error' in r ? c.json({ error: r.error }, r.status) : c.json(r, 200, { 'Cache-Control': 'no-store' })
})
app.delete('/api/push/:id', (c) => push.remove(owner(c), Number(c.req.param('id'))) ? c.body(null, 204) : c.json({ error: 'no such device' }, 404))
app.post('/api/push/:id/test', jsonOnly, async (c) => {
  const d = push.devices(owner(c)).find((x) => x.id === Number(c.req.param('id')))
  if (!d) return c.json({ error: 'gone' }, 404)
  const outcome = await push.test(d)
  return outcome === 'slow' ? c.json({ ok: true, pending: true }, 202) : outcome === 'ok' ? c.json({ ok: true }) : c.json({ error: outcome ?? 'wait' }, outcome ? 502 : 429)
})

app.get('/schema.json', async (c) => c.json(await schemaJson(latestYaml())))

// What the browser needs to arrange its extensions; nothing secret.
app.get('/api/config', (c) => c.json({ extensions: graph.get()?.extensions ?? {}, plugins: host.plugins().filter((p) => p.status === 'loaded').map((p) => p.id) }, 200, { 'Cache-Control': 'no-cache' }))

app.get('/api/release', (c) => {
  const r = currentRelease()
  return r ? c.json(r, 200, { 'Cache-Control': 'no-cache' }) : c.json({ pending: true }, 503, { 'Cache-Control': 'no-store' })
})

// Content-addressed files (tiles, previews, world JSON): the name is the hash, so they never change.
const TYPE = new Map([['webp', 'image/webp'], ['json', 'application/json'], ['png', 'image/png']])
app.get('/a/:file', (c) => {
  const f = c.req.param('file')
  const file = path.join(ART, f)
  if (!/^[\w.-]+$/.test(f) || !fs.existsSync(file)) return c.text('not found', 404)
  return c.body(fs.readFileSync(file), 200, { 'Content-Type': TYPE.get(f.split('.').pop()!) ?? 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'public, max-age=31536000, immutable' })
})

// A client that renders locally asks which artifacts the server lacks, then uploads them. Names are input hashes, so the content is trusted, not checked: only for authorized clients.
const NAME = /^[\w-][\w.-]*$/, CAP = 20 * 1024 * 1024
app.post('/api/artifacts/missing', guard, async (c) => {
  const b = (await c.req.json().catch(() => null)) as { names?: unknown } | null
  if (!Array.isArray(b?.names) || !b.names.every((n) => typeof n === 'string' && NAME.test(n))) return c.json({ error: 'need names' }, 400)
  return c.json({ missing: b.names.filter((n) => !has(n)) })
})
app.put('/a/:file', guard, bodyLimit({ maxSize: CAP, onError: (c) => c.json({ error: 'too big' }, 413) }), async (c) => {
  const f = c.req.param('file') ?? ''
  if (!NAME.test(f)) return c.json({ error: 'bad name' }, 400)
  writeAtomic(path.join(ART, f), Buffer.from(await c.req.arrayBuffer()))
  return c.json({ ok: true })
})

// A client tells which tiles it is waiting for (visible, not rendered yet); the running apply renders those next and the release event brings them.
app.post('/api/want', async (c) => {
  const b = (await c.req.json().catch(() => null)) as { theme?: string; tiles?: unknown } | null
  if (!b || (b.theme !== 'light' && b.theme !== 'night') || !Array.isArray(b.tiles)) return c.json({ error: 'need theme and tiles' }, 400)
  want(b.tiles.filter((t): t is [number, number, number] => Array.isArray(t) && t.length === 3 && t.every(Number.isInteger)).map(([z, x, y]) => `${b.theme}/${z}/${x}/${y}`))
  return c.json({ ok: true })
})

app.use('/api/apply', guard, jsonOnly)
app.use('/api/estates*', guard)
app.on('POST', '/api/estates', jsonOnly)

// The sections come first: only then is it safe to load the plugins of a token's config, even to look at it.
const isToken = (c: Context) => who(c).startsWith('token:')
const sectionsRefused = (yaml: string) => { const { auth, plugins } = tokenSections(yaml); return plugins ?? auth }
// Config changes are validated and stored as the next revision on top of `base`; the running graph and the map follow.
async function commit(c: Context, yaml: string, source: string, base = db.latestRev(), positions?: Positions) {
  if (isToken(c)) { const no = sectionsRefused(yaml) ?? await tokenPins(await validate(yaml)); if (no) throw new TokenError(no) }
  await validate(yaml)
  const rev = db.storeRev(base, yaml, source)
  if (positions) savePositions({ ...(({ [TOWER]: t }) => t && { [TOWER]: t })(loadPositions()), ...positions }) // an `sg` from before 1.12 knows no watchtower; before the render starts: it must see the positions the client rendered with
  bus.emit('config.applied', { rev, source })
  await reloaded()
  return rev
}
app.onError((e, c) => e instanceof TokenError ? (c.set('audit', { ...c.get('audit'), detail: e.message }), c.json({ error: e.message }, 403)) : e instanceof DriftError ? c.json({ error: 'drift', rev: e.latest }, 409) : e instanceof ConfigError ? c.json({ error: 'invalid config', issues: rejected(e.message, e.issues) }, 422) : (log.error(e), c.text('internal error', 500)))

const clean = (issues: Issue[]) => issues.map((i) => ({ ...i, message: secrets.redact(i.message) }))
// A rejected plan, apply or GUI edit is reported like a failed reload: the log and a config.invalid event.
const rejected = (message: string, issues: Issue[]) => { log.error(`[config] rejected:\n${secrets.redact(message)}`); bus.emit('config.invalid', { message, issues }); return clean(issues) }
// Validation result for a candidate config: the graph, or every issue with its line.
async function check(yaml: string): Promise<{ graph: Graph } | { issues: Issue[] }> {
  try {
    return { graph: await validate(yaml) }
  } catch (e) { if (e instanceof ConfigError) return { issues: rejected(e.message, e.issues) }; throw e }
}
const planId = (baseRev: number, yaml: string) => hash(`${baseRev}:${yaml}`)
const planBody = async (c: Context) => {
  const b = (await c.req.json().catch(() => null)) as { yaml?: unknown; baseRev?: unknown } | null
  return typeof b?.yaml === 'string' && Number.isInteger(b.baseRev) ? { yaml: b.yaml, baseRev: b.baseRev as number } : null
}

// Nothing changes: the candidate is validated and compared with the latest revision.
app.post('/api/plan', async (c) => {
  const b = await planBody(c), rev = db.latestRev()
  if (!b) return c.json({ error: 'need yaml and baseRev' }, 400)
  if (b.baseRev !== rev) return c.json({ error: 'drift', rev }, 409)
  const parts = tokenSections(b.yaml), no = isToken(c) ? parts : null
  if (no?.plugins) return c.json({ error: no.plugins }, 403)
  const r = await check(b.yaml)
  if ('issues' in r) return c.json({ rev, ok: false, issues: r.issues })
  const plan = computePlan(toRenderConfig(r.graph), loadPositions()), todo = missing(plan)
  const refused = no ? [no.auth, await tokenPins(r.graph)].flatMap((m) => m ? [{ message: `applying this will be refused. ${m}` }] : []) : []
  const a = r.graph.auth, signIn = !no && parts.auth ? [{ message: `this changes who may sign in: ${!a.enabled ? 'auth will be OFF, so everyone who can reach the server may do everything' : a.mode === 'password' ? 'with the password' : `through Tailscale, only ${a.users.join(', ') || 'nobody'}`}` }] : []
  return c.json({ rev, ok: true, refused: refused.length > 0, warnings: [...refused, ...signIn, ...secretWarnings(r.graph)], diff: diffGraphs(await validate(latestYaml()), r.graph), render: todo.tiles.length ? { jobs: todo.jobs.length, tiles: todo.tiles.length, ms: estimateMs(todo.jobs, todo.tiles.length) } : { jobs: 0, tiles: 0, ms: 0 }, planId: planId(rev, b.yaml), release: plan.id })
})

app.get('/api/state', (c) => c.json({ rev: db.latestRev(), yaml: latestYaml(), renderer: RENDERER, positions: loadPositions() }, 200, { 'Cache-Control': 'no-store' }))

// The CLI applies exactly what it planned: the plan id is a hash of the base rev and the YAML.
app.post('/api/apply', async (c) => {
  const b = (await c.req.json().catch(() => null)) as { yaml?: unknown; baseRev?: unknown; planId?: unknown; render?: unknown; positions?: unknown } | null
  if (typeof b?.yaml !== 'string' || !Number.isInteger(b.baseRev) || (b.render !== 'server' && b.render !== 'client')) return c.json({ error: 'need yaml, baseRev, planId and render' }, 400)
  const base = b.baseRev as number, rev = db.latestRev()
  if (base !== rev) return c.json({ error: 'drift', rev }, 409)
  if (b.planId !== planId(base, b.yaml)) return c.json({ error: 'plan id does not match the yaml and base rev' }, 400)
  c.set('audit', { target: `on rev ${rev}` })
  const no = isToken(c) ? sectionsRefused(b.yaml) : null
  if (no) throw new TokenError(no)
  const r = await check(b.yaml)
  if ('issues' in r) return c.json({ error: 'invalid config', issues: r.issues }, 422)
  // Comments are config content: only identical text is unchanged; a comment-only edit is stored as a new rev.
  if (b.yaml.trim() === latestYaml().trim()) return c.json({ unchanged: true, rev })
  return c.json({ rev: await commit(c, b.yaml, 'cli', base, b.render === 'client' && b.positions && typeof b.positions === 'object' ? (b.positions as Positions) : undefined) })
})

app.put('/api/plugins/:id', manage, guard, jsonOnly, async (c) => {
  const b = (await c.req.json().catch(() => null)) as { on?: unknown } | null, base = db.latestRev(), o = offered().find((x) => x.id === c.req.param('id'))
  if (typeof b?.on !== 'boolean') return c.json({ error: 'on must be true or false' }, 400)
  if (!o) return c.json({ error: 'no such plugin' }, 404)
  c.set('audit', { target: `${o.id} ${b.on ? 'on' : 'off'}` })
  if (o.on === b.on) return c.json({ rev: base })
  let rev: number
  try { rev = await commit(c, setPlugin(latestYaml(), o.dir, b.on), 'gui', base) } catch (e) {
    const before = await validate(latestYaml()).then(() => null, (x: unknown) => x) // was it wrong already?
    if (e instanceof DriftError || !(before instanceof ConfigError)) throw e
    return c.json({ error: 'stored config is invalid', issues: rejected(before.message, before.issues) }, 422)
  }
  log.info(`[plugins] ${o.id} turned ${b.on ? 'on' : 'off'} by ${who(c)}`)
  return c.json({ rev })
})

// What a plugin lets people start on a node. The browser names the node and, for a run it was shown, its id; what is started comes from the config. `expect` says what the person was shown, so that nothing else is started.
const HTTP = { busy: 409, changed: 409, wait: 429, refused: 422, failed: 502 } as const
app.post('/api/actions/:id', manage, guard, jsonOnly, bodyLimit({ maxSize: 2048, onError: (c) => c.json({ error: 'too big' }, 413) }), async (c, next) => host.action(c.req.param('id') ?? '')?.person ? person(c, next) : next(), async (c) => {
  const def = host.action(c.req.param('id')), b = (await c.req.json().catch(() => null)) as Record<string, unknown> | null
  if (!def) return c.json({ error: 'no such action' }, 404)
  if (!b || typeof b !== 'object' || Object.keys(b).some((k) => !['node', 'run', 'choice', 'expect'].includes(k)) || typeof b.node !== 'string' || (b.run !== undefined && !(Number.isSafeInteger(b.run) && (b.run as number) > 0)) || (b.choice !== undefined && b.choice !== null && typeof b.choice !== 'string') || (b.expect !== undefined && !(b.expect && typeof b.expect === 'object' && Object.values(b.expect).every((v) => typeof v === 'string')))) return c.json({ error: 'need a node, and at most a run, a choice and what was expected' }, 400)
  const node = graph.get()?.nodes.find((n) => n.id === b.node)
  if (!node) return c.json({ error: 'no such node' }, 404)
  c.set('audit', { target: node.id })
  if (demo()) return c.json({ error: 'The map is in demo mode (the mock plugin is on), so nothing is started for real.' }, 409)
  const r: ActionResult = await def.run(node, { run: b.run as number | undefined, choice: b.choice as string | null | undefined, expect: b.expect as Record<string, string> | undefined }, who(c))
  if (r.ok && r.set) await commit(c, setNode(latestYaml(), node.id, r.set), 'gui')
  c.set('audit', { target: r.target ?? node.id, result: r.ok ? (r.lost ? 'unknown' : 'done') : r.why === 'failed' ? 'failed' : 'refused', detail: r.say })
  log.info(`[actions] ${def.id} on ${node.id} by ${who(c)}: ${r.say}`)
  if (def.check) scheduler.recheck(`${def.check}@${node.id}`)
  if (r.ok && r.set) for (const k of scheduler.active()) if (k.endsWith(`@${node.id}`)) scheduler.recheck(k) // the node's other checks may depend on it
  return c.body(secrets.redact(JSON.stringify(r.ok ? { say: r.say, lost: !!r.lost, data: r.data } : { error: r.say })), r.ok ? 200 : HTTP[r.why], { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
})
// What happened, newest first, in pages (`before` is the `next` of the page before). The audit log is part of it only for those who may read it.
app.get('/api/activity', (c) => {
  const { before, kinds, node, estate, limit } = c.req.query(), g = graph.get(), nodes = g?.nodes.filter((n) => (!node || n.id === node) && (!estate || n.group === estate)) ?? [], ids = new Set(nodes.map((n) => n.id))
  const names = nodes.flatMap((n) => [n.id, ...[(n as { repo?: unknown }).repo].filter((r) => typeof r === 'string'), ...(n.links ?? []).flatMap((l) => /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)/i.exec(l.url)?.[1] ?? [])]) // an action on a repo names the repo, not the node
  return c.json({
    readOnly: mode.readOnly, people: trusted(c),
    ...activity(db, {
      before, people: trusted(c), limit: Math.min(Math.max(Math.trunc(Number(limit)) || 100, 1), 200), kinds: kinds === undefined ? KINDS : KINDS.filter((k) => kinds.split(',').includes(k)),
      only: node || estate ? { nodes: [...ids], sources: [...new Map((g?.edges ?? []).filter((e) => e.type === 'deploy' && ids.has(e.to) && !ids.has(e.from)).map((e) => [`${e.from}>${e.to}`, e])).values()], named: (t) => names.some((x) => t === x || t.startsWith(`${x} `) || t.startsWith(`${x}:`)) } : undefined,
    }),
  }, 200, { 'Cache-Control': 'no-store' })
})
// Every deploy the plugins know of, the running ones first. quiet: nodes whose deploys cannot be read now, and why.
const DEPLOYS = 200
app.get('/api/deploys', (c) => {
  const on = scheduler.active(), kinds = host.checks().filter((k) => k.deploys), all = graph.get()?.nodes.flatMap((n) => kinds.filter((k) => on.has(`${k.id}@${n.id}`)).map((k) => ({ n, k }))) ?? []
  const rows = all.flatMap(({ n, k }) => k.deploys!(n, { token: isToken(c) }).map((d) => ({ ...d, id: `${n.id} ${d.id}`, was: d.was && `${n.id} ${d.was}`, node: n.id }))).sort((a, b) => +b.live - +a.live || b.at - a.at)
  const quiet = all.flatMap(({ n, k }) => db.nodeSnapshots(n.id).filter((s) => s.check_id === k.id && s.status === 'unknown').map((s) => ({ node: n.id, why: s.detail })))
  return c.body(secrets.redact(JSON.stringify({ checks: kinds.map((k) => k.id), watched: all.length, quiet, rows: rows.slice(0, DEPLOYS) })), 200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
})
app.get('/api/audit', manage, (c) => c.json({ readOnly: mode.readOnly, entries: audit.list() }, 200, { 'Cache-Control': 'no-store' }))

// Whether the map is laid out around the watchtower, and the one action that does it for a map from before that, or takes it back. It moves every estate and draws the whole map again, so only a person or the server's own token may ask.
const estateIds = () => graph.get()?.groups.map((g) => g.id)
app.get('/api/arrange', (c) => c.json({ ...arrangement(estateIds()), progress: running ? drawing : null, stopped, readOnly: mode.readOnly, may: trusted(c) }, 200, { 'Cache-Control': 'no-store' }))
app.post('/api/arrange', manage, guard, jsonOnly, async (c) => {
  const b = (await c.req.json().catch(() => null)) as { to?: unknown } | null
  if (b?.to !== 'tower' && b?.to !== 'before') return c.json({ error: 'to must be "tower" or "before"' }, 400)
  c.set('audit', { target: b.to === 'tower' ? 'around the watchtower' : 'as it was before' })
  let no: string | null
  try { no = arrange(b.to === 'before', { stopped, ids: estateIds() }) } catch (e) {
    if (e instanceof NoRoom) no = e.message
    else if ((e as NodeJS.ErrnoException).code === 'ENOSPC') no = 'The server\'s disk is full, so nothing was changed.'
    else throw e
  }
  if (no) return c.json({ error: no }, 409)
  log.info(`[map] ${b.to === 'tower' ? 'arranged around the watchtower' : 'put back as it was'} by ${who(c)}`)
  drawing = null
  void runApply()
  return c.json({ ok: true })
})

app.post('/api/estates', async (c) => {
  // An explicit estate in the body is planted as given; an empty body plants a random one.
  const body = isJson(c) ? (await c.req.json().catch(() => null)) as ConfigEstate | null : null
  const taken = (graph.get()?.groups ?? []).map((x) => x.id)
  if (body && (typeof body.id !== 'string' || !Array.isArray(body.nodes) || taken.includes(body.id))) return c.json({ error: 'need a new id and nodes' }, 400)
  const e = body ?? makeEstate(rngFor('plant', Date.now(), Math.random()), taken)
  await commit(c, addEstate(latestYaml(), e), 'gui')
  c.set('audit', { target: e.id })
  return c.json({ id: e.id, nodes: e.nodes.length })
})
app.delete('/api/estates/last', async (c) => {
  const r = removeLastEstate(latestYaml())
  if (!r) return c.json({ error: 'only one estate left' }, 409)
  await commit(c, r.yaml, 'gui')
  c.set('audit', { target: r.id })
  forgetPosition(r.id)
  return c.json({ id: r.id })
})

// Typed events with stored IDs (see core/events.ts). `release` is emitted whenever `current` moves (this process, or `pnpm sg apply` in another).
const key = (r: ReturnType<typeof currentRelease>) => r && `${r.id}:${r.rev}`
app.get('/api/events', eventsHandler(bus, () => key(currentRelease())))
export const graph = createHolder(() => loadGraph(latestYaml()), bus.emit)
export const scheduler = createScheduler({ db, emit: bus.emit, tell: bus.tell, redact: secrets.redact })
export const alerts = createAlerts({ db, push, scheduler, held: flows.arriving, redact: secrets.redact, about: (id) => { const g = graph.get(), n = g?.nodes.find((x) => x.id === id); return g?.groups.find((x) => x.id === n?.group)?.label } })
bus.on(alerts.on)
// How sitegarden itself is doing: a problem shows at the watchtower, and is no part of how many nodes are well.
export const health = createHealth({
  db, dir: DATA, push, redact: secrets.redact, changed: (problems) => bus.emit('server.health', { problems }),
  sample: () => { const { late, idle, slow } = scheduler.behind(); return { late, idle, slow: slow && { name: host.service(slow.check), ms: slow.ms }, map: !!graph.get(), pruned: bus.pruned(), plugins: host.plugins().filter((p) => p.status === 'failed').map((p) => p.id), sources: host.problems(scheduler.active()), undelivered: push.failing().devices > 0 } },
})
const sizes = createSizes(DATA, ART)
app.get('/api/server', async (c) => {
  const s = health.last(), { db: stored, map } = await sizes(), failing = trusted(c) ? push.failing() : null // devices belong to people
  return c.json({ problems: health.problems(), lag: s?.late ?? null, disk: s?.disk ?? null, memory: s?.memory ?? null, archived: bus.pruned(), db: stored, map, checks: scheduler.active().size, undelivered: failing?.devices ? failing : null, update: updates.waiting(), backup: updates.backup() }, 200, { 'Cache-Control': 'no-store' })
})
paths.edges = () => graph.get()?.edges ?? []
paths.followed = (k) => scheduler.active().has(k)
paths.ended = ({ to }) => { if (to) for (const k of scheduler.active()) if (k.endsWith(`@${to}`)) scheduler.recheck(k) } // did the site survive it?
app.post('/api/refresh', async (c) => {
  const b = (await c.req.json().catch(() => null)) as { node?: unknown } | null
  if (b?.node !== undefined && typeof b.node !== 'string') return c.json({ error: 'node must be a node id' }, 400)
  return c.json({ ok: true, queued: scheduler.refresh(b?.node as string | undefined) })
})
// The map's statuses in one read; `lastEventId` comes first so an event emitted meanwhile is replayed by the client, never lost.
const POINTS = 48
app.get('/api/status', (c) => {
  if (!graph.get()) return c.json({ pending: true }, 503, { 'Cache-Control': 'no-store' }) // still starting: "no nodes" would look like an answer
  const lastEventId = db.lastEventId(), live = scheduler.active(), snaps = db.snapshots().filter((s) => live.has(`${s.check_id}@${s.node}`)), nodes: Record<string, unknown> = {}
  const words = Object.fromEntries(host.checks().flatMap((k) => (k.words ? [[k.id, k.words]] : [])))
  for (const n of graph.get()!.nodes) {
    const own = snaps.filter((s) => s.node === n.id), state = nodeStatus(db, n.id, own, scheduler.known(n.id)) // a check removed from the config no longer counts
    const points = (limit: number) => db.history(n.id, limit).filter((r) => live.has(`${r.check_id}@${n.id}`) && !(r.check_id in words) && (r.ms !== null || r.status !== 'ok')).slice(-POINTS)
    let history = points(POINTS)
    if (history.length < POINTS) history = points(500) // some of the newest rows add no point: look further back
    const withMs = own.filter((s) => s.ms !== null).sort((a, b) => b.at - a.at)[0]
    nodes[n.id] = {
      status: state?.status ?? 'unknown', since: state?.since ?? null, lastChecked: own.length ? Math.max(...own.map((s) => s.at)) : null,
      responseMs: withMs && withMs.status === 'ok' ? withMs.ms : null,
      history: history.map((r) => r.status === 'ok' ? r.ms! : 0),
      checks: own.map((s) => ({ id: s.check_id, status: s.status, detail: s.detail, at: s.at, ms: s.ms })),
    }
  }
  return c.json({ lastEventId, demo: demo(), readOnly: mode.readOnly, flows: flows.active(), failed: flows.failed(), server: { version: VERSION, startedAt, now: Date.now(), problems: health.problems() }, words, nodes }, 200, { 'Cache-Control': 'no-store' })
})
// What a check knows about a node beyond its status, for the open card.
app.get('/api/details/:check', (c) => {
  const id = c.req.param('check'), n = graph.get()?.nodes.find((x) => x.id === c.req.query('node')), check = host.checks().find((x) => x.id === id)
  if (!n || !check?.details || !scheduler.active().has(`${id}@${n.id}`)) return c.json({ error: 'no such details' }, 404)
  return c.body(secrets.redact(JSON.stringify(check.details(n, { token: isToken(c) }) ?? null)), 200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
})
let last = key(currentRelease())
const debounce = (ms: number, f: () => void) => { let t: ReturnType<typeof setTimeout>; return () => { clearTimeout(t); t = setTimeout(f, ms) } }

// Apply on startup (a no-op when the current release already matches) and after every config change.
export const engine = { apply } // swapped for a stub in tests
let running = false, again = false, lastProgress = 0
let drawing: { done: number; total: number } | null = null, stopped = false // stopped: the last apply failed
const progress = (done: number, total: number) => { // about four a second, plus the last one
  drawing = { done, total }
  if (done < total && Date.now() - lastProgress < 250) return
  lastProgress = Date.now()
  bus.emit('apply.progress', { rev: db.latestRev(), done, total })
}
async function runApply() {
  if (running) { again = true; return }
  running = true; stopped = false; drawing = null
  try {
    do {
      again = false
      try {
        const s = await engine.apply((m) => log.info(`[apply] ${m}`), () => again, progress)
        log.info(`[apply] ${s.aborted ? 'superseded' : 'done'} in ${s.ms} ms`, s.rendered)
      } catch (e) {
        log.error('[apply] failed, still serving the previous release:', (e as Error).message)
        if (again) continue // something else was asked for meanwhile: that is drawn now
        stopped = true
        bus.emit('apply.failed', { rev: db.latestRev(), message: (e as Error).message }) // the CLI is waiting for this rev
      }
    } while (again)
  } finally { running = false }
}
// A good reload re-plans the checks (plugins were reloaded first) and re-renders. A deploy under way, or a changed workflow, is looked at right away.
const deployOf = () => new Map(graph.get()?.nodes.map((n) => [`deploy@${n.id}`, JSON.stringify((n as { deploy?: unknown }).deploy)]))
const reloaded = () => { const was = deployOf(); return graph.reload().then((ok) => { if (ok) { secretWarnings(graph.get()!).forEach((w) => log.warn(`[secrets] ${w.message}`)); scheduler.set(graph.get()!.nodes, host.checks(), host.configured(graph.get()!.nodes)); new Set([...flows.keep(scheduler.active()), ...[...deployOf()].flatMap(([k, d]) => was.size && was.get(k) !== d ? [k] : [])]).forEach(scheduler.recheck); alerts.keep(graph.get()!.nodes.map((n) => n.id)); void runApply() } }) }

// Built web app next to the API; hashed files under /assets never change, the page itself is always revalidated. Unknown page paths get the app (client-side routes).
const WEB = path.resolve(process.env.SITEGARDEN_WEB ?? path.join(import.meta.dirname, '../dist'))
const found = (file: string, c: Context) => void c.set('cache', file.startsWith(path.join(WEB, 'assets') + path.sep) ? 'public, max-age=31536000, immutable' : 'no-cache')
const web = (h: MiddlewareHandler): MiddlewareHandler => async (c, next) => { const r = await h(c, next), cc = c.get('cache'); if (r instanceof Response && cc) r.headers.set('Cache-Control', cc); return r } // the response exists before onFound runs
const files = web(serveStatic({ root: WEB, onFound: found })), spa = web(serveStatic({ root: WEB, path: 'index.html', onFound: found }))
app.get('*', files)
app.get('*', (c, next) => /^\/(api|a|assets)\//.test(c.req.path) || path.extname(c.req.path) ? next() : spa(c, next))

// Off this machine, auth off exposes everything, and tailscale mode trusts a header anyone on the network could send: only `tailscale serve` on loopback may set it.
export function listenIssue(addr: string, a: { enabled: boolean; mode: string }, insecure: boolean) {
  if (insecure || addr === 'localhost' || addr === '::1' || addr === '[::1]' || /^127\./.test(addr)) return null
  if (!a.enabled) return `refusing to listen on ${addr} with auth off: turn auth on, or set SITEGARDEN_INSECURE=1 to accept the risk`
  return a.mode === 'tailscale' ? `refusing to listen on ${addr} in tailscale auth mode: the Tailscale-User-Login header is only trustworthy on loopback behind tailscale serve; use HOST=127.0.0.1, password mode, or SITEGARDEN_INSECURE=1` : null
}
// Another version than the last time: that is news, but not on the first start of all.
function noteVersion(fresh: boolean) {
  const kv = db.kv('core'), was = kv.get('version')
  if (was === VERSION) return
  kv.set('version', VERSION)
  if (!fresh) bus.emit('app.updated', { version: VERSION, from: typeof was === 'string' ? was : null })
}
export function start(port: number, addr = '127.0.0.1') {
  const fresh = !db.latestRev()
  bootstrap()
  const issue = listenIssue(addr, authConfig(), process.env.SITEGARDEN_INSECURE === '1')
  if (issue) return Promise.reject(new Error(issue))
  const watcher = fs.watch(DATA, debounce(30, () => { const k = key(currentRelease()); if (k && k !== last) { last = k; bus.emit('release', k) } }))
  return new Promise<{ port: number; close(): void }>((resolve) => {
    const server = serve({ fetch: app.fetch, serverOptions: { keepAliveTimeout: 65_000, headersTimeout: 66_000 }, // longer than proxies and browsers keep a connection: closing it first breaks a request that is just being sent
      port, hostname: addr }, (i) => {
      log.info(`[server] http://localhost:${i.port}`)
      db.attempt(() => noteVersion(fresh))
      void reloaded()
      health.start()
      const updateTimer = setInterval(() => void updateTick(), 600_000).unref()
      resolve({ port: i.port, close: () => { clearInterval(updateTimer); health.stop(); watcher.close(); scheduler.stop(); alerts.stop(); push.stop(); server.close() } })
    })
  })
}
