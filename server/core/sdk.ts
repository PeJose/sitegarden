import type { z } from 'zod'
import type { HttpInit, HttpResponse } from './http'
import type { FlowResult, FlowStart, Outcome, Pulse } from './flows'
import type { SecretState } from './secrets'

export const SDK_VERSION = '1.8.0'

export type Disposer = () => void
export type Status = 'ok' | 'degraded' | 'down' | 'working' | 'paused' | 'unknown'
// One run of a deploy, for the list of all deploys. `state` ends as passed, failed or something else in one word; `live`: it is not over. ms: how long it took. url: where to read more. by: who started it here. id: its own in the plugin. was: the id it had before the service gave it one, so that its row stays where it is.
export interface DeployRow { id: string; title: string; name: string; branch: string; who: string; state: string; live: boolean; at: number; ms: number | null; url: string; by?: string; was?: string }
export interface CheckNode { id: string; type: string; [k: string]: unknown }
// soon: run again in this many milliseconds, when that is earlier than `every` says.
// ms: response time, when the check measured one. same: nothing changed since the last result, so with the same status and detail only its time is stored.
export interface CheckResult { status: Status; detail?: string; ms?: number; same?: boolean; soon?: number }
type Maybe<T> = T | undefined | Promise<T | undefined>
// Runs once per node of the listed types (every node when `nodeTypes` is left out) that `when` accepts.
export interface CheckDef {
  id: string
  every: string
  nodeTypes?: string[]
  when?(node: CheckNode): boolean
  // One node at a time: for a check whose runs all wait for the same service, so that they never take more than one place among the running checks.
  // Checks that name the same line share that one place.
  serial?: boolean | string
  // Short words for a status this check causes ("CI failing"), in place of "Slow". A check with words measures no time, so its failures are no points in the graph.
  words?: Partial<Record<Status, string>>
  // `asked`: somebody pressed "Check now". Returning nothing means there was no reason to look yet: nothing is stored.
  run(node: CheckNode, info: { asked: boolean }): Maybe<CheckResult>
  // What the node's card shows, as JSON for the web part's `useDetails`. Read from memory or the store: it runs while someone waits.
  details?(node: CheckNode, to: { token: boolean }): unknown // token: a generated API token asks, so leave out who did what
  // The deploys of the node this check knows, for the list of all deploys. Also from memory or the store.
  deploys?(node: CheckNode, to: { token: boolean }): DeployRow[]
}

// Something a person may start on a node (`POST /api/actions/<id>`). The host lets in who may, refuses it in read-only and demo mode and writes the audit log.
export interface ActionDef {
  id: string // must be in permissions.actions
  person?: boolean // only signed-in people, not the server's own API token
  check?: string // this check of the node runs right after it
  looks?: boolean // changes nothing, so it is not in the audit log
  // `run`, `choice` and `expect` come from the browser: trust none. `expect`: what the person was shown, only to be compared with the config, never to choose anything. `by`: who asks.
  run(node: CheckNode, input: { run?: number; choice?: string | null; expect?: Record<string, string> }, by: string): Promise<ActionResult>
}
// say: one plain sentence for whoever asked. target: what it was about, for the audit log. set: fields to store on the node as a new config revision (null removes one).
// lost: the request was sent but its answer never came, so it may or may not have worked. busy, wait: not now. changed: the config is not what `expect` says. refused: not like this. failed: the other side did not do it.
export type ActionResult = { say: string; target?: string } & ({ ok: true; lost?: boolean; data?: unknown; set?: Record<string, unknown> } | { ok: false; why: 'busy' | 'wait' | 'changed' | 'refused' | 'failed' })

export interface Link { label: string; url: string }
// A short config field on a node type that expands into links when the config loads.
export interface ShorthandDef { nodeType: string; field: string; schema: z.ZodType; links(value: any, node: CheckNode): Link[] }

export type CheckRunContext = PluginContext & { index: number } // index: the entry's position in the node's `checks:`
// A check type configured per node under `checks:`; `schema` adds fields to the standard `type` and `every` (default 5m).
export interface CheckTypeDef { type: string; schema: z.ZodRawShape; run(config: any, node: CheckNode, ctx: CheckRunContext): CheckResult | Promise<CheckResult> }

export interface PluginContext {
  id: string
  // A new node type with its extra config fields.
  registerNodeType(type: string, fields?: z.ZodRawShape): Disposer
  // More config fields on a node type some plugin already registered.
  registerSchema(nodeType: string, fields: z.ZodRawShape): Disposer
  registerCheck(check: CheckDef): Disposer
  // Also accepts `field` on the node type; its links come before the node's explicit ones.
  registerShorthand(def: ShorthandDef): Disposer
  registerCheckType(def: CheckTypeDef): Disposer
  registerAction(def: ActionDef): Disposer
  // A service the plugin's checks depend on. `problem`: one plain sentence while it cannot be used, else null; asked once a minute, so it answers from memory.
  // The watchtower shows it when it lasts and a check of the plugin runs.
  registerSource(def: { name: string; problem(): string | null }): Disposer
  // Something under way at a node, shown on the map along its `deploy` edges until it is finished. Starting or finishing it again does nothing.
  // `open`: the ids of what is on its way from a node; it is kept over a restart, and ends by itself when the check is gone from the config.
  // `pulse`: something that is over at once, such as a webhook that arrived: a short flash along the node's edges of that type, for whoever looks at the map now. Nothing is stored.
  // `last`: how the last finished one went, for what came and went between two looks and was never started here. Its path is red after a failure (`ok: false`) until an ok, or until `ok: null`: nobody can say any more. After a cancelled one say nothing, so what is known stands. `finish` says `ok` and `failed` by itself. Saying the same again does nothing.
  flows: { start(f: FlowStart): void; finish(id: string, node: string, result: FlowResult, t1?: number): void; open(node: string): string[]; pulse(p: Pulse): void; last(o: Outcome): void }
  store: { kv: { get(key: string): unknown; set(key: string, value: unknown): void; delete(key: string): void }; cache: { get(key: string): { value: unknown; fetched_at: number } | undefined; set(key: string, value: unknown): void } }
  emit(type: string, data: unknown): void
  // The only way out to the network: limited to the manifest's permissions.network, `${secret:NAME}` in the URL and headers only for permissions.secrets, internal addresses blocked.
  http(url: string, init?: HttpInit): Promise<HttpResponse>
  // Whether a secret of permissions.secrets has a value; `unreadable`: its file is there but cannot be read.
  secret(name: string): SecretState
}
export interface Plugin { id: string; register(ctx: PluginContext): void | Promise<void> }
export const definePlugin = (p: Plugin) => p
