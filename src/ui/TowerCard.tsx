import { useEffect, useRef } from 'react'
import { nodes } from '../mock/data'
import { useEngine } from '../live/store'
import { useLoad } from '../lib/load'
import { ago, lasted, useNow } from '../lib/time'
import { statusTime } from '../summary'
import { NotYet } from '../settings/bits'
import { Stale } from './Stale'
import { COLOR } from './Dots'

// How sitegarden itself is (`GET /api/server`); null: not known.
interface Health { lag: number | null; disk: { free: number; total: number } | null; memory: { used: number; free: number | null; total: number | null } | null; archived: number | null; db: number; map: { n: number; bytes: number }; checks: number; undelivered: { devices: number; why: string | null } | null; update: string | null; backup: { version: string; at: number } | null }
const MB = 1024 * 1024, size = (b: number) => b >= 1024 * MB ? `${(b / 1024 / MB).toFixed(b < 10 * 1024 * MB ? 1 : 0)} GB` : b >= 10 * MB ? `${Math.round(b / MB)} MB` : `${(b / MB).toFixed(1)} MB`
// Read when the card opens and when a problem comes or goes; an older server says nothing. page: in Settings, which tells about problems and updates by itself.
export function Itself({ now, page }: { now: number; page?: boolean }) {
  const { data: d, problem, slow, load } = useLoad<Health>('/api/server', page), problems = useEngine((s) => s.server?.problems), first = useRef(true)
  useEffect(() => { if (first.current) first.current = false; else void load() }, [problems, load])
  return (
    <>
      {!page && problems?.map((p) => <p key={p.id} className="path-note">{p.text}</p>)}
      {page && !d && <NotYet problem={problem} slow={slow} what="how the server is" to="see this" again={load} />}
      {d && (
        <dl key="itself" className="kv">
          <dt>Checks</dt><dd>{d.checks}{d.lag === null ? '' : d.lag < 60_000 ? ', on time' : `, up to ${lasted(d.lag)} late`}</dd>
          {d.disk && <><dt>Disk</dt><dd>{size(d.disk.free)} free of {size(d.disk.total)}</dd></>}
          {d.memory && <><dt>Memory</dt><dd>{size(d.memory.used)} used by sitegarden{d.memory.free !== null && d.memory.total !== null && `, ${size(d.memory.free)} free of ${size(d.memory.total)}`}</dd></>}
          <dt>Stored</dt><dd>{size(d.db)} database, {size(d.map.bytes)} map</dd>
          <dt>Old rows</dt><dd>{d.archived ? `archived ${ago(d.archived, now)}` : 'not archived yet'}</dd>
          <dt>Backup</dt><dd>{d.backup ? `before the update to ${d.backup.version}, ${ago(d.backup.at, now)}` : 'none by the updater'}</dd>
          {!page && d.update && <><dt>Update</dt><dd>{d.update} is waiting, see Settings</dd></>}
          {d.undelivered && <><dt>Notifications</dt><dd>{d.undelivered.devices === 1 ? 'one device' : `${d.undelivered.devices} devices`} did not get the last one{d.undelivered.why && ` (${d.undelivered.why})`}</dd></>}
        </dl>
      )}
    </>
  )
}

// The details of the watchtower, in the shape of a node's (useNodeCard).
export function useTowerCard() {
  const link = useEngine((s) => s.link), seen = useEngine((s) => s.seen), server = useEngine((s) => s.server)
  const last = useEngine((s) => Math.max(0, ...nodes.map((n) => s.nodes[n.id]?.lastChecked ?? 0)))
  const now = statusTime({ link, seen }, useNow(5000))
  const trouble = useEngine((s) => !!s.server?.problems.length)
  return {
    name: 'Watchtower',
    bar: <div className="bar" style={{ background: link !== 'live' ? COLOR.idle : trouble ? COLOR.warn : COLOR.ok }} />,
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
        <Itself now={now} />
        {link !== 'live' && <div className="sub"><Stale className="" /></div>}
      </>
    ),
  }
}
