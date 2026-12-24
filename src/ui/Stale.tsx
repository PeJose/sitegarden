import type { ReactNode } from 'react'
import { useEngine } from '../live/store'
import { useNow } from '../lib/time'
import { staleText, staleWord } from '../summary'

// Its children while the statuses are current, else why they are not and how old they are.
export function Stale({ className, children }: { className: string; children?: ReactNode }) {
  const link = useEngine((s) => s.link), seen = useEngine((s) => s.seen), changed = useEngine((s) => s.updatedAt)
  const now = useNow(15000)
  if (link === 'live') return <span className={className}>{children}</span>
  return (
    <span className={`${className} stale-note`}>
      <span>{staleText({ link, seen }, Math.max(now, changed))}</span>
      {link === 'signedout' && <button className="uline" onClick={() => location.reload()}>Sign in</button>}
    </span>
  )
}

// Read out once when the connection is lost: always on the page, and without the age, which would be announced each time it changes.
export function StaleAlert() {
  const link = useEngine((s) => s.link)
  return <div className="sr" role="status">{staleWord(link)}</div>
}
