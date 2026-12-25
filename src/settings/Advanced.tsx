import { WEB_SDK_VERSION } from '../ext/sdk'
import { ago, useNow } from '../lib/time'
import { deploy, webhook } from '../live/demo'
import { live } from '../live/store'
import { flyTo } from '../map/MapView'
import { viewport } from '../map/viewport'
import { edges } from '../mock/data'
import { Itself } from '../ui/TowerCard'
import { estateOf, plantEstate, removeLastEstate } from '../world'
import { Group, NotYet } from './bits'
import type { Info, Load } from './Settings'

const pick = <T,>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)]
const fly = (id: string | null) => { const e = id && estateOf(id); if (e) flyTo(e.cx, e.cy, Math.min(viewport.get().zoom, 0.9)) }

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
