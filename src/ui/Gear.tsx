import { useEngine } from '../live/store'
import { needsOwner } from '../settings/summary'
import { gear } from './icons'

// Opens Settings. The mark is there only while something waits for the owner, not for an update.
export function Gear({ className, onClick }: { className: string; onClick: () => void }) {
  const needed = useEngine((s) => s.link === 'live' && !!s.server?.problems.some(needsOwner))
  return <button className={`${className} to-settings`} aria-label="Settings" title={needed ? 'sitegarden itself needs a look' : undefined} onClick={onClick}>{gear}{needed && <i className="flag bad" aria-hidden="true" />}</button>
}
