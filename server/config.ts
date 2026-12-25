import fs from 'node:fs'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { Context } from 'hono'
import YAML from 'yaml'
import type { Config, ConfigEstate, Positions } from '../src/gen/types'
import { jsonSchema, parseGraph, type Graph } from './core/graph'
import { openDb } from './core/db'
import { createBus } from './core/events'
import { createFlows, type Flow, type FlowResult } from './core/flows'
import { createHttp } from './core/http'
import { log, sink } from './core/log'
import { createSecrets } from './core/secrets'
import { createHost, offers, withDemo } from './core/plugins'
import { art, currentRelease, DATA, writeAtomic } from './store'

export const CONFIG_FILE = path.resolve(process.env.SITEGARDEN_CONFIG ?? path.join(import.meta.dirname, '../sitegarden.yaml'))
const POSITIONS = path.join(DATA, 'positions.json') // layout results live apart from the YAML so it stays human

// One db per process: the event bus and every plugin's store share it.
export const db = openDb(path.join(DATA, 'sitegarden.db'))
export const secrets = createSecrets()
sink.redact = secrets.redact
export const bus = createBus(db, secrets.redact)
// Declared secrets that have no value: not an error, `sg plan` and the log say so.
export const secretWarnings = (g: Graph) => secrets.missing(Object.keys(g.secrets))
export const http = createHttp({ secrets })
// `edges`, `ended` and `followed` are filled in by app.ts, which has the running graph.
export const paths: { edges: () => Graph['edges']; ended: (f: Flow, result: FlowResult) => void; followed: (check: string) => boolean } = { edges: () => [], ended: () => {}, followed: () => true }
export const flows = createFlows({ db, emit: bus.emit, tell: bus.tell, edges: () => paths.edges(), ended: (f, r) => paths.ended(f, r), followed: (k) => paths.followed(k) })
export const host = createHost({ baseDir: path.dirname(CONFIG_FILE), db, http, emit: bus.emit, flows })
let loaded = ''
const pluginList = (text: string) => {
  try { const l = (YAML.parse(text) as { plugins?: unknown } | null)?.plugins; return withDemo(Array.isArray(l) ? l.filter((x): x is string => typeof x === 'string') : [], path.dirname(CONFIG_FILE)) } catch { return [] } // a syntax error is reported by parseGraph
}
// The plugin list lives in the config itself, so it is read first; the set is reloaded only when the list changes.
export async function loadPlugins(text = fs.readFileSync(CONFIG_FILE, 'utf8')) {
  const list = pluginList(text)
  if (JSON.stringify(list) !== loaded) { loaded = JSON.stringify(list); await host.load(list) }
}
export async function loadGraph(text: string): Promise<Graph> {
  await loadPlugins(text)
  return parseGraph(text, CONFIG_FILE, host.nodeTypes(), host.shorthands(), host.checkTypes())
}

// Parses a candidate config with the server's plugins. A candidate that changes `plugins:` is checked in a throwaway host, so nothing it registers stays.
export async function validate(text: string): Promise<Graph> {
  const list = pluginList(text)
  if (JSON.stringify(list) === loaded) return parseGraph(text, CONFIG_FILE, host.nodeTypes(), host.shorthands(), host.checkTypes())
  const tmp = createHost({ baseDir: path.dirname(CONFIG_FILE), db, http })
  try { await tmp.load(list); return parseGraph(text, CONFIG_FILE, tmp.nodeTypes(), tmp.shorthands(), tmp.checkTypes()) } finally { await tmp.unloadAll() }
}

// The server's config state is the latest revision in the store; the file is only read once, to bootstrap rev 1.
export const latestYaml = () => db.getRev(db.latestRev())!.yaml
// Auth settings of the latest revision, re-read only when the text changes. Fails closed: a config that cannot be read, or an `auth:` that is not a map, means auth on with nobody allowed.
let authFor = '', authNow: Graph['auth']
export function authConfig(): Graph['auth'] {
  const y = latestYaml()
  if (y !== authFor) {
    authFor = y
    try {
      const raw = (YAML.parse(y) as { auth?: unknown } | null)?.auth, a = (raw && typeof raw === 'object' ? raw : { enabled: raw !== undefined }) as { enabled?: unknown; mode?: unknown; users?: unknown }
      authNow = { enabled: a.enabled !== undefined && a.enabled !== false, mode: a.mode === 'password' ? 'password' : 'tailscale', users: Array.isArray(a.users) ? a.users.filter((u): u is string => typeof u === 'string') : [] }
    } catch { authNow = { enabled: true, mode: 'tailscale', users: [] } }
  }
  return authNow
}
// The one check point for config changes: with auth on, the request must have a user (the auth middleware sets it).
export const canEditConfig = (c: Context) => !authConfig().enabled || !!c.get('user')
// What a generated API token may not change, as it could get a deploy started that way (it may not start one itself): who may sign in, which code
// the server loads, and what Deploy starts. Says what to do instead; null when there is nothing of it.
export class TokenError extends Error {}
const OR = 'or apply this with the server\'s own token (SITEGARDEN_API_TOKEN).'
export function tokenSections(yaml: string): { auth: string | null; plugins: string | null } {
  let was: Record<string, unknown> | null = null, is: Record<string, unknown> | null = null
  try { is = YAML.parse(yaml); was = YAML.parse(latestYaml()) } catch { /* text that is no YAML is reported by parseGraph; next to an unreadable stored config everything is a change */ }
  const differs = (k: string) => !isDeepStrictEqual(is?.[k], was?.[k])
  return { auth: differs('auth') ? `A generated API token may not change "auth:". Leave that section as it is, ${OR}` : null, plugins: differs('plugins') ? `A generated API token may not change "plugins:". Turn the plugin on or off in Settings, ${OR}` : null }
}
const pin = (n: Graph['nodes'][number] & { deploy?: unknown; repo?: unknown }) => n.deploy && !n.mock ? { deploy: n.deploy, repo: n.repo ?? (n.links ?? []).map((l) => l.url).filter((u) => /^https:\/\/github\.com\//i.test(u)).sort() } : null
export async function tokenPins(g: Graph): Promise<string | null> {
  const was = new Map((await validate(latestYaml()).then((x) => x.nodes, () => [])).map((n) => [n.id, pin(n)]))
  const ids = g.nodes.filter((n) => !isDeepStrictEqual(pin(n), was.get(n.id) ?? null)).map((n) => `"${n.id}"`)
  return ids.length ? `A generated API token may not change what is deployed from ${ids.length > 5 ? `${ids.slice(0, 5).join(', ')} and ${ids.length - 5} more` : ids.join(', ')} (deploy, or the repo of a node with it). Choose the workflow in the app, ${OR}` : null
}
export function bootstrap() {
  if (!fs.existsSync(CONFIG_FILE)) return
  const rev = db.latestRev()
  if (rev) log.info(`[config] config file ignored, server is at rev ${rev}: use sg apply`)
  else { db.storeRev(0, fs.readFileSync(CONFIG_FILE, 'utf8'), 'bootstrap'); log.info(`[config] imported ${CONFIG_FILE} as rev 1`) }
}
export const schemaJson = async (text?: string) => { await loadPlugins(text); return jsonSchema(host.nodeTypes(), host.checkTypes()) }

// What the render pipeline and the mock UI read: nodes and edges nested per group, mock fields flattened back onto the node.
export function toRenderConfig(g: Graph): Config {
  const drop = new Set(['checks', 'deploy', ...host.shorthands().map((s) => s.field)]) // the UI wants the final links and mock.checks, not the config that produced them
  const home = new Map(g.nodes.map((n) => [n.id, n.group]))
  return {
    accountSeed: g.world.seed,
    estates: g.groups.map((x) => ({
      id: x.id, label: x.label,
      nodes: g.nodes.filter((n) => n.group === x.id).map(({ group: _group, mock, ...n }) => { drop.forEach((k) => delete (n as Record<string, unknown>)[k]); return { ...n, ...mock } }),
      edges: g.edges.filter((e) => home.get(e.from) === x.id),
    })),
  }
}
export const loadConfig = async () => toRenderConfig(await loadGraph(latestYaml()))
// The places in a file; null when there are none, because it is missing, cut off or something else.
function placesIn(file: string, of: (json: any) => unknown = (x) => x): Positions | null {
  try {
    const p = of(JSON.parse(fs.readFileSync(file, 'utf8')))
    const all = p && typeof p === 'object' && !Array.isArray(p) ? Object.entries(p as Positions).filter(([, at]) => Number.isFinite(at?.x) && Number.isFinite(at?.y)) : []
    return all.length ? Object.fromEntries(all) : null
  } catch { return null }
}
// Without the file the published map still knows where everything stands. Only when there is none either is it a new map: else a lost file would move every estate and draw all of it again.
export function loadPositions(): Positions {
  const own = placesIn(POSITIONS)
  if (own) return own
  const r = currentRelease()
  return (r?.world ? placesIn(art(r.world), (w) => w.positions) : null) ?? {}
}
export const savePositions = (p: Positions) => writeAtomic(POSITIONS, JSON.stringify(p), true)

// Edits take and give YAML text and keep its comments and layout.
function edit<T extends object | null>(text: string, f: (doc: YAML.Document) => T): { yaml: string; out: T } {
  const doc = YAML.parseDocument(text)
  const out = f(doc)
  return { yaml: doc.toString({ lineWidth: 0 }), out }
}
// The list under `key`, made when it is missing or has nothing under it.
function seq(doc: YAML.Document, key: string) {
  const old = doc.get(key, true) as YAML.Node | undefined
  if (old && !(YAML.isScalar(old) && old.value === null)) return old as YAML.YAMLSeq
  const list = new YAML.YAMLSeq()
  if (old) Object.assign(list, { commentBefore: [old.commentBefore, old.comment].filter(Boolean).join('\n') || undefined })
  doc.set(key, list)
  return list
}
const MOCK = ['checks', 'baseMs', 'initialStatus']
export const addEstate = (text: string, e: ConfigEstate) => edit(text, (doc) => {
  const add = (key: string, item: unknown) => seq(doc, key).add(doc.createNode(item))
  add('groups', { id: e.id, label: e.label })
  for (const n of e.nodes) {
    const mock = Object.fromEntries(MOCK.filter((k) => k in n).map((k) => [k, n[k]]))
    add('nodes', { id: n.id, type: n.type, group: e.id, ...Object.fromEntries(Object.entries(n).filter(([k]) => !['id', 'type', ...MOCK].includes(k))), mock })
  }
  for (const x of e.edges) add('edges', x)
  return {}
}).yaml
// Adds a bundled plugin to `plugins:`, or takes it out.
const configDir = path.dirname(CONFIG_FILE)
export const setPlugin = (text: string, dir: string, on: boolean) => edit(text, (doc) => {
  const list = seq(doc, 'plugins'), here = (item: unknown) => { const v = YAML.isScalar(item) ? item.value : item; return typeof v === 'string' && path.resolve(configDir, v) === dir }
  if (!on) list.items = list.items.filter((x) => !here(x))
  else if (!list.items.some(here)) { const rel = path.relative(configDir, dir); list.add(doc.createNode(rel.startsWith('.') ? rel : `./${rel}`)) }
  return {}
}).yaml
// Sets fields on a node; null takes one out.
export const setNode = (text: string, id: string, set: Record<string, unknown>) => edit(text, (doc) => {
  const node = seq(doc, 'nodes').items.find((n) => YAML.isMap(n) && n.get('id') === id) as YAML.YAMLMap | undefined
  if (!node) throw new Error(`no node "${id}" in the config`)
  for (const [k, v] of Object.entries(set)) if (v === null) node.delete(k); else node.set(k, doc.createNode(v))
  return {}
}).yaml
// Bundled plugins with a switch in Settings, and whether their secrets have values (never the values).
export const offered = () => offers().map((o) => ({ id: o.id, dir: o.dir, offer: o.offer, on: pluginList(latestYaml()).some((e) => path.resolve(configDir, e) === o.dir), secrets: o.secrets.map((name) => ({ name, state: secrets.state(name) })) }))
// null when only one group is left
export function removeLastEstate(text: string): { yaml: string; id: string } | null {
  const r = edit<{ id: string } | null>(text, (doc) => {
    const groups = seq(doc, 'groups'), nodes = seq(doc, 'nodes'), edges = seq(doc, 'edges')
    if (groups.items.length < 2) return null
    const id = (groups.items.pop() as YAML.YAMLMap).get('id') as string
    const gone = new Set(nodes.items.filter((n) => (n as YAML.YAMLMap).get('group') === id).map((n) => (n as YAML.YAMLMap).get('id')))
    nodes.items = nodes.items.filter((n) => !gone.has((n as YAML.YAMLMap).get('id')))
    edges.items = edges.items.filter((x) => !gone.has((x as YAML.YAMLMap).get('from')) && !gone.has((x as YAML.YAMLMap).get('to')))
    return { id }
  })
  return r.out && { yaml: r.yaml, id: r.out.id }
}
export function forgetPosition(id: string) { const p = loadPositions(); delete p[id]; savePositions(p) }
