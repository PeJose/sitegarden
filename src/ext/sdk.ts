import { useEffect, useRef } from 'react'
import { useLoad } from '../lib/load'
import { useNow } from '../lib/time'
import { nodes } from '../mock/data'
import { useEngine } from '../live/store'
import type { CheckState, NodeState, Status } from '../mock/types'
import type { Extension, Render } from './tree'

// What a web plugin may import (as `@sitegarden/web-sdk`); nothing else under src/ is stable.
export const WEB_SDK_VERSION = '1.1.0'
export type { CheckState, Extension, Render, Status }
export interface WebPluginContext { id: string; add(ext: Extension): void; override(id: string, wrap: (original: Render) => Render): void }
export interface WebPlugin { id: string; register(ctx: WebPluginContext): void }
export const defineWebPlugin = (p: WebPlugin) => p

export const useNodes = (): { id: string; type: string; name: string; group: string }[] => nodes.map((n) => ({ id: n.id, type: n.type, name: n.name, group: n.group }))
export const useStatuses = (): Record<string, Pick<NodeState, 'status' | 'lastChecked' | 'responseMs' | 'checks'>> => useEngine((s) => s.nodes)

// What the server's check `check` says about a node (`details` in its CheckDef). Read again when that check has a new result and once a minute;
// `data` stays while that runs or fails, and is null until the first answer.
export function useDetails<T>(check: string, nodeId: string): { data: T | null; failed: boolean; now: number } {
  const { data, problem, load } = useLoad<T>(`/api/details/${encodeURIComponent(check)}?node=${encodeURIComponent(nodeId)}`)
  const at = useEngine((s) => s.nodes[nodeId]?.checks.find((c) => c.id === check)?.at), now = useNow(60_000)
  const loaded = useRef(false) // useLoad does the first one
  useEffect(() => { if (loaded.current) void load(); loaded.current = true }, [at, now, load])
  return { data, failed: !!problem, now: Date.now() }
}
