import { doing, RESULT, type PersonEntry } from '../activity'
import { useLoad } from '../lib/load'
import { ago } from '../lib/time'
import { ACTIVITY, openList } from '../lists'
import { LoadFailed } from './LoadFailed'

const FEW = 3
// The last things that were started or changed from here, by whom. All of them are in the Activity list.
export function Activity() {
  const { data, problem, load } = useLoad<{ readOnly: boolean; entries: PersonEntry[] }>('/api/audit')
  return (
    <div className="group log">
      <div className="mono-label">WHO DID WHAT</div>
      {data?.readOnly && <p className="note">Read-only mode is on (SITEGARDEN_READ_ONLY): nothing can be started or changed from here.</p>}
      {problem === 'denied' ? <p className="muted">Sign in to see this.</p> : problem ? <LoadFailed what="this list" again={load} /> : !data ? <p className="muted">Loading…</p> : !data.entries.length && <p className="muted note">Nothing yet.</p>}
      {data?.entries.slice(0, FEW).map((e) => (
        <div key={`${e.at} ${e.action} ${e.who}`} className="irow">
          <span className="entry"><b>{doing(e.action, e.target)}</b>
            <span className="muted">{e.who} · <time dateTime={new Date(e.at).toISOString()} title={new Date(e.at).toLocaleString()}>{ago(e.at)}</time>{e.times > 1 && ` · ${e.times} times`}{e.detail && ` · ${e.detail}`}</span></span>
          <span className={`muted${e.result === 'done' ? '' : ' odd'}`}>{RESULT[e.result]}</span>
        </div>
      ))}
      {(data?.entries.length ?? 0) > FEW && <button className="feed-more" onClick={() => openList(ACTIVITY, 'people')}>All of it is in Activity →</button>}
    </div>
  )
}
