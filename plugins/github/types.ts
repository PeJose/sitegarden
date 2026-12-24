// What the server part tells the web part about a repo. Text is one line, cut to length, and still untrusted; there are no addresses, the web part builds its links.
export type RunState = 'running' | 'waiting' | 'passed' | 'failed' | 'cancelled' | 'skipped'
export interface Run { id: number; workflow: number; name: string; title: string; sha: string; who: string; state: RunState; at: number; ms: number | null }
export interface Commit { sha: string; title: string; who: string; at: number }
export interface Pull { number: number; title: string; who: string; draft: boolean; at: number }
export interface Failing { workflow: number; name: string; run: number; at: number }
export interface Details {
  repo: string // owner/name, as GitHub calls it now
  renamed: boolean
  branch: string | null
  at: number | null // the last complete answer
  problem: string | null
  retryAt: number | null
  failing: Failing[]
  runs: Run[] | null // null: not known
  commits: Commit[] | null
  pulls: Pull[] | null
  partial: boolean // GitHub has older runs that were never seen, so a failure may hide there
  morePulls: boolean
  demo?: boolean
}
