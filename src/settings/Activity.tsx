import { doing, RESULT, type PersonEntry } from '../activity'
import { useLoad } from '../lib/load'
import { ago } from '../lib/time'
import { ACTIVITY, openList } from '../lists'
import { Group, NotYet } from './bits'

const FEW = 3
// The last things that were started or changed from here, by whom. All of them are in the Activity list.
export function Activity({ token }: { token: boolean }) {
  const { data, problem, slow, load } = useLoad<{ entries: PersonEntry[] }>('/api/audit', true)
  return (
    <Group title="Who did what" className="log">
      {!data ? <NotYet problem={problem} slow={slow} token={token} what="this list" to="see this" again={load} /> : !data.entries.length && <p className="muted note">Nothing yet.</p>}
      {data?.entries.slice(0, FEW).map((e) => (
        <div key={`${e.at} ${e.action} ${e.who}`} className="irow">
          <span className="entry"><b>{doing(e.action, e.target)}</b>
            <span className="muted">{e.who} · <time dateTime={new Date(e.at).toISOString()} title={new Date(e.at).toLocaleString()}>{ago(e.at)}</time>{e.times > 1 && ` · ${e.times} times`}{e.detail && ` · ${e.detail}`}</span></span>
          <span className={`muted${e.result === 'done' ? '' : ' odd'}`}>{RESULT[e.result]}</span>
        </div>
      ))}
      {!!data?.entries.length && <button className="feed-more" onClick={() => openList(ACTIVITY, 'people')}>All of it is in Activity →</button>}
    </Group>
  )
}
