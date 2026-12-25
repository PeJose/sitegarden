import { useEffect, useState } from 'react'
import { useLoad } from '../lib/load'
import { follow, hear, useHold } from '../version'
import { Group, NotYet } from './bits'

type State = 'requested' | 'updating' | 'done' | 'rolledback' | 'nopull' | 'failed' | 'unheard'
export interface UpdateInfo { enabled: boolean; current: string; latest: string | null; checkedAt: number | null; failed: boolean; available: boolean; checking?: boolean; auto: boolean; agent: boolean; readOnly?: boolean; last: { state: State; version: string } | null }

const POLL_MS = 3000, LOOKS = 10, PAUSE_MS = 30_000 // the server asks no sooner either
const PAST: Partial<Record<State, (version: string) => string>> = {
  rolledback: (v) => `${v} did not start, so the previous version and its data were brought back.`,
  nopull: (v) => `${v} could not be downloaded. Try again in a while.`,
  unheard: (v) => `The update to ${v} did not start: the updater on the server did not pick it up. Nothing was changed, so try again when it runs.`,
  failed: (v) => `The update to ${v} did not finish. The log on the server says why.`,
}
const send = (method: 'POST' | 'PUT', body: unknown, url = '/api/update', signal?: AbortSignal) => fetch(url, { method, signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

// It belongs to the whole of Settings, not to its category: an update is followed wherever one looks meanwhile.
export function useUpdates() {
  const { data: info, problem, slow, load } = useLoad<UpdateInfo>('/api/update', true)
  const [error, setError] = useState('')
  const [pressed, setPressed] = useState<'checking' | 'pause' | null>(null)
  const [given, setGiven] = useState(false) // GitHub took too long, so nobody looks for the answer any more
  useEffect(() => {
    if (pressed !== 'pause') return
    const timer = setTimeout(() => setPressed(null), PAUSE_MS)
    return () => clearTimeout(timer)
  }, [pressed])
  const busy = info?.last?.state === 'requested' || info?.last?.state === 'updating', checking = !!info?.checking && !busy
  useHold(busy)
  useEffect(() => {
    if (busy) follow() // somebody watches it, and was told that the page loads again after it
    else if (info) {
      if (info.last?.state === 'unheard') follow(false) // it never began
      hear(info.current)
    }
  }, [busy, info])
  useEffect(() => {
    if (!busy && !checking) return
    let stopped = false, n = 0, timer: ReturnType<typeof setTimeout>
    const next = () => { // after the answer: a new load cancels a slow one
      if (stopped) return
      if (busy || n++ < LOOKS) timer = setTimeout(() => void load().then(next), POLL_MS)
      else setGiven(true)
    }
    setGiven(false)
    next()
    return () => { stopped = true; clearTimeout(timer) }
  }, [busy, checking, load])

  const act = async (method: 'POST' | 'PUT', body: unknown, url?: string, signal?: AbortSignal, refused?: () => void) => {
    setError('')
    const res = await send(method, body, url, signal).catch(() => null)
    const said = res && !res.ok ? ((await res.json().catch(() => null)) as { error?: string } | null)?.error : ''
    if (!res?.ok) refused?.() // before it looks again: an update that runs all the same is followed then
    if (!res?.ok) setError(said?.includes('read-only') ? said : res?.status === 403 ? 'Sign in to change this.' : 'That did not work. Try again in a while.')
    await load()
  }
  const check = async () => {
    if (pressed) return
    setPressed('checking')
    await act('POST', {}, '/api/update/check', AbortSignal.timeout(10_000))
    setPressed('pause')
  }
  return { data: info, problem, slow, load, error, pressed, busy, checking, given, act, check }
}

export function Updates({ of: { data: info, problem, slow, load, error, pressed, busy, checking, given, act, check } }: { of: ReturnType<typeof useUpdates> }) {
  if (!info) return <Group title="Updates" spot="updates"><NotYet problem={problem} slow={slow} what="the update status" to="see updates" again={load} /></Group>
  if (!info.enabled) return <Group title="Updates" spot="updates"><p className="muted note">Looking for updates is turned off on the server (SITEGARDEN_UPDATES).</p></Group>
  const { current, latest, checkedAt, failed, available, last, agent, readOnly } = info
  const message = busy
    ? `Updating to ${last!.version}. The map goes away for a minute or two, then this page reloads.`
    : available ? `Version ${latest} is available.` : checking && !given ? 'Still checking…' : failed || latest === null || given ? 'Could not check for a new version, or one is still being published.' : 'This is the newest version.'
  const past = !busy && last && last.version !== current && PAST[last.state]?.(last.version)

  return (
    <Group title="Updates" spot="updates">
      <div className="update">
        <p role="status">{message} {available && !busy && <a href={`https://github.com/PeJose/sitegarden/releases/tag/v${latest}`} target="_blank" rel="noreferrer">What is new ↗</a>}</p>
        {available && agent && !busy && !readOnly && <button key="update" className="btn primary" onClick={() => { follow(); void act('POST', { version: latest }, undefined, undefined, () => follow(false)) }}>Update to {latest}</button>}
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
