export type Status = 'ok' | 'degraded' | 'down' | 'working' | 'paused' | 'unknown'
export type NodeType = 'repo' | 'cms' | 'site' | 'job' | 'db'

export interface LinkItem {
  label: string
  url: string
}

export interface Group {
  id: string
  label: string
}

export interface MockNode {
  id: string
  group: string
  type: NodeType
  name: string
  host: string
  links: LinkItem[]
  notes: string
  checks?: string[] // human description of the mock checks; real nodes have none
  baseMs: number // typical response time for the generated history
  initialStatus: Status
}

export interface MockEdge {
  id: string
  from: string
  to: string
  type: string // webhook | deploy | sync
  label: string
}

export interface CheckState { id: string; status: Status; detail: string | null; at: number; ms: number | null } // a check's latest result

export interface NodeState {
  status: Status
  lastChecked: number // 0 = never
  since: number // when the current status began
  responseMs: number | null
  history: number[] // response times, 0 = failed
  checks: CheckState[]
}

export type Words = Record<string, Partial<Record<Status, string>>> // check id -> its own words for a status, in place of "Slow"
export type Link = 'live' | 'offline' | 'signedout' // whether the statuses are current, and if not, why

// A deploy from one node to another, on its way since t0. played: the demo made it up, the server knows nothing of it.
export interface Deploy { id: string; node: string; to: string | null; edgeId: string | null; t0: number; played?: boolean }
export type FlowResult = 'ok' | 'failed' | 'cancelled' | 'unknown'

export interface EngineState {
  link: Link
  seen: number // when the server was last heard, 0 = never
  nodes: Record<string, NodeState>
  deploys: Deploy[] // under way, as the server says, and those the demo plays
  failed: Record<string, number> // edges whose last deploy failed, and when
  server: { version: string; startedAt: number; problems: { id: string; text: string; since: number }[] } | null // by this device's clock; null: it does not say (older than 1.8.0)
  readOnly: boolean
  demo: boolean // the server runs the mock plugin: the client may play deploys
  words: Words
  updatedAt: number
}
