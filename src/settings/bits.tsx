import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useHold } from '../version'
import { LoadFailed } from './LoadFailed'

// spot: the name by which the command bar finds it (route.ts).
export const Group = ({ title, spot, className = '', children }: { title: string; spot?: string; className?: string; children: ReactNode }) => (
  <div className={`group ${className}`}>
    <h3 className="mono-label" tabIndex={-1} data-spot={spot}>{title}</h3>
    {children}
  </div>
)

// In place of what is not there: still loading, not for whoever asks, or failed.
export function NotYet({ problem, slow, what, to, token, again }: { problem: 'failed' | 'denied' | null; slow?: boolean; what: string; to: string; token?: boolean; again: (how: 'beside') => unknown }) {
  if (problem === 'failed') return <LoadFailed what={what} again={() => again('beside')} />
  if (!problem && slow) return (
    <div className="update">
      <p role="status">The server is slow to answer. This shows up as soon as it does.</p>
      <button className="btn ghost" onClick={() => again('beside')}>Try again</button>
    </div>
  )
  return <p className="muted note">{problem ? token ? `This page was opened with an API token, and only a person can ${to}.` : `Sign in to ${to}.` : 'Loading…'}</p>
}
export const ReadOnly = ({ what }: { what: string }) => <p className="muted note">Read-only mode is on (SITEGARDEN_READ_ONLY), so {what} from here.</p>

// A button that asks once more. The focus goes along, and Esc is a "no" that closes nothing else.
export function Sure({ word, of, busy, yes }: { word: string; of: string; busy?: boolean; yes: () => void }) {
  const [asking, setAsking] = useState(false), box = useRef<HTMLSpanElement>(null), follow = useRef<boolean | null>(null) // the `asking` whose button is to take the focus: an effect of an earlier one may still be waiting
  useHold(asking)
  useEffect(() => {
    if (follow.current !== asking) return
    follow.current = null
    box.current?.querySelector<HTMLElement>('button:last-of-type')?.focus({ preventScroll: true })
  }, [asking])
  const turn = (on: boolean) => { follow.current = on; setAsking(on) }
  return (
    <span className="sure" ref={box} onKeyDown={(e) => { if (asking && e.key === 'Escape') { e.preventDefault(); turn(false) } }}>
      {asking ? (
        <>
          <span key="ask" className="muted">{word}?</span>
          <button key="yes" className="link" disabled={busy} onClick={(e) => { e.currentTarget.closest('.group')?.querySelector<HTMLElement>('h3')?.focus({ preventScroll: true }); follow.current = null; setAsking(false); yes() }}>yes</button>
          <button key="no" className="link" onClick={() => turn(false)}>no</button>
        </>
      ) : <button key="word" className="link" aria-label={`${word} ${of}`} onClick={() => turn(true)}>{word}</button>}
    </span>
  )
}
