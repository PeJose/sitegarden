import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { changes, join, lines, tell, type Entry, type Kind, type Line, type Page } from '../activity'
import { groups, nodeById, nodes } from '../mock/data'
import { live, useEngine } from '../live/store'
import { HttpError, loadJson } from '../lib/load'
import { useNow } from '../lib/time'
import { startFilter, useNews } from '../lists'
import { LoadFailed } from '../settings/LoadFailed'
import { ListSheet, When } from './ListSheet'

const KINDS: [Kind | '', string][] = [['', 'Everything'], ['status', 'Up and down'], ['deploys', 'Deploys'], ['people', 'Who did what'], ['config', 'Config and updates']]
const TYPES = ['node.status', 'flow.started', 'flow.finished', 'config.applied', 'app.updated']
const WORTH = 10, PAGES = 4 // "Show older" goes on until it brought this many lines, for at most so many pages: much of a page may fold into one line
const names = { name: (id: string) => nodeById(id)?.name ?? id }

type Of = 'first' | 'news' | 'older' // what was asked for when it failed, to try the same again
interface Got { entries: Entry[]; next: string | null; people: boolean }
// What happened, newest first. What comes while the list is open waits behind a button, so nothing moves under the finger.
export function Activity({ onClose, onPick }: { onClose: () => void; onPick: (id: string) => void }) {
  const [kind, setKind] = useState<Kind | ''>(() => (startFilter() as Kind | null) ?? ''), [where, setWhere] = useState('')
  const [got, setGot] = useState<Got | null>(null), [news, setNews] = useState<Page | null>(null), [problem, setProblem] = useState<{ denied: boolean; of: Of } | null>(null), [busy, setBusy] = useState(false)
  const [open, setOpen] = useState<string[]>([])
  const words = useEngine((s) => s.words), now = useNow(15_000), running = useRef<AbortController | null>(null)
  const query = `${kind && `&kinds=${kind}`}${where && `&${where}`}`
  const ask = useCallback(async (of: Of, more: string) => {
    running.current?.abort()
    const { signal } = (running.current = new AbortController())
    try { const p = await loadJson<Page>(`/api/activity?limit=100${more}`, signal); return signal.aborted ? null : p } catch (e) {
      if (!signal.aborted) setProblem({ of, denied: e instanceof HttpError && (e.status === 401 || e.status === 403) })
      return null
    }
  }, [])
  const first = useCallback(async () => {
    setGot(null); setNews(null); setProblem(null); setBusy(false)
    const p = await ask('first', query)
    if (p) setGot(p)
  }, [ask, query])
  useEffect(() => { void first(); return () => running.current?.abort() }, [first])
  const known = useRef(got)
  known.current = got
  const more = async () => {
    if (busy || !known.current) return
    const p = await ask('news', query)
    if (p) { setProblem((was) => was?.of === 'news' ? null : was); setNews(p) }
  }
  useNews((type) => TYPES.includes(type), more)
  const older = async () => {
    setBusy(true); setProblem(null)
    let at = got!
    const had = lines(at.entries).length
    for (let i = 0; i < PAGES && at.next; i++) {
      const p = await ask('older', `${query}&before=${at.next}`)
      if (!p) break
      const keys = new Set(at.entries.map((e) => e.key))
      setGot(at = { ...at, entries: [...at.entries, ...p.entries.filter((e) => !keys.has(e.key))], next: p.next })
      if (lines(at.entries).length - had >= WORTH) break
    }
    setBusy(false)
  }
  const fresh = useMemo(() => { const keys = new Set(got?.entries.map((e) => e.key)); return news?.entries.filter((e) => !keys.has(e.key)) ?? [] }, [news, got])
  const show = () => { setGot({ people: news!.people, ...join(news!, got!.entries, got!.next) }); setNews(null) }
  const all = useMemo(() => lines(got?.entries ?? []), [got])
  const n = useMemo(() => ({ ...names, words, own: (id: string) => nodeById(id)?.type === 'repo' || !!live.getState().nodes[id]?.checks.some((c) => words[c.id]) }), [words])
  const people = got?.people ?? true

  const line = (l: Line) => {
    const t = tell(l, n), node = t.node && nodeById(t.node) ? t.node : null, shown = open.includes(l.key)
    const body = <><span className={`mark ${t.mark}`} aria-hidden="true" /><b>{t.title}</b><span className="muted">{t.more.map((x, i) => <span key={i} className={t.odd && i === 1 ? 'odd' : ''}>{x} · </span>)}<When at={l.at} now={now} /></span></>
    return (
      <li key={l.key} className={l.flaps ? 'flaps' : ''}>
        {node ? <button className="line" onClick={() => onPick(node)}>{body}</button> : <div className="line">{body}</div>}
        {l.flaps && <button className="feed-more" aria-expanded={shown} onClick={() => setOpen(shown ? open.filter((k) => k !== l.key) : [...open, l.key])}>{shown ? 'Hide' : 'Show'} all {l.flaps.length}</button>}
        {shown && <ul>{changes(l.flaps!, n).map((c) => <li key={c.key}><span className={`mark ${c.mark}`} aria-hidden="true" />{c.text} <span className="muted"><When at={c.at} now={now} /></span></li>)}</ul>}
      </li>
    )
  }
  const tools = (
    <>
      <select aria-label="What" value={kind} onChange={(e) => setKind(e.currentTarget.value as Kind | '')}>{KINDS.filter(([k]) => people || k !== 'people' || k === kind).map(([k, text]) => <option key={k} value={k}>{text}</option>)}</select>
      <select aria-label="Where" value={where} onChange={(e) => setWhere(e.currentTarget.value)}>
        <option value="">Everywhere</option>
        {groups.map((g) => (
          <optgroup key={g.id} label={g.label}>
            <option value={`estate=${encodeURIComponent(g.id)}`}>All of {g.label}</option>
            {nodes.filter((x) => x.group === g.id).map((x) => <option key={x.id} value={`node=${encodeURIComponent(x.id)}`}>{x.name}</option>)}
          </optgroup>
        ))}
      </select>
    </>
  )
  return (
    <ListSheet title="Activity" onClose={onClose} tools={tools} fresh={{ n: fresh.length, more: !!news?.next && fresh.length === news.entries.length, show }}>
      {({ query: text, fits }) => {
        const list = all.filter((l) => { const t = tell(l, n); return fits(t.title, ...t.more, t.node && nodeById(t.node)?.group) })
        return (
          <>
            {!got && !problem && <p className="feed-note">Loading…</p>}
            {got && !list.length && <p className="feed-note" role="status">{!all.length ? `Nothing yet${query ? ' that fits' : ''}.` : got.next ? 'Nothing fits in what is loaded so far.' : 'Nothing fits the filter.'}</p>}
            <ul className="lines">{list.map(line)}</ul>
            {problem?.denied ? <p className="feed-note">Sign in to see this.</p> : problem && <LoadFailed what={problem.of === 'news' ? 'what is new' : 'the activity'} again={() => void { first, news: more, older }[problem.of]()} />}
            {got?.next && problem?.of !== 'older' && <button className="btn ghost older" disabled={busy} onClick={() => void older()}>{busy ? 'Loading…' : text ? 'Look further back' : 'Show older'}</button>}
          </>
        )
      }}
    </ListSheet>
  )
}
