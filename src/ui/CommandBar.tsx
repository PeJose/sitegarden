import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { groups } from '../mock/data'
import { search, readRecent, remember, type Item } from '../palette'
import { commands, type Go } from './commands'

const eg = () => [groups[groups.length - 1]?.id ?? 'estate', groups[0]?.id ?? 'estate']
const hint = () => `Nothing found. Try “redeploy ${eg()[0]}”, “open ${eg()[1]} secrets” or “check everything”.`
const ICON: Record<Item['kind'], string> = {
  node: 'M12 21s7-6.3 7-11.5A7 7 0 0 0 5 9.5C5 14.7 12 21 12 21zM12 7.2v4.6M9.7 9.5h4.6',
  estate: 'M4 9c2-5 9-6 13-4s4 9 1 12-11 3-13-1-2-4-1-7z',
  do: 'M13 3L5 14h6l-1 7 8-11h-6z',
  link: 'M9 6H5v13h13v-4M13 4h7v7M20 4L10.5 13.5',
}
let back: HTMLElement | null = null // had the focus before a shortcut took it
export function openPalette() {
  const input = document.querySelector<HTMLInputElement>('.cmd input')
  if (!input) return
  if (document.activeElement !== input) back = document.activeElement as HTMLElement | null
  input.focus()
  input.select()
}

// The command bar, and with it the command palette: what is typed finds nodes, estates, links and actions. One bar for every view, only its place differs.
export function CommandBar({ say, go }: { say: (m: string) => void; go: Go }) {
  const [v, setV] = useState(''), [open, setOpen] = useState(false), [at, setAt] = useState(-1)
  const input = useRef<HTMLInputElement>(null), list = useRef<HTMLUListElement>(null)
  // Read once for each key that is typed and not for every status that comes: a list that moves under the finger is worse than a word that is a moment old.
  const found = useMemo(() => {
    if (!open) return []
    const { items, first } = commands(go, say)
    return search(v, items, readRecent(), first)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v, open])
  const active = v.trim() ? Math.min(Math.max(at, 0), found.length - 1) : Math.min(at, found.length - 1)
  useEffect(() => { if (active >= 0) list.current?.children[active]?.scrollIntoView({ block: 'nearest' }) }, [active])
  const close = () => { setOpen(false); setV(''); setAt(-1) }
  const leave = () => {
    close()
    input.current?.blur()
    if (back?.isConnected) back.focus({ preventScroll: true })
    back = null
  }
  const choose = (i: Item) => {
    if (i.off) return say(`${i.off}.`)
    remember(i.id)
    leave() // first: what runs may put the focus somewhere better
    i.run()
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (active >= 0) choose(found[active]); else if (v.trim()) say(hint())
  }
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.isComposing) return
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
    if (step && found.length) { e.preventDefault(); setOpen(true); setAt(active < 0 && step < 0 ? found.length - 1 : (active + step + found.length) % found.length) }
    if (e.key !== 'Escape') return
    e.preventDefault() // it closes nothing else
    leave()
  }
  const none = open && !!v.trim() && !found.length
  return (
    <form className="cmd" role="search" onSubmit={submit} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false) }}>
      <svg className="lead" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/></svg>
      <label htmlFor="cmd3" className="sr">Command</label>
      <input
        id="cmd3" type="text" ref={input} value={v} role="combobox" aria-expanded={open && found.length > 0} aria-controls="cmd-list" aria-autocomplete="list" aria-activedescendant={open && active >= 0 ? `cmd-${active}` : undefined}
        onChange={(e) => { setV(e.currentTarget.value); setAt(-1); setOpen(true) }} onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onKeyDown={key}
        placeholder={`Try “redeploy ${eg()[0]}” or “open ${eg()[1]} secrets”`} autoComplete="off" autoCapitalize="none" spellcheck={false} enterKeyHint="go"
      />
      <button type="submit" aria-label="Run">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>
      </button>
      <ul id="cmd-list" className="cmd-list" role="listbox" aria-label="Commands" ref={list} hidden={!open || !found.length} onMouseDown={(e) => e.preventDefault() /* the text keeps the focus */}>
        {open && found.map((i, n) => (
          <li key={i.id} id={`cmd-${n}`} role="option" aria-selected={n === active} aria-disabled={!!i.off} onMouseMove={() => { if (n !== active) setAt(n) }} onClick={() => choose(i)}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICON[i.kind]} /></svg>
            <span><b>{i.title}</b><span>{i.off ?? i.sub}</span></span>
          </li>
        ))}
      </ul>
      {none && <p className="cmd-list none">Nothing found</p>}
      <span className="sr" role="status">{open && v.trim() ? `${found.length || 'No'} result${found.length === 1 ? '' : 's'}` : ''}</span>
    </form>
  )
}
