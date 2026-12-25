import { useEffect, useRef } from 'react'
import { mac } from '../keys'

const KEYS: [keys: string[], what: string, map?: true][] = [
  [[mac ? '⌘ K' : 'Ctrl K', '/'], 'Find a node, a link or an action'],
  [['← ↑ ↓ →'], 'Go to the next node that way'],
  [['Enter'], 'Show its details'],
  [['Esc'], 'Close what is on top'],
  [['['], 'Hide or show the menu', true],
  [['?'], 'This list'],
]
export function Shortcuts({ onClose, map }: { onClose: () => void; map: boolean }) {
  const box = useRef<HTMLElement>(null)
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null
    box.current?.focus({ preventScroll: true })
    return () => { if (back?.isConnected && (document.activeElement === document.body || !document.activeElement)) back.focus({ preventScroll: true }) }
  }, [])
  return (
    <section className="sheet keys" role="dialog" aria-label="Keyboard shortcuts" tabIndex={-1} ref={box}>
      <button className="x" onClick={onClose} aria-label="Close (Esc)">×</button>
      <h2>Keyboard shortcuts</h2>
      <dl>{KEYS.filter((k) => map || !k[2]).map(([keys, what]) => <div key={what}><dt>{keys.map((k) => <kbd key={k}>{k}</kbd>)}</dt><dd>{what}</dd></div>)}</dl>
    </section>
  )
}
