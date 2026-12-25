import { useEffect, useRef, useState } from 'react'
import { edges, groups, nodeById, nodes } from './mock/data'
import { live, useEngine } from './live/store'
import { deploy } from './live/demo'
import type { MockNode, Status } from './mock/types'
import type { SettingsPage } from './App'
import { Gear } from './ui/Gear'
import { settingsRoute } from './settings/route'
import { ago, useNow } from './lib/time'
import { minutesSince, statusTime, wordOf } from './summary'
import { nodeDetails } from './ui/Popover'
import { failedAt } from './ui/failed'
import { CommandBar, openPalette } from './ui/CommandBar'
import { useToast } from './ui/useToast'
import { shortcut } from './keys'
import { next } from './map/walk'
import type { Style } from './prefs'
import { Stale } from './ui/Stale'
import { lastPlace, onAsk, usePlace } from './select'
import { NewVersion } from './ui/NewVersion'
import { cameFrom, goBack, onOpenList } from './lists'
import { extConfig, registry } from './ext/registry'
import { plantEstate } from './world'

// Boring.dc.html: same data, no ornaments. Estates are cards in a 2-column board; nodes sit in flow order inside their card.
const COL = 490, ROW = 340
function board() {
  const pos: Record<string, [number, number]> = {}
  const boxes = groups.map((g, i) => {
    const ox = 40 + (i % 2) * COL, oy = 90 + Math.floor(i / 2) * ROW
    nodes.filter((n) => n.group === g.id).forEach((n, k) => { pos[n.id] = [ox + 14 + (k % 3) * 145, oy + 72 + (k % 2) * 130] })
    return { g, ox, oy }
  })
  const lines = Object.fromEntries(edges.filter((e) => pos[e.from] && pos[e.to]).map((e) => {
    const [x1, y1] = pos[e.from], [x2, y2] = pos[e.to]
    return [e.id, `M${x1 + 70} ${y1 + 66} V${(y1 + y2) / 2 + 33} H${x2 + 70} V${y2}`]
  }))
  return { pos, boxes, lines, height: 90 + Math.ceil(groups.length / 2) * ROW }
}
const WORD = { cms: 'Studio', repo: 'Repo', site: 'Site', job: 'Job', db: 'DB' } as const
const LABEL: Record<Status, string> = { ok: 'Healthy', working: 'Deploying', degraded: 'Slow', down: 'Down', paused: 'Paused', unknown: 'Unknown' }

function Marker({ status, size }: { status: Status; size: number }) {
  if (status === 'down') return <span style={{ width: size, height: size, background: '#DC2626', transform: 'rotate(45deg)' }} />
  if (status === 'working') return <span style={{ width: size, height: size, borderRadius: '50%', border: '2px solid #2563EB', boxSizing: 'border-box' }} />
  return <span style={{ width: size, height: size, borderRadius: '50%', background: status === 'ok' ? '#16A34A' : '#D97706' }} />
}
const textColor = (s: Status) => (s === 'down' ? '#B91C1C' : s === 'working' ? '#1D4ED8' : s === 'ok' ? '#15803D' : '#B45309')

// The design lists the estate's repo and studio links on the site card.
const boringLinks = (n: MockNode) => {
  if (n.type !== 'site') return n.links
  const mine = nodes.filter((x) => x.group === n.group)
  const pick = (t: string, re: RegExp) => (mine.find((x) => x.type === t)?.links ?? []).filter((l) => re.test(l.label))
  return [...pick('repo', /actions|settings|secrets|pull/i).map((l) => ({ ...l, label: l.label === 'Settings' ? 'Repo settings' : l.label })), ...pick('cms', /sanity manage|webhooks/i)]
}

function Side({ n }: { n: MockNode }) {
  const st = useEngine((s) => s.nodes[n.id])
  const failed = useEngine((s) => s.failed)
  const words = useEngine((s) => s.words), demo = useEngine((s) => s.demo), link = useEngine((s) => s.link), seen = useEngine((s) => s.seen)
  const now = useNow(15000)
  const edge = edges.find((e) => e.type === 'deploy' && nodeById(e.from)?.group === n.group)
  const tint = st.status === 'down' ? ['#FEF2F2', '#FECACA'] : st.status === 'ok' ? ['#F0FDF4', '#BBF7D0'] : ['#EFF6FF', '#BFDBFE']
  const v = st.history.slice(-13)
  const max = Math.max(...v, 1), min = Math.min(...v)
  return (
    <aside className="b-side">
      <div>
        <div className="b-up">{n.group} / {n.type}</div>
        <h2>{{ site: 'Live site', repo: 'Repository', cms: 'Content studio', job: 'Scheduled job', db: 'Database' }[n.type]}</h2>
        <div className="b-sm">{n.name} · {n.host}</div>
      </div>
      <div className="b-status" style={{ background: tint[0], borderColor: tint[1] }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 15, fontWeight: 600, color: textColor(st.status) }}><Marker status={st.status} size={10} />{wordOf(words, st) ?? LABEL[st.status]}</span>
        <span className="b-sm" style={{ color: '#374151' }}>{st.status === 'down' ? `down ${minutesSince(st.since, statusTime({ link, seen }, now))} min` : `${st.responseMs ? `200 · ${st.responseMs} ms · ` : ''}${ago(st.lastChecked, now)}`}</span>
      </div>
      {failedAt(n.id, failed, now).map((why) => <p key={why} className="path-note">{why}</p>)}
      {st.history.length > 0 && (
        <div key="history">
          <div className="b-h">Health check</div>
          <div className="b-grid"><span>Interval</span><b>5 min</b><span>Request</span><b>GET, expect 200</b><span>Keyword</span><b>“{n.name.replace(/\W.*/, '')}”</b><span>Timeout</span><b>10 s</b></div>
          <svg width="100%" height="48" viewBox="0 0 300 48" preserveAspectRatio="none" aria-hidden="true" style={{ marginTop: 10 }}>
            <polyline points={v.map((y, i) => `${i * 25},${40 - ((y - min) / (max - min || 1)) * 22}`).join(' ')} fill="none" stroke="#2563EB" strokeWidth="1.5" /><path d="M0 46 H300" stroke="#E5E7EB" />
          </svg>
          <div className="b-sm">Response time, last 24 h</div>
        </div>
      )}
      {nodeDetails(n.id)}
      <div key="links">
        <div className="b-h">Links</div>
        <div className="b-links">{boringLinks(n).map((l) => <a key={l.url} href={l.url} target="_blank" rel="noreferrer">{l.label}</a>)}</div>
      </div>
      <div key="actions" className="b-actions">
        {demo && <button key="deploy" className="p" disabled={st.status === 'working' || !edge} onClick={() => edge && deploy(edge.id)}>Deploy</button>}
        <button key="check" onClick={() => live.check(n.id)}>Refresh</button>
      </div>
    </aside>
  )
}

export function Boring({ page, setStyle, showKeys }: { page: SettingsPage; setStyle: (s: Style) => void; showKeys: () => void }) {
  const [sel, setSel] = useState(() => (lastPlace?.node && nodeById(lastPlace.node) ? lastPlace.node : new URLSearchParams(location.search).get('select') ?? nodes[0].id))
  const { leave } = page
  const [panel, setPanel] = useState<string | null>(() => { if (lastPlace) return lastPlace.panel; const p = new URLSearchParams(location.search).get('panel'); return p && `tab:essentials:${p}` })
  usePlace(sel, panel)
  const tabs = registry.resolve('sidepanel', 'tabs', extConfig.extensions)
  useEffect(() => onAsk((id) => { leave(); setPanel(null); setSel(id) }), [leave])
  useEffect(() => onOpenList((tab) => { leave(); setPanel(tab) }), [leave])
  const bd = board(), side = useRef<HTMLDivElement>(null), [toast, say] = useToast()
  const [stop, setStop] = useState(sel) // all nodes together are one stop of the Tab key
  const tab = nodeById(stop) ? stop : nodes[0]?.id // the config may have lost it
  const show = (id: string) => { setSel(id); setStop(id); requestAnimationFrame(() => side.current?.querySelector('.b-side')?.scrollIntoView({ block: 'nearest' })) }
  const closePanel = () => { const tab = panel!; setPanel(null); goBack(tab) }
  const boxOf = (id: string) => document.querySelector<HTMLElement>(`[data-node="${CSS.escape(id)}"]`)
  const press = (e: KeyboardEvent) => {
    const s = shortcut(e), at = document.activeElement?.closest<HTMLElement>('[data-node]')?.dataset.node
    if (!s || settingsRoute()) return
    if (s === 'palette') { e.preventDefault(); openPalette() }
    if (s === 'escape' && panel) return closePanel()
    if ((s !== 'left' && s !== 'right' && s !== 'up' && s !== 'down') || !(at || document.activeElement === document.body)) return
    const to = at ? next(at, s, Object.entries(bd.pos)) : tab
    if (to) { e.preventDefault(); boxOf(to)?.focus() }
  }
  const pressRef = useRef(press)
  pressRef.current = press
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => pressRef.current(e)
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])
  const st = useEngine((s) => s)
  const now = useNow(15000)
  const last = Math.max(...nodes.map((n) => st.nodes[n.id].lastChecked)), mins = minutesSince(last, now)
  return (
    <div className={`b-app${st.link === 'live' ? '' : ' stale'}`}>
      <header>
        <b className="b-logo">sitegarden</b>
        <span className="b-sm">{groups.length} projects · {nodes.length} services</span>
        <CommandBar say={say} go={{
          node: (id) => { show(id); boxOf(id)?.focus() }, estate: (id) => { const n = nodes.find((x) => x.group === id); if (n) { show(n.id); boxOf(n.id)?.focus() } },
          settings: page.show, look: { to: 'Fun', run: () => setStyle('fun') }, keys: showKeys,
        }} />
        <Stale className="b-sm">{!last ? 'Not checked yet' : `Updated ${mins < 1 ? 'just now' : `${mins} min ago`}`}</Stale>
        <button className="b-btn" onClick={() => live.checkAll()}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/></svg>
          Refresh all
        </button>
        <Gear className="b-sq" onClick={() => page.show()} />
      </header>
      {!page.open && <NewVersion key="newer" />}
      <nav key="lists" className="b-lists" aria-label="Lists">{tabs.map((t) => <button key={t.id} className="b-btn" data-list={t.id} aria-expanded={panel === t.id} onClick={() => { cameFrom(); setPanel(panel === t.id ? null : t.id) }}>{t.title ?? t.id}</button>)}</nav>
      {!!st.server?.problems.length && <div key="server" className="b-warn" role="status"><b>sitegarden itself needs a look</b>{st.server.problems.map((p) => <span key={p.id}>{p.text}</span>)}</div>}
      {panel && <div key="panel">{tabs.find((t) => t.id === panel)?.render({ onClose: closePanel, onPick: (id: string) => { setPanel(null); show(id); boxOf(id)?.focus() } })}</div>}
      {toast && <div key="toast" /* else it takes over the element after it, with the focus in there */ className="toast" role="status">{toast}</div>}
      <div className="b-main" ref={side}>
        <div className="b-board"><div className="b-stage" style={{ height: bd.height }}>
          <svg width="1000" height={bd.height} viewBox={`0 0 1000 ${bd.height}`} aria-hidden="true">
            {bd.boxes.map(({ g, ox, oy }) => <rect key={g.id} x={ox} y={oy} width={COL - 40} height={ROW - 24} rx="12" fill="#fff" stroke="#E5E7EB" />)}
            <g fill="none" stroke="#9CA3AF" strokeWidth="1.5">{Object.values(bd.lines).map((d) => <path key={d} d={d} />)}</g>
            {edges.filter((e) => bd.lines[e.id] && st.failed[e.id]).map((e) => <path key={`f${e.id}`} data-edge={e.id} d={bd.lines[e.id]} fill="none" stroke="#DC2626" strokeWidth="2.5" strokeDasharray="7 5" />)}
            {edges.filter((e) => bd.lines[e.id] && st.deploys.some((d) => d.edgeId === e.id)).map((e) => <path key={e.id} className="ink" d={bd.lines[e.id]} fill="none" stroke="#2563EB" strokeWidth="2" strokeDasharray="5 5" />)}
          </svg>
          {bd.boxes.map(({ g, ox, oy }) => <div key={g.id} className="b-proj" style={{ left: ox + 20, top: oy + 16 }}>{g.label}</div>)}
          {nodes.map((n) => {
            const s = st.nodes[n.id]?.status ?? 'unknown'
            return (
              <button key={n.id} data-node={n.id} tabIndex={n.id === tab ? 0 : -1} onFocus={() => setStop(n.id)} className={`b-node ${sel === n.id ? 'sel' : ''} ${s === 'down' ? 'down' : ''}`} style={{ left: bd.pos[n.id][0], top: bd.pos[n.id][1] }} onClick={() => setSel(n.id)}>
                <span style={{ fontSize: 14, fontWeight: 600 }}>{WORD[n.type]}</span>
                <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: textColor(s) }}><Marker status={s} size={8} />{(st.nodes[n.id] && wordOf(st.words, st.nodes[n.id])) ?? LABEL[s]}</span>
              </button>
            )
          })}
          <button className="b-add" style={{ top: bd.height - 56 }} onClick={() => void plantEstate()}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>Add project</button>
        </div></div>
        {nodeById(sel) && <Side key={sel} n={nodeById(sel)!} />}
      </div>
    </div>
  )
}
