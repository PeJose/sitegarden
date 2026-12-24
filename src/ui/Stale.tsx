import { useEngine } from '../live/store'
import { useNow } from '../lib/time'
import { staleText } from '../summary'

// Shown in place of "checked ... ago" while the statuses are not current.
export function Stale({ className }: { className: string }) {
  const link = useEngine((s) => s.link), seen = useEngine((s) => s.seen)
  const now = useNow(15000)
  return (
    <span className={`${className} stale-note`} role="status">
      {staleText({ link, seen }, now)}
      {link === 'signedout' && <button className="uline" onClick={() => location.reload()}>Sign in</button>}
    </span>
  )
}
