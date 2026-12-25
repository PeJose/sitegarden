import { useEffect, useRef } from 'react'
import { useLoad } from '../lib/load'
import { useNow } from '../lib/time'
import { edges, nodes } from '../mock/data'
import { useEngine } from '../live/store'
import { during } from '../version'
import type { CheckState, NodeState, Status } from '../mock/types'
import type { Extension, Render } from './tree'

// What a web plugin may import (as `@sitegarden/web-sdk`); nothing else under src/ is stable.
export const WEB_SDK_VERSION = '1.4.0'
// useWish(node, what, f): `what` was chosen for the node elsewhere, such as "Deploy…" in the command bar. `f` runs once, to ask the question that a button here asks: it must start nothing by itself.
// The extension says in `takes` what it knows and the check a node must have for it (`{ deploy: 'github' }`), else it is not offered.
export { useWish } from '../select'
// The sheet every list is in, with its text filter: `children` gets `fits(...texts)`, which says whether a row stays, and the chosen one of `sorts`.
export { ListSheet, type ListView } from '../ui/ListSheet'
export type { CheckState, Extension, Render, Status }
export interface WebPluginContext { id: string; add(ext: Extension): void; override(id: string, wrap: (original: Render) => Render): void }
export interface WebPlugin { id: string; register(ctx: WebPluginContext): void }
export const defineWebPlugin = (p: WebPlugin) => p

export const useNodes = (): { id: string; type: string; name: string; group: string }[] => nodes.map((n) => ({ id: n.id, type: n.type, name: n.name, group: n.group }))
export const useStatuses = (): Record<string, Pick<NodeState, 'status' | 'lastChecked' | 'responseMs' | 'checks'>> => useEngine((s) => s.nodes)

// What the server's check `check` says about a node (`details` in its CheckDef). Read again when that check has a new result and once a minute;
// `data` stays while that runs or fails, and is null until the first answer.
export function useDetails<T>(check: string, nodeId: string): { data: T | null; failed: boolean; now: number; reload: () => Promise<void> } {
  const { data, problem, load } = useLoad<T>(`/api/details/${encodeURIComponent(check)}?node=${encodeURIComponent(nodeId)}`)
  const at = useEngine((s) => s.nodes[nodeId]?.checks.find((c) => c.id === check)?.at), now = useNow(60_000)
  const loaded = useRef(false) // useLoad does the first one
  useEffect(() => { if (loaded.current) void load(); loaded.current = true }, [at, now, load])
  return { data, failed: !!problem, now: Date.now(), reload: load as () => Promise<unknown> as () => Promise<void> }
}

export const useEdges = (): { from: string; to: string; type: string }[] => edges.map((e) => ({ from: e.from, to: e.to, type: e.type }))
// demo: nothing is real, the server refuses every action. readOnly: it refuses them because it was told to.
export const useMode = (): { demo: boolean; readOnly: boolean } => { const demo = useEngine((s) => s.demo), readOnly = useEngine((s) => s.readOnly); return { demo, readOnly } }

// Asks the server for one of a plugin's actions, once: it is never sent again by itself. `say` is a sentence to show; `lost`: whether it worked is not known.
export async function act<T = unknown>(action: string, body: { node: string; run?: number; choice?: string | null; expect?: Record<string, string> }): Promise<{ ok: boolean; lost: boolean; say: string; data?: T }> {
  try {
    const { r, j } = await during((async () => {
      const r = await fetch(`/api/actions/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(90_000) })
      return { r, j: await r.json().catch(() => null) as { say?: string; error?: string; lost?: boolean; data?: T } | null }
    })())
    if (r.ok && j) return { ok: true, lost: !!j.lost, say: j.say ?? '', data: j.data }
    if (r.status < 500 || j?.error) return { ok: false, lost: false, say: r.status === 401 ? 'You are not signed in any more.' : j?.error === 'drift' ? 'The config was changed by somebody else at the same moment. Try again.' : j?.error ?? 'That did not work.' }
  } catch { /* no answer */ }
  return { ok: false, lost: true, say: 'The server did not answer, so it is not known whether this worked. Wait a moment and look here before you try again.' }
}
