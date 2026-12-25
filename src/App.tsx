import { useCallback, type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useEngine } from './live/store'
import { nodeById } from './mock/data'
import { usePrefs } from './prefs'
import { cover } from './motion'
import { HeroSmear } from './ui/HeroSmear'
import { estateOf, pinAt, useWorld, type WorldData } from './world'
import { MapView, flyTo, focusPin, walk } from './map/MapView'
import { ROOF, TOWER, towerAt, towerScale } from './map/tower'
import { shortcut, topmost } from './keys'
import { viewport } from './map/viewport'
import { heroInset } from './lib/view'
import { isNarrow, useNarrow, usePhone } from './lib/usePhone'
import { lastPlace, onAsk, usePlace } from './select'
import { cameFrom, goBack, onOpenList } from './lists'
import { Hero } from './ui/Hero'
import { NewVersion } from './ui/NewVersion'
import { StatusStrip } from './ui/StatusStrip'
import { CommandBar, openPalette } from './ui/CommandBar'
import type { Go } from './ui/commands'
import { Shortcuts } from './ui/Shortcuts'
import { useToast } from './ui/useToast'
import { Stale, StaleAlert } from './ui/Stale'
import { Controls } from './ui/Controls'
import { known, Popover } from './ui/Popover'
import { NodeSheet, type Picked } from './ui/NodeSheet'
import { extConfig, registry } from './ext/registry'
import { Settings } from './settings/Settings'
import { closeSettings, openRoute, settingsRoute, settle, up, useRoute, type Route } from './settings/route'
import { Boring } from './Boring'

const params = new URLSearchParams(location.search) // ?select=copperleaf-site&still=1 are for screenshots

export default function App() {
  return <><StaleAlert /><View /></>
}

function View() {
  const prefs = usePrefs(), page = useSettingsPage()
  const world = useWorld()
  const current = useEngine((s) => s.link === 'live')
  const [keys, setKeys] = useState(false), keysNow = useRef(keys)
  keysNow.current = keys && !page.open
  useEffect(() => { cover(page.open); if (page.open) setKeys(false) }, [page.open])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = shortcut(e)
      if (s === 'escape' && keysNow.current) { e.preventDefault(); e.stopPropagation(); return setKeys(false) } // one press, one thing: not the command bar under it as well
      if (settingsRoute()) return
      if (s === 'keys') { e.preventDefault(); setKeys((k) => !k) }
      if (s === 'palette') setKeys(false) // the view under it does the rest
    }
    addEventListener('keydown', onKey, true) // before the view: what is closed here closes nothing below
    return () => removeEventListener('keydown', onKey, true)
  }, [])
  const showKeys = useCallback(() => setKeys(true), [])
  // Settings does not wait for the map: it is where a server that cannot draw one is looked after.
  return (
    <>
      <div style={{ display: 'contents' }} inert={page.open}>{!world ? <div className="app">{!current && <div className="strip-wrap"><div className="strip bare"><Stale className="when" /></div></div>}</div> : prefs.style === 'boring' ? <Boring page={page} setStyle={prefs.setStyle} showKeys={showKeys} /> : <Fun {...prefs} page={page} world={world} current={current} showKeys={showKeys} />}</div>
      {keys && world && !page.open && <Shortcuts map={prefs.style !== 'boring'} onClose={() => setKeys(false)} />}
      {page.route && <Settings route={page.route} prefs={prefs} />}
    </>
  )
}

export type SettingsPage = ReturnType<typeof useSettingsPage>
// Settings is a page over the map or the plain view, which stay mounted. Its addresses and the way back are in settings/route.ts.
function useSettingsPage() {
  const route = useRoute(), narrow = useNarrow(), open = route !== null
  const back = useRef(false) // the focus goes back to the button: it is lost when the page behind Settings becomes inert
  const show = useCallback((r: Route = 'list', spot?: string) => openRoute(r, isNarrow(), spot), [])
  const leave = useCallback(() => { back.current = false; closeSettings() }, []) // for something else that takes the focus
  useLayoutEffect(() => settle(narrow), [narrow, route]) // before anybody can go back
  useEffect(() => {
    if (open) { back.current = true; return }
    if (!back.current) return
    back.current = false
    document.querySelector<HTMLElement>('.to-settings')?.focus({ preventScroll: true })
  }, [open])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (settingsRoute() && shortcut(e) === 'escape') { e.preventDefault(); up(isNarrow()) } }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])
  return { route, open, show, leave }
}

function Fun({ scheme, toggleScheme, setStyle, page, world, current, showKeys }: ReturnType<typeof usePrefs> & { page: SettingsPage; world: WorldData; current: boolean; showKeys: () => void }) {
  const [picked, setPicked] = useState<Picked | null>(() => { const id = lastPlace ? lastPlace.node : params.get('select'); return id && world.estates.some((e) => e.pins[id]) ? { id } : null })
  const selected = picked?.id
  const [panel, setPanel] = useState<string | null>(lastPlace ? lastPlace.panel : params.get('panel') && `tab:essentials:${params.get('panel')}`) // a tab id
  usePlace(picked?.id ?? null, panel)
  const [toast, say] = useToast()
  const [size, setSize] = useState<{ w: number; h: number } | null>(null) // measured, so the first frame matches the design exactly
  const box = useRef<HTMLDivElement>(null)
  const app = useRef<HTMLDivElement>(null)
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem('sitegarden-hero') === 'hidden' } catch { return false } })
  const phone = usePhone()
  // The node whose estate stands out while the rest of the map is faded. On a phone a tap on a pin does not start it: the finger knows where it is, and with a sheet over
  // half of the map every tap would only flash the other half. It starts there when the map flew to a node from a list, the command bar or a notification, and then follows the taps.
  const [focus, setFocus] = useState<string | null>(phone ? null : picked?.id ?? null)
  const collapsed = hidden && !phone // the menu sheet of a phone has its own state
  const [menu, setMenu] = useState(false)
  const toggle = () => setHidden((h) => { try { localStorage.setItem('sitegarden-hero', h ? 'open' : 'hidden') } catch { /* private mode */ } return !h })

  const pick = (p: Picked | null) => {
    setPicked(p)
    setPanel(null)
    setFocus((f) => (!p || p.id === TOWER ? null : !phone || p.zoom || f ? p.id : null))
  }
  useLayoutEffect(() => {
    const r = box.current!.getBoundingClientRect()
    setSize({ w: Math.round(r.width), h: Math.round(r.height) })
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.round(e.contentRect.width), h: Math.round(e.contentRect.height) }))
    ro.observe(box.current!)
    return () => ro.disconnect()
  }, [])

  const closePanel = () => { const tab = panel!; setPanel(null); goBack(tab) }
  const press = (e: KeyboardEvent) => {
    const s = shortcut(e)
    if (!s || s === 'keys' || settingsRoute()) return // a page over the map has its own Esc
    if (s === 'menu') return phone ? undefined : toggle()
    if (s === 'palette') {
      e.preventDefault()
      if (!phone) return openPalette()
      openMenu(true) // the bar is in there
      return void requestAnimationFrame(openPalette)
    }
    if (s !== 'escape') { // an arrow, on the map or before anything has the focus
      const at = document.activeElement
      if ((phone && menu) || (at && at !== document.body && !at.closest('.pane'))) return
      e.preventDefault()
      walk(s, picked?.id)
      if (picked) pick(null) // the card would lie over what comes next
      return
    }
    if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur()
    const top = topmost({ panel, card: picked, menu, focus })
    if (top === 'panel') closePanel()
    else if (top === 'card') { // the estate stays in focus for one more press, now without the card over it
      if (document.activeElement?.closest('.pop') && !phone) focusPin(picked!.id)
      setPicked(null)
      if (phone) setFocus(null)
    } else if (top === 'menu') setMenu(false)
    else if (top === 'focus') setFocus(null)
  }
  const pressRef = useRef(press)
  pressRef.current = press
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => pressRef.current(e)
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])

  const pickFromPanel = (id: string, keys = false) => {
    pick({ id, zoom: 1.4, keys })
    if (phone) return // the sheet moves the map, once it knows its own size
    const [x, y] = pinAt(id)
    flyTo(x, y, 1.4)
  }
  const askedRef = useRef(pickFromPanel)
  const jump = (id: string) => { if (nodeById(id)) { setMenu(false); pickFromPanel(id, true) } }
  askedRef.current = (id) => { if (nodeById(id)) page.leave(); jump(id) }
  useEffect(() => onAsk((id) => askedRef.current(id)), [])
  const { leave } = page
  useEffect(() => onOpenList((tab) => { leave(); setMenu(false); setPicked(null); setPanel(tab) }), [leave])

  const openMenu = (open: boolean) => { if (open) pick(null); setMenu(open) } // what would lie over it
  const go: Go = {
    node: jump,
    estate: (id) => { const e = estateOf(id); setMenu(false); if (e) flyTo(e.cx, e.cy, Math.max(viewport.get().zoom, 1.3)) },
    settings: (to, spot) => { setMenu(false); page.show(to, spot) },
    theme: { to: scheme === 'night' ? 'Light' : 'Dark', run: toggleScheme },
    look: { to: 'Boring', run: () => setStyle('boring') },
    keys: phone ? undefined : showKeys,
  }
  const said = toast && <div className="toast" role="status">{toast}</div>

  return (
    <div className={`app${collapsed ? ' collapsed' : ''}${current ? '' : ' stale'}`} ref={app} style={{ '--inset': `${heroInset(size?.w ?? 1440, collapsed, phone)}px` } as CSSProperties}>
      <HeroSmear scheme={scheme} seed={world.seed} appRef={app} />
      <Hero onPanel={(id) => { cameFrom(); setMenu(false); setPanel(id) }} say={say} collapsed={collapsed} onToggle={toggle} phone={phone} go={go} menu={menu} setMenu={openMenu} />
      <div className="mapbox" ref={box} inert={phone && menu}>
        {size && <MapView world={world} scheme={scheme} size={size} collapsed={collapsed} phone={phone} focus={focus} onSelect={(id, keys) => pick(id ? { id, keys } : null)} />}
        <StatusStrip onPick={pickFromPanel} onSettings={() => page.show()} />
        {!page.open && <NewVersion key="newer" />}
        {phone ? size && <NodeSheet picked={picked && known(picked.id) ? picked : null} size={size} onClose={() => pick(null)} />
          : selected && known(selected) && <Anchored key={selected} picked={picked} boxW={size?.w ?? 1440} />}
        {panel && registry.resolve('sidepanel', 'tabs', extConfig.extensions).find((t) => t.id === panel)?.render({ onClose: closePanel, onPick: pickFromPanel })}
        {!phone && said}
        {!phone && <CommandBar say={say} go={go} />}
        <Controls scheme={scheme} toggleScheme={toggleScheme} />
      </div>
      {phone && said /* outside the box, which is inert while a command is typed in the menu */}
    </div>
  )
}

// Follows the pin without a React render per frame: the viewport subscription writes --x/--y on the card; React only sees the card flip above/below the pin.
function Anchored({ picked, boxW }: { picked: Picked; boxW: number }) {
  const wrap = useRef<HTMLDivElement>(null), { id } = picked
  useEffect(() => { if (picked.keys) wrap.current?.querySelector<HTMLElement>('.pop')?.focus({ preventScroll: true }) }, [picked]) // opened by keyboard: its links and buttons are next
  const [px, py] = pinAt(id), world = useWorld()!
  const at = ({ x, y, zoom }: { x: number; y: number; zoom: number }) => {
    if (id !== TOWER) return { x: px * zoom + x, y: py * zoom + y, below: py * zoom + y < 430 }
    const foot = towerAt(world)[1] * zoom + y, roof = foot + ROOF * zoom * towerScale(zoom), below = roof < 430 // the tower is tall: the card stands on its roof or hangs under its foot
    return { x: px * zoom + x, y: below ? Math.max(roof, Math.min(foot, innerHeight - 342)) : roof, below }
  }
  const [pos, setPos] = useState(() => at(viewport.get()))
  useLayoutEffect(() => {
    let { below } = pos
    const apply = (t: { x: number; y: number; zoom: number }) => {
      const p = at(t)
      if (p.below !== below) { below = p.below; setPos(p) }
      wrap.current?.querySelector<HTMLElement>('.pop')?.style.setProperty('--x', String(Math.min(Math.max(p.x, 147), Math.max(147, boxW - 147))))
      wrap.current?.querySelector<HTMLElement>('.pop')?.style.setProperty('--y', String(p.y))
      const arrow = wrap.current?.querySelector<HTMLElement>('.pop-arrow')
      arrow?.style.setProperty('--x', String(p.x)); arrow?.style.setProperty('--y', String(p.y))
    }
    apply(viewport.get())
    return viewport.subscribe(apply)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boxW, px, py])
  return <div ref={wrap} style={{ display: 'contents' }}><Popover nodeId={id} x={pos.x} y={pos.y} below={pos.below} boxW={boxW} /></div>
}
