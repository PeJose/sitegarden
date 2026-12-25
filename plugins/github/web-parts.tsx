import type { ReactNode } from 'react'

// Shared by the sections of this plugin. Classes come from the host's CSS (`feed`).
// An address on github.com, or nothing when a part is not what it should be.
export function link(repo: string, kind: 'actions/runs' | 'commit' | 'pull', id: number | string): string | undefined {
  if (!/^(?!\.{1,2}\/)[\w.-]+\/(?!\.{1,2}$)[\w.-]+$/.test(repo) || !(kind === 'commit' ? /^[0-9a-f]{40,64}$/ : /^[1-9]\d{0,15}$/).test(String(id))) return
  return `https://github.com/${repo}/${kind}/${id}`
}
export const took = (ms: number) => { const s = Math.round(ms / 1000); return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min${s % 60 && s < 600 ? ` ${s % 60} s` : ''}` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min` }
export function ago(at: number, now: number): string {
  const m = Math.floor((now - at) / 60_000)
  return !at ? '' : m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.floor(m / 60)} h ago` : `${Math.floor(m / 1440)} days ago`
}
export const dots = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' · ')

export function Row({ href, mark, title, children }: { href?: string; mark: string; title: string; children: ReactNode }) {
  const body = <><span className={`mark ${mark}`} aria-hidden="true" /><b title={title}>{title}</b><span className="muted">{children}</span></>
  return href ? <a className="feed-row" href={href} target="_blank" rel="noreferrer">{body}</a> : <div className="feed-row">{body}</div>
}
