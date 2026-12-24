import { useCallback, type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { live, useEngine } from './live/store'
import { nodeById } from './mock/data'
import { usePrefs } from './prefs'
import { HeroSmear } from './ui/HeroSmear'
import { pinAt, useWorld, type WorldData } from './world'
import { MapView, flyTo } from './map/MapView'
import { viewport } from './map/viewport'
import { heroInset } from './lib/view'
import { onPhone, usePhone } from './lib/usePhone'
import { onAsk } from './select'
import { Hero } from './ui/Hero'
import { StatusStrip } from './ui/StatusStrip'
import { CommandBar } from './ui/CommandBar'
import { Stale, StaleAlert } from './ui/Stale'
import { Controls } from './ui/Controls'
import { Popover } from './ui/Popover'
import { NodeSheet, type Picked } from './ui/NodeSheet'
import { extConfig, registry } from './ext/registry'
import { Settings } from './settings/Settings'
import { Boring } from './Boring'

const params = new URLSearchParams(location.search) // ?select=copperleaf-site&still=1 are for screenshots

export default function App() {
  return <><StaleAlert /><View /></>
}

function View() {
  const prefs = usePrefs()
  const world = useWorld()
  const current = useEngine((s) => s.link === 'live')
  if (!world) return <div className="app">{!current && <div className="strip-wrap"><div className="strip bare"><Stale className="when" /></div></div>}</div>
  if (prefs.style === 'boring') return <Boring setStyle={prefs.setStyle} />
  return (
    <Fun {...prefs} world={world} current={current} />
  )
}

function Fun({ scheme, style, toggleScheme, setStyle, world, current }: ReturnType<typeof usePrefs> & { world: WorldData; current: boolean }) {
  const [picked, setPicked] = useState<Picked | null>(world.estates.some((e) => params.get('select') && e.pins[params.get('select')!]) ? { id: params.get('select')! } : null)
  const selected = picked?.id
  const [panel, setPanel] = useState<string | null>(params.get('panel') && `tab:essentials:${params.get('panel')}`) // a tab id
  const [settings, setSettings] = useState(() => location.pathname === '/settings') // /settings is a page over the map, which stays mounted
  const [toast, setToast] = useState('')
  const [size, setSize] = useState<{ w: number; h: number } | null>(null) // measured, so the first frame matches the design exactly
  const box = useRef<HTMLDivElement>(null)
  const app = useRef<HTMLDivElement>(null)
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem('sitegarden-hero') === 'hidden' } catch { return false } })
  const phone = usePhone()
  const collapsed = hidden && !phone // the menu sheet of a phone has its own state
  const [menu, setMenu] = useState(false)
  const toggle = () => setHidden((h) => { try { localStorage.setItem('sitegarden-hero', h ? 'open' : 'hidden') } catch { /* private mode */ } return !h })
  const toggleRef = useRef(toggle)
  toggleRef.current = toggle
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const say = useCallback((m: string) => {
    setToast(m)
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(''), 4500)
  }, [])
  useEffect(() => { live.say = say; return () => { live.say = undefined } }, [say])

  useLayoutEffect(() => {
    const r = box.current!.getBoundingClientRect()
    setSize({ w: Math.round(r.width), h: Math.round(r.height) })
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.round(e.contentRect.width), h: Math.round(e.contentRect.height) }))
    ro.observe(box.current!)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    const onPop = () => setSettings(location.pathname === '/settings')
    addEventListener('popstate', onPop)
    return () => removeEventListener('popstate', onPop)
  }, [])
  const opener = useRef<HTMLElement | null>(null) // what the focus goes back to: it is lost when the page behind Settings becomes inert
  const openSettings = () => { opener.current = document.activeElement as HTMLElement | null; history.pushState(null, '', '/settings'); setSettings(true) }
  const closeSettings = useCallback(() => { history.pushState(null, '', '/' + location.search); setSettings(false) }, [])
  useEffect(() => {
    const el = opener.current
    if (settings || !el) return
    opener.current = null
    el.focus({ preventScroll: true })
    if (document.activeElement !== el) document.querySelector<HTMLElement>('.peek')?.focus({ preventScroll: true }) // on a phone it was in the menu, which has closed
  }, [settings])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '[' && !e.metaKey && !e.ctrlKey && !e.altKey && !(e.target instanceof HTMLElement && e.target.closest('input,textarea,[contenteditable]'))) return onPhone() ? undefined : toggleRef.current()
      if (e.key !== 'Escape') return
      if (location.pathname === '/settings') return closeSettings()
      if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur()
      setMenu(false)
      setPanel((p) => { if (!p) setPicked(null); return null })
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [closeSettings])

  const pickFromPanel = (id: string) => {
    setPanel(null)
    setPicked({ id, zoom: 1.4 })
    if (phone) return // the sheet moves the map, once it knows its own size
    const [x, y] = pinAt(id)
    flyTo(x, y, 1.4)
  }
  const askedRef = useRef(pickFromPanel)
  askedRef.current = (id) => {
    if (!nodeById(id)) return
    setMenu(false)
    opener.current = null
    if (location.pathname === '/settings') closeSettings()
    pickFromPanel(id)
  }
  useEffect(() => onAsk((id) => askedRef.current(id)), [])

  const openMenu = (open: boolean) => { if (open) { setPicked(null); setPanel(null) } setMenu(open) } // what would lie over it
  const said = toast && <div className="toast" role="status">{toast}</div>

  return (
    <div className={`app${collapsed ? ' collapsed' : ''}${current ? '' : ' stale'}`} ref={app} style={{ '--inset': `${heroInset(size?.w ?? 1440, collapsed, phone)}px` } as CSSProperties}>
      <div style={{ display: 'contents' }} inert={settings}>
      <HeroSmear scheme={scheme} seed={world.seed} appRef={app} />
      <Hero onPanel={(id) => { setMenu(false); setPanel(id) }} onSettings={() => { setMenu(false); openSettings() }} say={say} collapsed={collapsed} onToggle={toggle} phone={phone} menu={menu} setMenu={openMenu} />
      <div className="mapbox" ref={box} inert={phone && menu}>
        {size && <MapView world={world} scheme={scheme} size={size} collapsed={collapsed} phone={phone} onSelect={(id) => { setPicked(id ? { id } : null); setPanel(null) }} />}
        <StatusStrip onPick={pickFromPanel} />
        {phone ? size && <NodeSheet picked={picked && nodeById(picked.id) ? picked : null} size={size} onClose={() => setPicked(null)} />
          : selected && nodeById(selected) && <Anchored key={selected} id={selected} boxW={size?.w ?? 1440} />}
        {panel && registry.resolve('sidepanel', 'tabs', extConfig.extensions).find((t) => t.id === panel)?.render({ onClose: () => setPanel(null), onPick: pickFromPanel })}
        {!phone && said}
        {!phone && <CommandBar say={say} />}
        <Controls scheme={scheme} style={style} toggleScheme={toggleScheme} setStyle={setStyle}  />
      </div>
      {phone && said /* outside the box, which is inert while a command is typed in the menu */}
      </div>
      {settings && <Settings onClose={closeSettings} />}
    </div>
  )
}

// Follows the pin without a React render per frame: the viewport subscription writes --x/--y on the card; React only sees the card flip above/below the pin.
function Anchored({ id, boxW }: { id: string; boxW: number }) {
  const wrap = useRef<HTMLDivElement>(null)
  const [px, py] = pinAt(id)
  const at = ({ x, y, zoom }: { x: number; y: number; zoom: number }) => ({ x: px * zoom + x, y: py * zoom + y })
  const [pos, setPos] = useState(() => at(viewport.get()))
  useLayoutEffect(() => {
    let below = pos.y < 430
    const apply = (t: { x: number; y: number; zoom: number }) => {
      const p = at(t)
      if (p.y < 430 !== below) { below = !below; setPos(p) }
      wrap.current?.querySelector<HTMLElement>('.pop')?.style.setProperty('--x', String(Math.min(Math.max(p.x, 147), Math.max(147, boxW - 147))))
      wrap.current?.querySelector<HTMLElement>('.pop')?.style.setProperty('--y', String(p.y))
      const arrow = wrap.current?.querySelector<HTMLElement>('.pop-arrow')
      arrow?.style.setProperty('--x', String(p.x)); arrow?.style.setProperty('--y', String(p.y))
    }
    apply(viewport.get())
    return viewport.subscribe(apply)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boxW, px, py])
  return <div ref={wrap} style={{ display: 'contents' }}><Popover nodeId={id} x={pos.x} y={pos.y} boxW={boxW} /></div>
}
