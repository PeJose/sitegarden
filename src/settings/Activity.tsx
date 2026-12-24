import { useState } from 'react'
import { useLoad } from '../lib/load'
import { ago } from '../lib/time'
import { LoadFailed } from './LoadFailed'

interface Entry { id: number; at: number; who: string; action: string; target: string; result: 'asked' | 'done' | 'refused' | 'failed' | 'unknown'; detail: string | null; times: number }
const FEW = 8
const WHAT: Record<string, string> = {
  deploy: 'Deploy', rerun: 'Run failed jobs again', cancel: 'Cancel a deploy', 'deploy-options': 'Look up workflows', 'deploy-setup': 'Choose the deploy workflow', 'token.create': 'Create an API token', 'token.revoke': 'Revoke an API token',
  update: 'Update', 'update.auto': 'Automatic updates', 'config.apply': 'Change the config', plugin: 'Plugin', 'estate.plant': 'Plant an estate', 'estate.remove': 'Remove an estate',
}
const RESULT = { asked: 'no result noted', done: 'done', refused: 'refused', failed: 'failed', unknown: 'result not known' }

// What was started or changed from here, by whom; also what was refused.
export function Activity() {
  const { data, problem, load } = useLoad<{ readOnly: boolean; entries: Entry[] }>('/api/audit'), [all, setAll] = useState(false)
  return (
    <div className="group log">
      <div className="mono-label">WHO DID WHAT</div>
      {data?.readOnly && <p className="note">Read-only mode is on (SITEGARDEN_READ_ONLY): nothing can be started or changed from here.</p>}
      {problem === 'denied' ? <p className="muted">Sign in to see this.</p> : problem ? <LoadFailed what="this list" again={load} /> : !data ? <p className="muted">Loading…</p> : !data.entries.length && <p className="muted note">Nothing yet.</p>}
      {(all ? data?.entries : data?.entries.slice(0, FEW))?.map((e) => (
        <div key={e.id} className="irow">
          <span className="entry"><b>{WHAT[e.action] ?? 'Something else'}{e.target && `: ${e.target}`}</b>
            <span className="muted">{e.who} · <time dateTime={new Date(e.at).toISOString()} title={new Date(e.at).toLocaleString()}>{ago(e.at)}</time>{e.times > 1 && ` · ${e.times} times`}{e.detail && ` · ${e.detail}`}</span></span>
          <span className={`muted${e.result === 'done' ? '' : ' odd'}`}>{RESULT[e.result]}</span>
        </div>
      ))}
      {(data?.entries.length ?? 0) > FEW && <button className="feed-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show the last ${data!.entries.length}`}</button>}
    </div>
  )
}
