import { groups, nodes } from '../mock/data'
import { useEngine } from '../live/store'
import type { MockNode, Status } from '../mock/types'
import { ago, useNow } from '../lib/time'
import { wordOf } from '../summary'
import { Dot } from './Dots'
import { ListSheet } from './ListSheet'

const WORD = { cms: 'Studio', repo: 'Repository', site: 'Site', job: 'Job', db: 'Database' } as const
const STATE = { ok: 'Healthy', working: 'Deploying', degraded: 'Slow', down: 'Down', paused: 'Paused', unknown: 'Unknown' } as const
const URGENT: Status[] = ['down', 'degraded', 'working', 'unknown', 'paused', 'ok']
const SORTS = ['By estate', 'Problems first', 'By name']

// Inventory and Links: not in the design, so they borrow its card language (paper card, Fraunces title, mono eyebrows).
export function Panel({ kind, onClose, onPick }: { kind: 'inventory' | 'links'; onClose: () => void; onPick: (id: string) => void }) {
  const st = useEngine((s) => s.nodes), words = useEngine((s) => s.words)
  const now = useNow(15000)
  const said = (n: MockNode) => wordOf(words, st[n.id]) ?? STATE[st[n.id].status]
  const service = (n: MockNode) => (
    <button key={n.id} className="irow" onClick={() => onPick(n.id)}>
      <Dot status={st[n.id].status} size={10} radius={3} />
      <b>{n.name}</b>
      <span className="muted">{WORD[n.type]} · {n.host}</span>
      <span className="grow" />
      <span className="muted">{said(n)} · {ago(st[n.id].lastChecked, now)}</span>
    </button>
  )
  const link = (n: MockNode, l: MockNode['links'][number]) => (
    <a key={`${n.id} ${l.url}`} className="irow" href={l.url} target="_blank" rel="noreferrer">
      <b>{l.label}</b>
      <span className="muted">{n.name}</span>
      <span className="grow" />
      <span className="muted mono">{l.url.replace('https://', '')} ↗</span>
    </a>
  )
  return (
    <ListSheet title={kind === 'inventory' ? 'All services' : 'All links'} label={kind === 'inventory' ? 'Inventory' : 'Links'} sorts={kind === 'inventory' ? SORTS : undefined} onClose={onClose}>
      {({ sort, fits }) => {
        const label = (n: MockNode) => groups.find((g) => g.id === n.group)?.label
        const rowsOf = (list: MockNode[]) => kind === 'inventory' ? list.filter((n) => fits(n.name, n.host, WORD[n.type], said(n), label(n))).map(service)
          : list.flatMap((n) => n.links.filter((l) => fits(l.label, l.url, n.name, label(n))).map((l) => link(n, l)))
        if (sort && sort !== SORTS[0]) {
          const byName = [...nodes].sort((a, b) => a.name.localeCompare(b.name)), rows = rowsOf(sort === SORTS[1] ? byName.sort((a, b) => URGENT.indexOf(st[a.id].status) - URGENT.indexOf(st[b.id].status)) : byName)
          return rows.length ? <div className="group">{rows}</div> : <Nothing />
        }
        const found = groups.map((g) => ({ g, rows: rowsOf(nodes.filter((n) => n.group === g.id)) })).filter((x) => x.rows.length)
        return found.length ? found.map(({ g, rows }) => <div key={g.id} className="group"><div className="mono-label">{g.label.toUpperCase()}</div>{rows}</div>) : <Nothing />
      }}
    </ListSheet>
  )
}
const Nothing = () => <p className="feed-note" role="status">Nothing fits the filter.</p>
