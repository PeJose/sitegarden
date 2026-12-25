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
  deploy?: boolean // whether the node has `deploy:`
}

// A run of the deploy workflow. `attempt` grows when it is run again; `live`: not over yet.
export interface DeployRun { id: number; attempt: number; workflow: number; name: string; title: string; who: string; sha: string; event: string; state: RunState; live: boolean; at: number; ms: number | null }
// What somebody asked for and GitHub has not shown yet. taken: GitHub said yes; lost: its answer never came.
export interface Ask { act: 'deploy' | 'rerun'; by: string; at: number; state: 'sending' | 'taken' | 'lost'; after: number; run: number | null; attempt: number }
export interface DeployDetails {
  repo: string; workflow: string; ref: string
  why: string | null // why nothing can be started
  at: number | null // the last answer about the runs
  problem: string | null
  runs: DeployRun[]
  ask: Pick<Ask, 'act' | 'by' | 'at' | 'state'> | null
  mine: { run: number; attempt: number; by: string; likely: boolean; asked?: number } | null // the last run that was started here; likely: GitHub's answer was lost, so it is not certain; asked: when, if GitHub gave no id for it
  note: { text: string; at: number } | null // how the last wish ended, when no run came of it
  cancelling: number | null
}
export interface Choice { file: string; name: string; why: string | null } // why: why it cannot be chosen
