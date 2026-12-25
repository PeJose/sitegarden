import { ListSheet, defineWebPlugin, useNodes, useStatuses, type Status } from '@sitegarden/web-sdk'

// Same card language as the host's Inventory and Links sheets (classes from the host's CSS); only the web SDK is imported.
const ago = (at: number) => { const s = Math.max(0, Math.round((Date.now() - at) / 1000)); return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)}m ago` : `${Math.floor(s / 3600)}h ago` }
const URGENT: Status[] = ['down', 'degraded', 'working', 'unknown', 'paused', 'ok']
const SORTS = ['By estate', 'Problems first', 'Slowest first']

function ChecksPanel({ onClose, onPick }: { onClose: () => void; onPick: (id: string) => void }) {
  const st = useStatuses()
  const all = useNodes().flatMap((n) => (st[n.id]?.checks ?? []).map((c) => ({ n, c }))), groups = [...new Set(all.map(({ n }) => n.group))]
  const row = ({ n, c }: (typeof all)[number]) => (
    <button key={`${n.id}/${c.id}`} className="irow" onClick={() => onPick(n.id)}>
      <b>{n.name}</b>
      <span className="muted">{c.id}</span>
      <span className="grow" />
      <span className="muted">{c.status}{c.detail ? ` · ${c.detail}` : ''}{c.ms != null ? ` · ${c.ms} ms` : ''} · {ago(c.at)}</span>
    </button>
  )
  return (
    <ListSheet title="Checks" sorts={SORTS} onClose={onClose}>
      {({ sort, fits }) => {
        const list = all.filter(({ n, c }) => fits(n.name, n.group, c.id, c.status, c.detail))
        if (!list.length) return <p className="muted">{all.length ? 'Nothing fits the filter.' : 'No checks configured'}</p>
        if (sort === SORTS[1]) return <div className="group">{list.sort((a, b) => URGENT.indexOf(a.c.status) - URGENT.indexOf(b.c.status)).map(row)}</div>
        if (sort === SORTS[2]) return <div className="group">{list.sort((a, b) => (b.c.ms ?? -1) - (a.c.ms ?? -1)).map(row)}</div>
        return groups.map((g) => { const mine = list.filter(({ n }) => n.group === g); return mine.length > 0 && <div key={g} className="group"><div className="mono-label">{g.toUpperCase()}</div>{mine.map(row)}</div> })
      }}
    </ListSheet>
  )
}

export default defineWebPlugin({
  id: 'essentials',
  register: (ctx) => ctx.add({ id: 'tab:essentials:checks', slot: 'sidepanel', input: 'tabs', order: 30, title: 'Checks', render: ({ onClose, onPick }) => <ChecksPanel onClose={onClose} onPick={onPick} /> }),
})
