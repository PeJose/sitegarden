import { useEffect, useRef, useState } from 'react'
import { useLoad } from '../lib/load'
import { Group, NotYet } from './bits'

type State = 'requested' | 'updating' | 'done' | 'rolledback' | 'nopull' | 'failed'
export interface UpdateInfo { enabled: boolean; current: string; latest: string | null; checkedAt: number | null; failed: boolean; available: boolean; auto: boolean; agent: boolean; readOnly?: boolean; last: { state: State; version: string } | null }

const POLL_MS = 3000, PAUSE_MS = 30_000 // the server asks no sooner either
const PAST: Partial<Record<State, (version: string) => string>> = {
  rolledback: (v) => `${v} did not start, so the previous version and its data were brought back.`,
  nopull: (v) => `${v} could not be downloaded. Try again in a while.`,
  failed: (v) => `The update to ${v} did not finish. The log on the server says why.`,
}
const send = (method: 'POST' | 'PUT', body: unknown, url = '/api/update') => fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

// It belongs to the whole of Settings, not to its category: an update is followed wherever one looks meanwhile.
export function useUpdates() {
  const { data: info, problem, load } = useLoad<UpdateInfo>('/api/update')
  const [error, setError] = useState('')
  const [pressed, setPressed] = useState<'checking' | 'pause' | null>(null)
  const started = useRef<string | null>(null)
  useEffect(() => {
    if (!info) return
    started.current ??= info.current
    if (info.current !== started.current) location.reload()
  }, [info])
  useEffect(() => {
    if (pressed !== 'pause') return
    const timer = setTimeout(() => setPressed(null), PAUSE_MS)
    return () => clearTimeout(timer)
  }, [pressed])
  const busy = info?.last?.state === 'requested' || info?.last?.state === 'updating'
  useEffect(() => {
    if (!busy) return
    let stopped = false, timer: ReturnType<typeof setTimeout>
    const next = () => { if (!stopped) timer = setTimeout(() => void load().then(next), POLL_MS) } // after the answer: a new load cancels a slow one
    next()
    return () => { stopped = true; clearTimeout(timer) }
  }, [busy, load])

  const act = async (method: 'POST' | 'PUT', body: unknown, url?: string) => {
    setError('')
    const res = await send(method, body, url).catch(() => null)
    const said = res && !res.ok ? ((await res.json().catch(() => null)) as { error?: string } | null)?.error : ''
    if (!res?.ok) setError(said?.includes('read-only') ? said : res?.status === 403 ? 'Sign in to change this.' : 'That did not work. Try again in a while.')
    await load()
  }
  const check = async () => {
    if (pressed) return
    setPressed('checking')
    await act('POST', {}, '/api/update/check')
    setPressed('pause')
  }
  return { data: info, problem, load, error, pressed, busy, act, check }
}

export function Updates({ of: { data: info, problem, load, error, pressed, busy, act, check } }: { of: ReturnType<typeof useUpdates> }) {
  if (!info) return <Group title="Updates" spot="updates"><NotYet problem={problem} what="the update status" to="see updates" again={load} /></Group>
  if (!info.enabled) return <Group title="Updates" spot="updates"><p className="muted note">Looking for updates is turned off on the server (SITEGARDEN_UPDATES).</p></Group>
  const { current, latest, checkedAt, failed, available, last, agent, readOnly } = info
  const message = busy
    ? `Updating to ${last!.version}. The map goes away for a minute or two, then this page reloads.`
    : available ? `Version ${latest} is available.` : failed || latest === null ? 'Could not check for a new version, or one is still being published.' : 'This is the newest version.'
  const past = !busy && last && last.version !== current && PAST[last.state]?.(last.version)

  return (
    <Group title="Updates" spot="updates">
      <div className="update">
        <p role="status">{message} {available && !busy && <a href={`https://github.com/PeJose/sitegarden/releases/tag/v${latest}`} target="_blank" rel="noreferrer">What is new ↗</a>}</p>
        {available && agent && !busy && !readOnly && <button key="update" className="btn primary" onClick={() => act('POST', { version: latest })}>Update to {latest}</button>}
        {!busy && <button key="check" className="btn ghost" aria-disabled={!!pressed} onClick={() => void check()}>{pressed === 'checking' ? 'Checking…' : 'Check for updates'}</button>}
      </div>
      {!busy && checkedAt && <p className="muted note">Last checked {new Date(checkedAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}{pressed === 'pause' && '. You can check again in half a minute'}.</p>}
      {past && <p className="muted note">{past}</p>}
      {error && <p className="muted note" role="alert">{error}</p>}
      {agent || busy
        ? <label className="switch"><input type="checkbox" checked={info.auto} disabled={readOnly} onChange={(e) => act('PUT', { auto: e.currentTarget.checked })} />Update automatically, except to a new major version</label>
        : <p className="muted note">To update from here, install the updater once on the server, in the sitegarden folder: <code>sudo ./deploy/update.sh install</code></p>}
      {readOnly && <p className="muted note">Read-only mode is on, so {info.auto && agent ? 'automatic updates are paused and ' : ''}nothing can be updated from here.</p>}
    </Group>
  )
}
