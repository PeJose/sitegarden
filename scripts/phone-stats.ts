export interface Sample { gaps: number[]; draws: number; blank: number; renders: number }
export interface Row { scenario: string; frames: number; p50: number; p95: number; max: number; slow: number; draws: number; blank: number; renders: number; ok: boolean }

export const BUDGET = { p95: 20, blank: 0 }

export function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)] ?? 0
}

export function summarize(scenario: string, { gaps, draws, blank, renders }: Sample): Row {
  const round = (n: number) => Math.round(n * 10) / 10
  const p95 = round(percentile(gaps, 95))
  return {
    scenario, frames: gaps.length, p50: round(percentile(gaps, 50)), p95, max: round(Math.max(0, ...gaps)),
    slow: gaps.filter((g) => g > BUDGET.p95).length, draws, blank, renders,
    ok: gaps.length > 0 && draws > 0 && p95 <= BUDGET.p95 && blank <= BUDGET.blank,
  }
}
