import { useState } from 'react'
import { nodeById, nodes } from '../mock/data'
import { askFor } from '../select'
import { during } from '../version'
import { Group, NotYet, ReadOnly } from './bits'
import type { Info, Load, Offer } from './Settings'

const SECRET = { set: 'is set', missing: 'is not set', unreadable: 'has a file the app cannot read' }
// A plugin that comes with the app. Its web part registers when the page loads, so the page loads again.
function PluginSwitch({ id, offer, on, secrets, readOnly }: Offer & { readOnly?: boolean }) {
  const [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const turn = async (next: boolean) => {
    setBusy(true); setErr('')
    const r = await during(fetch(`/api/plugins/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on: next }) })).catch(() => null)
    if (r?.ok) return location.reload()
    const { error, issues } = (await r?.json().catch(() => null)) as { error?: string; issues?: { line?: number }[] } ?? {}, line = issues?.[0]?.line
    setBusy(false)
    setErr(error?.includes('read-only') ? error : r?.status === 401 || r?.status === 403 ? 'Sign in to change this.' : error === 'stored config is invalid' ? `The config on the server has a mistake${line ? ` in line ${line}` : ''}, so it cannot be changed here. Correct it with sg pull and sg apply first.` : r?.status === 422 ? 'The config does not allow it: something in it still uses this plugin.' : 'That did not work. Try again in a while.')
  }
  return (
    <>
      <label className="switch"><input type="checkbox" checked={on} disabled={busy || readOnly} onChange={(e) => { const next = e.currentTarget.checked; e.currentTarget.checked = on; void turn(next) }} />{offer}</label>
      {on && secrets.map((s) => <p key={s.name} className="muted note">{s.name} {SECRET[s.state]}</p>)}
      {err && <p className="muted note" role="alert">{err}</p>}
    </>
  )
}

function Deploys({ info }: { info: Info }) {
  const chosen = info.deploys ?? [], left = nodes.filter((n) => n.type === 'repo' && !chosen.some((d) => d.node === n.id)).length
  if (info.demo) return <p className="muted note">This map is a demo: its deploys are made up.</p>
  if (!info.offers.some((o) => o.id === 'github' && o.on)) return <p className="muted note">Turn on the GitHub plugin above to deploy from the map.</p>
  return (
    <>
      {chosen.map(({ node, workflow, ref }) => {
        const body = <><span className="entry"><b>{nodeById(node)?.name ?? node}</b><span className="muted">{workflow}{ref && ` on ${ref}`}</span></span></>
        return nodeById(node) ? <button key={node} className="irow" onClick={() => askFor(node)}>{body}<span className="grow" /><span className="muted">Show on the map</span></button> : <div key={node} className="irow">{body}</div>
      })}
      {(left > 0 || !chosen.length) && <p className="muted note">{!chosen.length ? 'No repo has a deploy workflow yet.' : left === 1 ? 'One more repo has none.' : `${left} more repos have none.`} Open a repo on the map and choose its deploy workflow there.</p>}
    </>
  )
}

export function Integrations({ info: { data: info, problem, slow, load } }: { info: Load<Info> }) {
  if (!info) return <Group title="Plugins" spot="plugins"><NotYet problem={problem} slow={slow} what="the plugins" to="see the plugins" again={load} /></Group>
  return (
    <>
      <Group title="Plugins" spot="plugins">
        {info.readOnly && <ReadOnly what="no plugin can be turned on or off" />}
        {info.offers.map((o) => <PluginSwitch key={o.id} {...o} readOnly={info.readOnly} />)}
        {info.plugins.map((p) => (
          <div key={`p ${p.id}`} className="irow"><b>{p.id}</b><span className="muted">{p.version}</span><span className="grow" /><span className="muted">{p.status === 'loaded' ? 'loaded' : 'failed to load'}</span></div>
        ))}
      </Group>
      <Group title="Deploys" spot="deploys"><Deploys info={info} /></Group>
    </>
  )
}
