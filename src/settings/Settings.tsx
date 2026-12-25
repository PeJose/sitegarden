import { useLayoutEffect, useRef, type MouseEvent } from 'react'
import { useLoad } from '../lib/load'
import { onPhone, useNarrow } from '../lib/usePhone'
import { useEngine } from '../live/store'
import type { Prefs } from '../prefs'
import { clock } from '../lib/time'
import { chev, round } from '../ui/icons'
import { NewVersion } from '../ui/NewVersion'
import { Advanced } from './Advanced'
import { General } from './General'
import { Integrations } from './Integrations'
import { Notifications, useNotifications } from './Notifications'
import { CATEGORIES, closeSettings, isCold, openRoute, pathOf, takeSpot, up, type Category, type Route } from './route'
import { usePull } from './pull'
import type { Note } from './outcome'
import { useRefresh } from './refresh'
import { Security, useTokens } from './Security'
import { advancedLine, generalLine, integrationsLine, notificationsLine, placeOf, securityLine, type Got, type Line, type Problem } from './summary'
import { useUpdates } from './Updates'

export interface Offer { id: string; offer: string; on: boolean; secrets: { name: string; state: 'set' | 'missing' | 'unreadable' }[] }
export interface Info {
  version: string; sdk: string; renderer: string; demo: boolean; config: { rev: number; at: number; source: string } | null; plugins: { id: string; version: string; status: 'loaded' | 'failed' }[]; offers: Offer[]
  // not from a server older than 1.11.0
  readOnly?: boolean; signIn?: { mode: 'off' | 'password' | 'tailscale'; user: string | null; by: 'password' | 'tailscale' | 'server' | 'token' | null }; deploys?: { node: string; workflow: string; ref: string | null }[]
}
export type Load<T> = Got<T> & { load: (how?: 'beside') => Promise<unknown> }
const TITLE: Record<Category, string> = { general: 'General', notifications: 'Notifications', integrations: 'Integrations', security: 'Security', advanced: 'Advanced' }
const NONE: Problem[] = []

function Said({ note, again }: { note: Note; again: () => void }) {
  const text = !note || note.is === 'done' ? '' : `${note.is === 'slow' ? 'This is taking long.' : 'Could not refresh.'}${note.from ? ` What you see is from ${clock(note.from)}.` : ''}`
  return <div className="refreshed" role="status">{text ? <><span>{text}</span><button className="btn ghost" onClick={again}>Try again</button></> : note && <span className="sr">Refreshed.</span>}</div>
}

function Away({ known }: { known: boolean }) {
  const link = useEngine((s) => s.link)
  if (link === 'live') return null
  return (
    <div className="away" role="status">
      {link === 'signedout' ? <><span>You are not signed in, so not everything is here.</span><button className="btn ghost" onClick={() => location.reload()}>Sign in</button></>
        : `The server cannot be reached. Look, theme and motion still work, the rest ${known ? 'is what was known last' : 'comes when it is back'}.`}
    </div>
  )
}

// A page over the map, which stays mounted underneath. Upright on a phone the list of categories and each category are pages of their own, else the list is a menu beside the category.
// What the lines of the list need is loaded here, each part by itself, so they and the categories say the same.
export function Settings({ route, prefs }: { route: Route; prefs: Prefs }) {
  const info = useLoad<Info>('/api/settings', true), updates = useUpdates(), push = useNotifications(), tokens = useTokens()
  const problems = useEngine((s) => s.server?.problems) ?? NONE, current = useEngine((s) => s.link === 'live')
  const narrow = useNarrow(), shown = route !== 'list' ? route : narrow ? null : 'general', list = narrow && !shown
  const of = (c: Category) => problems.filter((p) => placeOf(p.id) === c)
  const lines: Record<Category, Line> = {
    general: generalLine(updates, info.data?.version),
    notifications: notificationsLine(push, { blocked: push.why === 'blocked' ? 'blocked' : push.why && 'other', keys: !!push.data?.key, on: push.mine !== null, unsure: push.unsure, busy: push.busy, others: push.others.length }, onPhone() && matchMedia('(pointer: coarse)').matches ? 'phone' : 'device', of('notifications')),
    integrations: integrationsLine(info, of('integrations')),
    security: securityLine(tokens, info.data),
    advanced: advancedLine(info, of('advanced'), current),
  }

  const page = useRef<HTMLElement>(null), inner = useRef<HTMLDivElement>(null), was = useRef<Route | null>(null), top = useRef(0)
  useLayoutEffect(() => {
    const from = was.current, focus = (q: string) => { const e = inner.current?.querySelector<HTMLElement>(q); e?.focus({ preventScroll: true }); return e }
    was.current = route
    if (list && from) { // back on the list, where it was left
      inner.current!.scrollTop = top.current
      if (from !== 'list') focus(`[data-cat="${from}"]`)
      return
    }
    page.current!.scrollTop = inner.current!.scrollTop = 0
    const spot = takeSpot(), at = spot && focus(`[data-spot="${spot}"]`)
    if (at) at.scrollIntoView({ block: 'start' })
    else if (from || !isCold()) focus(list ? '.title' : '.panel .title')
    // eslint-disable-next-line react-hooks/exhaustive-deps -- turning the phone moves nothing
  }, [route])

  const { turning, note, refresh } = useRefresh(), sign = useRef<HTMLDivElement>(null), known = !!(info.data || updates.data || push.data || tokens.data)
  usePull(page, sign, refresh)
  const go = (e: MouseEvent<HTMLAnchorElement>, c: Category) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return // a tab of its own
    e.preventDefault()
    openRoute(c, narrow)
  }
  const token = info.data?.signIn?.by === 'token'
  return (
    <section className={`sheet wide settings${narrow ? '' : ' split'}`} aria-label="Settings" ref={page}>
      <button key="x" className="x" onClick={closeSettings} aria-label={narrow && shown ? 'Close Settings' : 'Close (Esc)'}>×</button>
      {narrow && shown && <button key="back" className="up" onClick={() => up(true)}>{chev(true)}Settings</button>}
      <button key="again" className={`again${turning ? ' turning' : ''}`} onClick={refresh} aria-label="Refresh" aria-busy={turning}>{round}</button>
      <div key="pull" className="pull" ref={sign} aria-hidden="true">{round}</div>
      <div key="inner" className="inner" ref={inner} onScroll={(e) => { if (list) top.current = e.currentTarget.scrollTop }}>
        <div key="told" className="told"><NewVersion /><Said note={note} again={refresh} /></div>
        {(list || !narrow) && (
          <nav key="nav" aria-label="Categories">
            <h2 className="title" tabIndex={-1}>Settings</h2>
            {list && <Away known={known} />}
            <ul className="cats">
              {CATEGORIES.map((c) => (
                <li key={c}>
                  <a href={pathOf(c)} data-cat={c} aria-current={shown === c ? 'page' : undefined} onClick={(e) => go(e, c)}>
                    <span className="cat"><b>{TITLE[c]}</b><span className="muted">{lines[c].text}</span></span>
                    {lines[c].mark && <i className={`flag ${lines[c].mark}`} aria-hidden="true" />}
                    {narrow && chev(false)}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        )}
        {shown && (
          <div key={shown} className="panel">
            <h2 className="title" tabIndex={-1}>{TITLE[shown]}</h2>
            <Away known={known} />
            {of(shown).map((p) => <p key={p.id} className="path-note">{p.text}</p>)}
            {shown === 'general' ? <General prefs={prefs} info={info} updates={updates} />
              : shown === 'notifications' ? <Notifications of={push} token={token} />
              : shown === 'integrations' ? <Integrations info={info} />
              : shown === 'security' ? <Security info={info} tokens={tokens} />
              : <Advanced info={info} />}
          </div>
        )}
      </div>
    </section>
  )
}
