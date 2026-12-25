import { nodes } from '../mock/data'
import { useEngine } from '../live/store'
import { ago, lasted, useNow } from '../lib/time'
import { statusTime } from '../summary'
import { Stale } from './Stale'
import { COLOR } from './Dots'

// The details of the watchtower, in the shape of a node's (useNodeCard).
export function useTowerCard() {
  const link = useEngine((s) => s.link), seen = useEngine((s) => s.seen), server = useEngine((s) => s.server)
  const last = useEngine((s) => Math.max(0, ...nodes.map((n) => s.nodes[n.id]?.lastChecked ?? 0)))
  const now = statusTime({ link, seen }, useNow(5000))
  return {
    name: 'Watchtower',
    bar: <div className="bar" style={{ background: link === 'live' ? COLOR.ok : COLOR.idle }} />,
    head: (
      <div>
        <div className="mono-label accent">SITEGARDEN</div>
        <div className="title">The watchtower</div>
        <div className="sub">sitegarden itself, where the checks start</div>
      </div>
    ),
    facts: (
      <>
        <dl className="kv">
          {server && <><dt>Version</dt><dd>{server.version}</dd><dt>Running for</dt><dd>{lasted(now - server.startedAt)}</dd></>}
          <dt>Last check</dt><dd>{ago(last, now)}</dd>
        </dl>
        {link !== 'live' && <div className="sub"><Stale className="" /></div>}
      </>
    ),
  }
}
