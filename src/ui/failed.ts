import { edges, nodeById } from '../mock/data'
import { ago } from '../lib/time'

// Why the paths at a node are red, in words: one sentence for each path that leaves it or leads to it.
export const failedAt = (nodeId: string, failed: Record<string, number>, now: number): string[] =>
  Object.entries(failed).flatMap(([id, at]) => {
    const e = edges.find((x) => x.id === id && (x.from === nodeId || x.to === nodeId))
    return e ? [`The last deploy ${e.from === nodeId ? `to ${nodeById(e.to)?.name ?? e.to}` : `from ${nodeById(e.from)?.name ?? e.from}`} failed ${ago(at, now)}. The path stays red until one gets through.`] : []
  })
