import type { z } from 'zod'
import type { HttpInit, HttpResponse } from './http'
import type { SecretState } from './secrets'

export const SDK_VERSION = '1.4.0'

export type Disposer = () => void
export type Status = 'ok' | 'degraded' | 'down' | 'working' | 'paused' | 'unknown'
export interface CheckNode { id: string; type: string; [k: string]: unknown }
// ms: response time, when the check measured one. same: nothing changed since the last result, so with the same status and detail only its time is stored.
export interface CheckResult { status: Status; detail?: string; ms?: number; same?: boolean }
type Maybe<T> = T | undefined | Promise<T | undefined>
// Runs once per node of the listed types (every node when `nodeTypes` is left out) that `when` accepts.
export interface CheckDef {
  id: string
  every: string
  nodeTypes?: string[]
  when?(node: CheckNode): boolean
  // One node at a time: for a check whose runs all wait for the same service, so that they never take more than one place among the running checks.
  serial?: boolean
  // Short words for a status this check causes ("CI failing"), in place of "Slow". A check with words measures no time, so its failures are no points in the graph.
  words?: Partial<Record<Status, string>>
  // `asked`: somebody pressed "Check now". Returning nothing means there was no reason to look yet: nothing is stored.
  run(node: CheckNode, info: { asked: boolean }): Maybe<CheckResult>
  // What the node's card shows, as JSON for the web part's `useDetails`. Read from memory or the store: it runs while someone waits.
  details?(node: CheckNode): unknown
}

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
  store: { kv: { get(key: string): unknown; set(key: string, value: unknown): void; delete(key: string): void }; cache: { get(key: string): { value: unknown; fetched_at: number } | undefined; set(key: string, value: unknown): void } }
  emit(type: string, data: unknown): void
  // The only way out to the network: limited to the manifest's permissions.network, `${secret:NAME}` in the URL and headers only for permissions.secrets, internal addresses blocked.
  http(url: string, init?: HttpInit): Promise<HttpResponse>
  // Whether a secret of permissions.secrets has a value; `unreadable`: its file is there but cannot be read.
  secret(name: string): SecretState
}
export interface Plugin { id: string; register(ctx: PluginContext): void | Promise<void> }
export const definePlugin = (p: Plugin) => p
