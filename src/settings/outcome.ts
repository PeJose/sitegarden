import type { Outcome } from '../lib/load'

export type Note = { is: 'slow' | 'failed'; from: number } | { is: 'done' } | null
// What to say once every part has answered or given up; undefined: a later request took over, which speaks for itself. `from`: how old the oldest part on the screen is, 0 when there is nothing.
export function outcome(all: Outcome[], from: number, byHand: boolean): Note | undefined {
  if (all.includes('failed')) return { is: 'failed', from }
  return all.includes('passed') ? undefined : byHand ? { is: 'done' } : null
}
export const oldest = (ats: Iterable<number>) => { const known = [...ats].filter(Boolean); return known.length ? Math.min(...known) : 0 }
