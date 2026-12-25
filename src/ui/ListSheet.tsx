import { useEffect, useRef, useState, type ReactNode } from 'react'
import { wantsFocus } from '../lists'
import { fits } from '../palette'
import { ago, clock } from '../lib/time'

export interface ListView { query: string; sort: string | undefined; fits: (...texts: (string | null | undefined)[]) => boolean }
// The sheet every list is in: a title, a text filter, and the orders it can be shown in (the first one is the usual). `tools`: more filters of its own.
export function ListSheet({ title, label = title, sorts, tools, onClose, children }: { title: string; label?: string; sorts?: string[]; tools?: ReactNode; onClose: () => void; children: (v: ListView) => ReactNode }) {
  const [query, setQuery] = useState(''), [sort, setSort] = useState(sorts?.[0]), box = useRef<HTMLElement>(null)
  useEffect(() => { if (wantsFocus()) box.current?.focus({ preventScroll: true }) }, [])
  return (
    <section className="sheet list" aria-label={title} ref={box} tabIndex={-1}>
      <button className="x" onClick={onClose} aria-label="Close (Esc)">×</button>
      <div className="mono-label accent">{label.toUpperCase()}</div>
      <h2>{title}</h2>
      <div className="filters">
        <input type="search" value={query} onInput={(e) => setQuery(e.currentTarget.value)} placeholder="Filter" aria-label={`Filter ${title.toLowerCase()}`} autoComplete="off" autoCapitalize="none" spellcheck={false} enterKeyHint="done" />
        {tools}
        {sorts && <select aria-label="Order" value={sort} onChange={(e) => setSort(e.currentTarget.value)}>{sorts.map((s) => <option key={s}>{s}</option>)}</select>}
      </div>
      {children({ query, sort, fits: (...texts) => fits(query, ...texts) })}
    </section>
  )
}

// How long ago, with the exact time beside it: a finger cannot hover.
export const When = ({ at, now }: { at: number; now: number }) => <time dateTime={new Date(at).toISOString()} title={new Date(at).toLocaleString()}>{ago(at, now)} · {clock(at, now)}</time>
