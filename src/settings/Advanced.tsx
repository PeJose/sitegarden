import { useEffect, useRef, useState } from 'react'
import { WEB_SDK_VERSION } from '../ext/sdk'
import { useLoad } from '../lib/load'
import { ago, useNow } from '../lib/time'
import { deploy, webhook } from '../live/demo'
import { live } from '../live/store'
import { flyTo } from '../map/MapView'
import { viewport } from '../map/viewport'
import { edges } from '../mock/data'
import { Itself } from '../ui/TowerCard'
import { estateOf, plantEstate, removeLastEstate } from '../world'
import { useHold } from '../version'
import { Group, NotYet, ReadOnly } from './bits'
import type { Info, Load } from './Settings'

const pick = <T,>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)]
const fly = (id: string | null) => { const e = id && estateOf(id); if (e) flyTo(e.cx, e.cy, Math.min(viewport.get().zoom, 0.9)) }

interface Arrangement { around: boolean; undo: boolean; drawing: boolean; back: boolean; stopped: boolean; progress: { done: number; total: number } | null; readOnly: boolean; may: boolean }
const POLL_MS = 3000
// A map from before 1.12 keeps its places. This lays it out around the watchtower, and can take it back.
function Arrange() {
  const { data: d, problem, slow, load } = useLoad<Arrangement>('/api/arrange', true)
  const [error, setError] = useState(''), sending = useRef(false), drawing = !!d?.drawing && !d.stopped
  useEffect(() => {
    if (!drawing) return
    let timer: ReturnType<typeof setTimeout>, over = false
    const next = () => { if (!over) timer = setTimeout(() => void load().then(next), POLL_MS) }
    next()
    return () => { over = true; clearTimeout(timer) }
  }, [drawing, load])
  if (!d) return <NotYet problem={problem} slow={slow} what="how the map is arranged" to="see this" again={load} />
  const go = async (to: 'tower' | 'before') => {
    if (sending.current) return
    sending.current = true
    setError('')
    const r = await fetch('/api/arrange', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ to }) }).catch(() => null)
    if (!r?.ok) setError(((await r?.json().catch(() => null)) as { error?: string } | null)?.error ?? 'That did not work. Try again in a while.')
    sending.current = false
    void load()
  }
  const p = d.progress
  return (
    <>
      <p className="note" role="status">{drawing ? `The ${d.back ? 'earlier' : 'new'} map is being drawn${p ? `, ${p.done} of ${p.total} pieces are ready` : ''}. The present one stays until it is complete, also when you leave this page.`
        : d.drawing ? `The drawing stopped, and the log on the server says why. ${d.back ? 'The map around the watchtower' : 'The earlier map'} is still shown.`
          : d.around ? 'The estates stand around the watchtower, and new ones find their place around it too.' : 'This map was laid out before the watchtower became its centre, so the tower stands in a free spot near the middle. The estates can be arranged around it.'}</p>
      {d.readOnly ? <ReadOnly what="the map cannot be arranged" /> : !d.may ? <p className="muted note">This page was opened with an API token, and only a person can arrange the map.</p> : (
        <>
          {d.back ? <Ask key="stay" word={drawing ? 'Stop, and keep the present map' : 'Keep the present map'} yes={() => void go('tower')}>The estates stay around the watchtower.</Ask>
            : (!d.around || d.drawing) && !drawing && <Ask key="tower" word="Arrange the map around the watchtower" yes={() => void go('tower')}>Every estate gets a new place, and the server draws the whole map again. That takes some minutes, longer on a small server, and the checks go on meanwhile. The present map stays until the new one is complete, and you can go back to it.</Ask>}
          {d.drawing && !d.back ? d.undo && <Ask key="keep" word={drawing ? 'Stop, and keep the earlier map' : 'Keep the earlier map'} yes={() => void go('before')}>The estates stay where they were.</Ask>
            : (d.undo || (d.back && !drawing)) && <Ask key="before" word="Go back to the earlier map" yes={() => void go('before')}>The estates go back to where they were, and the server draws the whole map again. That takes some minutes. The present map stays until then.</Ask>}
        </>
      )}
      {error && <p className="muted note" role="alert">{error}</p>}
    </>
  )
}
// Says what will happen before it asks for the yes. The focus goes along, and Esc is a "no" that closes nothing else.
function Ask({ word, children, yes }: { word: string; children: string; yes: () => void }) {
  const [asking, setAsking] = useState(false), box = useRef<HTMLDivElement>(null), follow = useRef(false)
  useHold(asking)
  useEffect(() => { if (follow.current) box.current?.querySelector<HTMLElement>('button:last-of-type')?.focus({ preventScroll: true }); follow.current = false }, [asking])
  const turn = (on: boolean) => { follow.current = true; setAsking(on) }
  return (
    <div className={asking ? 'ask' : 'tools'} ref={box} onKeyDown={(e) => { if (asking && e.key === 'Escape') { e.preventDefault(); turn(false) } }}>
      {asking ? (
        <>
          <p key="what" className="note" role="alert">{children}</p>
          <div key="answer" className="tools">
            <button className="btn primary" onClick={(e) => { e.currentTarget.closest('.group')?.querySelector<HTMLElement>('h3')?.focus({ preventScroll: true }); setAsking(false); yes() }}>Yes, go on</button>
            <button className="btn ghost" onClick={() => turn(false)}>No</button>
          </div>
        </>
      ) : <button key="word" className="btn ghost" onClick={() => turn(true)}>{word}</button>}
    </div>
  )
}

export function Advanced({ info: { data: info, problem, slow, load } }: { info: Load<Info> }) {
  const now = useNow(60_000)
  return (
    <>
      <Group title="Versions and config" spot="versions">
        {!info ? <NotYet problem={problem} slow={slow} what="this section" to="see this" again={load} /> : (
          <dl className="kv">
            <dt>Config</dt><dd>{info.config ? `rev ${info.config.rev} · ${ago(info.config.at, now)} · ${info.config.source}` : 'none yet'}</dd>
            <dt>Version</dt><dd>{info.version}</dd>
            <dt>Plugin API</dt><dd>{info.sdk}</dd>
            <dt>Web SDK</dt><dd>{WEB_SDK_VERSION}</dd>
            <dt>Renderer</dt><dd>{info.renderer}</dd>
            <dt>Demo mode</dt><dd>{info.demo ? 'on' : 'off'}</dd>
          </dl>
        )}
      </Group>
      <Group title="The server" spot="server"><Itself now={now} page /></Group>
      <Group title="The map" spot="map"><Arrange /></Group>
      {info?.demo && (
        <Group title="Dev tools">
          <div className="tools">
            <button className="btn ghost" onClick={() => { const free = edges.filter((e) => e.type === 'deploy' && !live.getState().deploys.some((d) => d.edgeId === e.id)); if (free.length) deploy(pick(free).id) }}>deploy now</button>
            <button className="btn ghost" onClick={() => { const w = edges.filter((e) => e.type === 'webhook'); if (w.length) webhook(pick(w).id) }}>webhook now</button>
            <button className="btn ghost" onClick={() => plantEstate().then(fly)}>plant an estate</button>
            <button className="btn ghost" onClick={() => removeLastEstate()}>remove last estate</button>
          </div>
        </Group>
      )}
    </>
  )
}
