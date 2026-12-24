import { useState, type ReactNode } from 'react'
import { defineWebPlugin, useDetails, useStatuses } from '@sitegarden/web-sdk'
import type { Commit, Details, Pull, Run, RunState } from './types'

// Classes from the host's CSS (`feed`); only the web SDK is imported. Text goes in as text, and every address is built here.
const FEW = 3
const MARK: Record<RunState, string> = { running: 'run', waiting: 'run', passed: 'ok', failed: 'bad', cancelled: '', skipped: '' }

// An address on github.com, or nothing when a part is not what it should be.
export function link(repo: string, kind: 'actions/runs' | 'commit' | 'pull', id: number | string): string | undefined {
  if (!/^(?!\.{1,2}\/)[\w.-]+\/(?!\.{1,2}$)[\w.-]+$/.test(repo) || !(kind === 'commit' ? /^[0-9a-f]{40,64}$/ : /^[1-9]\d{0,15}$/).test(String(id))) return
  return `https://github.com/${repo}/${kind}/${id}`
}
const took = (ms: number) => { const s = Math.round(ms / 1000); return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min${s % 60 && s < 600 ? ` ${s % 60} s` : ''}` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min` }
export function ago(at: number, now: number): string {
  const m = Math.floor((now - at) / 60_000)
  return !at ? '' : m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.floor(m / 60)} h ago` : `${Math.floor(m / 1440)} days ago`
}
const dots = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' · ')

function Row({ href, mark, title, children }: { href?: string; mark: string; title: string; children: ReactNode }) {
  const body = <><span className={`mark ${mark}`} aria-hidden="true" /><b title={title}>{title}</b><span className="muted">{children}</span></>
  return href ? <a className="feed-row" href={href} target="_blank" rel="noreferrer">{body}</a> : <div className="feed-row">{body}</div>
}
function List<T>({ title, of, none, row }: { title: string; of: T[]; none: string; row: (x: T) => ReactNode }) {
  const [all, setAll] = useState(false)
  return (
    <section className="feed" aria-label={title}>
      <div className="mono-label">{title.toUpperCase()}</div>
      {of.length ? (all ? of : of.slice(0, FEW)).map(row) : <p className="feed-note">{none}</p>}
      {of.length > FEW && <button className="feed-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${of.length}`}</button>}
    </section>
  )
}

export function Panel({ d, now, failed }: { d: Details; now: number; failed?: boolean }) {
  const runs = d.runs, branch = d.branch ?? 'the default branch', running = runs?.filter((r) => r.state === 'running').length ?? 0
  return (
    <>
      <section className="feed" aria-label="GitHub">
        <div className="mono-label">GITHUB</div>
        {d.problem && <p className="feed-note warn">{d.problem}{d.retryAt && d.retryAt > now ? ` Next try in ${Math.max(1, Math.ceil((d.retryAt - now) / 60_000))} min.` : ''}{d.at ? ` What you see is from ${ago(d.at, now)}.` : ''}</p>}
        {d.renamed && <p className="feed-note warn">This repo is now called {d.repo}. Change it in the config too.</p>}
        {d.failing.map((f) => <Row key={f.workflow} href={link(d.repo, 'actions/runs', f.run)} mark="bad" title={f.name}><span className="bad">failed</span> on {dots(branch, ago(f.at, now))}</Row>)}
        {(d.at || !d.problem) && <p className="feed-note">
          {runs && dots(!d.failing.length && (d.partial ? `No failed run among the latest on ${branch}` : runs.some((r) => r.state === 'passed') ? `CI passed on ${branch}` : runs.length ? `No finished run on ${branch} yet` : `No CI runs on ${branch}`), running > 0 && `${running} running now`)}
          {runs && ' · '}{d.demo ? 'made-up data' : failed ? 'could not be read again' : d.at ? `asked ${ago(d.at, now)}` : 'not asked yet'}
        </p>}
      </section>
      {runs && runs.length > 0 && <List title="Recent runs" of={runs} none="" row={(r: Run) => <Row key={r.id} href={link(d.repo, 'actions/runs', r.id)} mark={MARK[r.state]} title={r.title || r.name}><span className={r.state === 'failed' ? 'bad' : undefined}>{r.state}</span> · {dots(r.name, r.state === 'running' ? `for ${took(Math.max(0, now - r.at))}` : r.ms !== null && took(r.ms), r.who, r.sha, r.state !== 'running' && ago(r.at, now))}</Row>} />}
      {d.pulls && <List title={`Waiting to ship${d.pulls.length ? ` · ${d.pulls.length}${d.morePulls ? '+' : ''}` : ''}`} of={d.pulls} none="No open pull requests" row={(p: Pull) => <Row key={p.number} href={link(d.repo, 'pull', p.number)} mark={p.draft ? '' : 'ok'} title={p.title}>{dots(`#${p.number}`, p.draft && 'draft', p.who, ago(p.at, now))}</Row>} />}
      {d.commits && <List title="Latest commits" of={d.commits} none="No commits yet" row={(c: Commit) => <Row key={c.sha} href={link(d.repo, 'commit', c.sha)} mark="" title={c.title}>{dots(c.sha.slice(0, 7), c.who, ago(c.at, now))}</Row>} />}
    </>
  )
}

// Only for nodes the server watches on GitHub.
function Watched({ nodeId }: { nodeId: string }) {
  return useStatuses()[nodeId]?.checks.some((c) => c.id === 'github') ? <GitHub nodeId={nodeId} /> : null
}
function GitHub({ nodeId }: { nodeId: string }) {
  const { data, failed, now } = useDetails<Details>('github', nodeId)
  if (data) return <Panel d={data} now={now} failed={failed} />
  return <section className="feed" aria-label="GitHub"><div className="mono-label">GITHUB</div><p className="feed-note">{failed ? 'Could not be read from the server.' : 'Loading…'}</p></section>
}

export default defineWebPlugin({
  id: 'github',
  register: (ctx) => ctx.add({ id: 'details:github:repo', slot: 'node', input: 'details', render: ({ nodeId }) => <Watched key={nodeId} nodeId={nodeId} /> }),
})
