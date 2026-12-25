import { useEffect, useMemo, useState } from 'react'
import { edges, nodeById } from '../mock/data'
import { useEngine } from '../live/store'
import { useLoad } from '../lib/load'
import { useNow } from '../lib/time'
import { useNews } from '../lists'
import { LoadFailed } from '../settings/LoadFailed'
import { ListSheet, When } from './ListSheet'

interface Row { id: string; node: string; title: string; name: string; branch: string; who: string; by?: string; state: string; live: boolean; at: number; ms: number | null; url: string; was?: string }
interface Answer { checks: string[]; watched: number; quiet: { node: string; why: string | null }[]; rows: Row[] }
const WORD: Record<string, string> = { running: 'Deploying', waiting: 'Waiting', passed: 'Deployed', failed: 'Failed', cancelled: 'Cancelled', skipped: 'Skipped' }
const MARK: Record<string, string> = { running: 'run', waiting: 'run', passed: 'ok', failed: 'bad' }
const took = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min` }
const name = (id: string) => nodeById(id)?.name ?? id
const sites = (id: string) => edges.filter((e) => e.from === id && e.type === 'deploy').map((e) => name(e.to)).join(', ')

// The order on the screen, with the rows that got another id meanwhile: one just started has it from GitHub a little later.
const follow = (order: string[], rows: Row[]) => { const at = new Map(rows.map((r) => [r.was, r.id])), now = new Set(rows.map((r) => r.id)); return order.map((id) => now.has(id) ? id : at.get(id) ?? id) }
// Every deploy of every repo. What changes is told in place; what is new waits behind a button, so nothing moves under the finger.
export function Deploys({ onClose, onPick }: { onClose: () => void; onPick: (id: string) => void }) {
  const { data, problem, load } = useLoad<Answer>('/api/deploys'), demo = useEngine((s) => s.demo), now = useNow(15_000)
  useNews((type, check) => type.startsWith('flow.') || type === 'config.applied' || (type === 'check.result' && !!check && !!data?.checks.includes(check)), () => void load())
  const [shown, setShown] = useState<string[] | null>(null) // the order on the screen
  const order = useMemo(() => shown && data ? follow(shown, data.rows) : data?.rows.map((r) => r.id), [shown, data])
  useEffect(() => { if (data?.rows.length) setShown((s) => s ? follow(s, data.rows) : data.rows.map((r) => r.id)) }, [data])
  const { rows, fresh } = useMemo(() => {
    const by = new Map(data?.rows.map((r) => [r.id, r])), known = new Set(order)
    return { rows: (order ?? []).flatMap((id) => by.get(id) ?? []), fresh: data?.rows.filter((r) => !known.has(r.id)).length ?? 0 }
  }, [data, order])
  const none = !data ? '' : data.rows.length ? '' : demo ? 'This map is a demo: its deploys are made up and are not kept. On your own map every deploy of your repos is listed here.'
    : !data.checks.length ? 'No deploys are followed yet. Turn on the GitHub plugin in Settings, Integrations. Then open a repo on the map and choose its deploy workflow.'
      : !data.watched ? 'No deploys are followed yet. Open a repo on the map and choose its deploy workflow there.' : 'No deploy has been seen yet. The next one will be listed here.'
  return (
    <ListSheet title="Deploys" onClose={onClose} fresh={{ n: fresh, show: () => setShown(data!.rows.map((r) => r.id)) }}>
      {({ fits }) => {
        const list = rows.filter((r) => fits(r.title, r.name, r.branch, r.who, r.by, WORD[r.state] ?? r.state, name(r.node), sites(r.node), nodeById(r.node)?.group))
        return (
          <>
            {data?.quiet.map((q) => <p key={q.node} className="feed-note warn">No news about {name(q.node)}{q.why ? `: ${q.why}` : '.'}</p>)}
            {problem === 'denied' ? <p className="feed-note">Sign in to see this.</p> : problem ? <LoadFailed what="the deploys" again={load} /> : !data && <p className="feed-note">Loading…</p>}
            {none ? <p className="feed-note">{none}</p> : data && !list.length && !fresh && <p className="feed-note" role="status">Nothing fits the filter.</p>}
            <ul className="lines">
              {list.map((r) => (
                <li key={r.id}>
                  <button className="line" onClick={() => onPick(r.node)}>
                    <span className={`mark ${MARK[r.state] ?? ''}`} aria-hidden="true" />
                    <b>{r.title}</b>
                    <span className="muted">{name(r.node)}{sites(r.node) && ` → ${sites(r.node)}`} · {r.branch}</span>
                    <span className="muted"><span className={r.state === 'failed' ? 'bad' : ''}>{WORD[r.state] ?? r.state}</span>{r.live ? ` for ${took(now - r.at)}` : r.ms !== null && ` in ${took(r.ms)}`}{r.by ? ` · started here by ${r.by}` : r.who && ` · ${r.who}`} · <When at={r.at} now={now} /></span>
                  </button>
                  {/^https:\/\//.test(r.url) && <a href={r.url} target="_blank" rel="noreferrer" aria-label={`The run of “${r.title}”, opens in a new tab`}>Run ↗</a>}
                </li>
              ))}
            </ul>
          </>
        )
      }}
    </ListSheet>
  )
}
