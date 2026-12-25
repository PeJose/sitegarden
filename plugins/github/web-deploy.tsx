import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { act, useDetails, useEdges, useMode, useStatuses, useWish } from '@sitegarden/web-sdk'
import { Row, ago, dots, link, took } from './web-parts'
import type { Choice, DeployDetails, DeployRun, Details } from './types'

const RISE_MS = 500 // the second tap of a double tap must not say yes to a question that has just come under the finger
type Said = { ok: boolean; say: string; of?: string } | null
const run = async (action: string, body: Parameters<typeof act>[1]): Promise<Said> => { const { ok, lost, say } = await act(action, body); return { ok: ok && !lost, say } }

// Asks before anything is started. It takes the focus, Esc and "No" give it back.
function Confirm({ yes, no, children, onYes, onNo }: { yes: string; no: string; children: ReactNode; onYes: () => void; onNo: () => void }) {
  const box = useRef<HTMLDivElement>(null), id = useId(), since = useRef(0)
  useEffect(() => { since.current = performance.now(); box.current?.focus({ preventScroll: true }); box.current?.scrollIntoView({ block: 'nearest' }) }, [])
  return (
    <div className="ask" role="alertdialog" aria-labelledby={id} tabIndex={-1} ref={box} onKeyDown={(e: KeyboardEvent<HTMLElement>) => { if (e.key === 'Escape') { e.stopPropagation(); onNo() } }}>
      <p id={id}>{children}</p>
      <div className="ask-row">
        <button className="btn primary" onClick={() => { if (performance.now() - since.current > RISE_MS) onYes() }}>{yes}</button>
        <button className="btn ghost" onClick={onNo}>{no}</button>
      </div>
    </div>
  )
}

const WORD: Record<DeployRun['state'], string> = { running: 'Deploying', waiting: 'Waiting', passed: 'Deployed', failed: 'Deploy failed', cancelled: 'Cancelled', skipped: 'Skipped' }
const MARK: Record<DeployRun['state'], string> = { running: 'run', waiting: 'run', passed: 'ok', failed: 'bad', cancelled: '', skipped: '' }
function DeployRow({ d, r, now }: { d: DeployDetails; r: DeployRun; now: number }) {
  const mine = d.mine?.run === r.id && d.mine.attempt === r.attempt ? d.mine : null
  return (
    <Row href={link(d.repo, 'actions/runs', r.id)} mark={MARK[r.state]} title={`${WORD[r.state]}${r.title ? `: ${r.title}` : ''}`}>
      {dots(r.live ? r.at > 0 && `for ${took(Math.max(0, now - r.at))}` : ago(r.at, now), r.ms !== null && `took ${took(r.ms)}`, mine ? `started here by ${mine.by}` : r.who, r.attempt > 1 && `attempt ${r.attempt}`, r.sha)}
      {mine?.likely && ' · most likely the one you started: GitHub’s answer was lost'}
    </Row>
  )
}

// What is asked, as it was when the question opened: neither its words nor what is sent follow a config that changes meanwhile. The server refuses when they differ.
interface Question { what: 'deploy' | 'rerun' | 'cancel'; run?: DeployRun; repo: string; workflow: string; ref: string }
export function DeployPanel({ d, now, nodeId, off, reload, changed }: { d: DeployDetails; now: number; nodeId: string; off?: string | null; reload: () => Promise<void>; changed?: () => void }) {
  const [question, setAsking] = useState<Question | null>(null), [busy, setBusy] = useState(false), [said, setSaid] = useState<Said>(null)
  const [setup, setSetup] = useState(false)
  const row = useRef<HTMLDivElement>(null), back = useRef(false)
  const live = d.runs.find((r) => r.live), newest = d.runs[0], done = d.runs.find((r) => !r.live && (r.state === 'passed' || r.state === 'failed'))
  const why = off ?? d.why, going = !!live || !!d.ask || busy, seen = `${newest?.id} ${newest?.attempt} ${newest?.state}`
  // What a question was about may be gone or another one by now: then it is not answered any more.
  const asking = question && !why && (question.what === 'cancel' ? live?.id === question.run?.id : !going && (question.what === 'deploy' || (newest?.id === question.run?.id && newest?.state === 'failed'))) ? question : null
  useEffect(() => { if (!asking && back.current) { back.current = false; (row.current?.querySelector<HTMLElement>('button:not(:disabled)') ?? row.current)?.focus({ preventScroll: true }) } }, [asking])
  const no = () => { back.current = true; setAsking(null) }
  const yes = async () => {
    const { what, run: r, repo, workflow, ref } = question!
    back.current = true; setAsking(null); setBusy(true); setSaid(null)
    const answer = await run(what, { node: nodeId, run: r?.id, expect: { repo, workflow, ref } })
    setSaid(answer && { ...answer, of: seen })
    await reload()
    setBusy(false)
  }
  const ask = (what: Question['what'], r?: DeployRun) => { setSaid(null); setAsking({ what, run: r, repo: d.repo, workflow: d.workflow, ref: d.ref }) }
  useWish(nodeId, 'deploy', () => { if (!why && !going && !question) ask('deploy') })
  const plan = asking && <>workflow <b>{asking.workflow}</b> on branch <b>{asking.ref}</b> of <b>{asking.repo}</b></>, of = asking?.run
  return (
    <section className="feed" aria-label="Deploy">
      <div className="mono-label">DEPLOY</div>
      {d.problem && <p className="feed-note warn">{d.problem}{d.at ? ` What you see is from ${ago(d.at, now)}.` : ''}</p>}
      {d.ask && <p className="feed-note" role="status">{d.ask.state === 'lost'
        ? `GitHub did not answer when ${d.ask.by} asked for ${d.ask.act === 'deploy' ? 'a deploy' : 'the failed jobs to run again'} ${ago(d.ask.at, now)}. The server is looking whether it started; nothing is sent again.`
        : `${d.ask.act === 'deploy' ? 'Deploy started' : 'The failed jobs run again'}, asked for by ${d.ask.by} ${ago(d.ask.at, now)}. GitHub has not shown it yet.`}</p>}
      {live && <DeployRow d={d} r={live} now={now} />}
      {done && <DeployRow d={d} r={done} now={now} />}
      {newest && !newest.live && newest !== done && <DeployRow d={d} r={newest} now={now} />}
      {!d.runs.length && !d.ask && d.at && <p className="feed-note">No deploy of this branch yet.</p>}
      {d.note && now - d.note.at < 86_400_000 && <p className="feed-note warn">{d.note.text}</p>}
      {said && (!said.ok || said.of === seen) && <p className={`feed-note${said.ok ? '' : ' warn'}`} role={said.ok ? 'status' : 'alert'}>{said.say}</p>}
      {asking?.what === 'deploy' && <Confirm yes="Start the deploy" no="Not now" onYes={yes} onNo={no}>Start {plan}?</Confirm>}
      {asking?.what === 'rerun' && of && <Confirm yes="Run them again" no="Not now" onYes={yes} onNo={no}>Run the failed jobs of deploy {of.id} again ({of.sha}{of.title && `, “${of.title}”`})? It is {plan}.</Confirm>}
      {asking?.what === 'cancel' && of && <Confirm yes="Cancel the deploy" no="Let it run" onYes={yes} onNo={no}>Cancel deploy {of.id}, {plan}? What it has uploaded so far stays as it is.</Confirm>}
      {why ? <p className="feed-note">{why}</p> : !asking && (
        <div className="ask-row" ref={row} tabIndex={-1}>
          {live ? <button className="btn ghost" disabled={busy || d.cancelling === live.id} onClick={() => ask('cancel', live)}>{d.cancelling === live.id ? 'Cancelling…' : 'Cancel the deploy…'}</button>
            : <button className="btn primary" disabled={going} onClick={() => ask('deploy')}>{busy ? 'Asking GitHub…' : d.ask ? 'Deploying…' : 'Deploy…'}</button>}
          {!going && newest?.state === 'failed' && <button className="btn ghost" onClick={() => ask('rerun', newest)}>Run failed jobs again…</button>}
        </div>
      )}
      {!asking && <p className="feed-note">{d.workflow} on {d.ref}{!off && changed && <> · <button className="feed-more" aria-expanded={setup} onClick={() => setSetup(!setup)}>Change</button></>}</p>}
      {setup && !off && <Setup nodeId={nodeId} current={d.workflow} onDone={() => { setSetup(false); void reload(); changed?.() }} />}
    </section>
  )
}

// Picks the workflow. The server offers the ones that can be started by hand, and pins the choice to the default branch.
function Setup({ nodeId, current, onDone }: { nodeId: string; current?: string; onDone: () => void }) {
  const [offer, setOffer] = useState<{ branch: string; workflows: Choice[] } | null>(null), [said, setSaid] = useState<Said>(null), [pick, setPick] = useState(current ?? ''), [busy, setBusy] = useState(false)
  const name = useId(), box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let gone = false
    void act<{ branch: string; workflows: Choice[] }>('deploy-options', { node: nodeId }).then((r) => { if (gone) return; if (r.ok && r.data) setOffer(r.data); else setSaid({ ok: false, say: r.say }) })
    return () => { gone = true }
  }, [nodeId])
  useEffect(() => { if (offer) box.current?.scrollIntoView({ block: 'nearest' }) }, [offer])
  const save = async (choice: string | null) => {
    setBusy(true); setSaid(null)
    const r = await run('deploy-setup', { node: nodeId, choice })
    setBusy(false)
    if (r?.ok) onDone(); else setSaid(r)
  }
  const can = offer?.workflows.filter((w) => !w.why) ?? [], cannot = offer?.workflows.filter((w) => w.why) ?? []
  return (
    <div className="ask" ref={box}>
      {!offer && !said && <p>Asking GitHub for the workflows…</p>}
      {offer && <p>{can.length ? <>Which workflow deploys this repo? It will be started on branch <b>{offer.branch}</b>.</> : 'No workflow of this repo can be started by hand. Add “workflow_dispatch:” under “on:” in its file.'}</p>}
      {can.map((w) => <label key={w.file} className="switch"><input type="radio" name={name} checked={pick === w.file} onChange={() => setPick(w.file)} /><span>{w.name}<span className="muted"> {w.file}</span></span></label>)}
      {cannot.length > 0 && <p className="muted">{cannot.map((w) => `${w.file} ${w.why}`).join('. ')}.</p>}
      {said && <p role="alert">{said.say}</p>}
      <div className="ask-row">
        {can.length > 0 && <button className="btn primary" disabled={busy || !can.some((w) => w.file === pick) || pick === current} onClick={() => void save(pick)}>{busy ? 'Saving…' : 'Use this one'}</button>}
        {current && <button className="btn ghost" disabled={busy} onClick={() => void save(null)}>No deploys from here</button>}
      </div>
    </div>
  )
}

const OFF = { readOnly: 'The server is in read-only mode, so nothing can be started from here.', demo: 'The map is in demo mode, so nothing real can be started from here.' }
function useOff() { const m = useMode(); return m.readOnly ? OFF.readOnly : m.demo ? OFF.demo : null }

function Loaded({ nodeId, changed }: { nodeId: string; changed?: () => void }) {
  const { data, now, reload } = useDetails<DeployDetails>('deploy', nodeId), off = useOff()
  return data && <DeployPanel d={data} now={now} nodeId={nodeId} off={off} reload={reload} changed={changed} />
}
// A repo without `deploy:` offers to choose one.
function Repo({ nodeId }: { nodeId: string }) {
  const { data, reload } = useDetails<Details>('github', nodeId), off = useOff(), { demo } = useMode(), [open, setOpen] = useState(false)
  if (data?.deploy) return <Loaded nodeId={nodeId} changed={() => { setOpen(false); void reload() }} />
  if (data?.deploy !== false || demo) return null // not read yet, made-up data, or nothing to choose in demo mode
  return (
    <section className="feed" aria-label="Deploy">
      <div className="mono-label">DEPLOY</div>
      <p className="feed-note">{off ?? 'No workflow is chosen for this repo, so nothing can be started from here.'}</p>
      {!off && (open ? <Setup nodeId={nodeId} onDone={() => void reload()} /> : <div className="ask-row"><button className="btn ghost" onClick={() => setOpen(true)}>Choose a workflow…</button></div>)}
    </section>
  )
}
// On a repo, and on the site that one repo deploys to.
export function DeployFor({ nodeId }: { nodeId: string }) {
  const statuses = useStatuses(), edges = useEdges(), has = (id: string, check: string) => !!statuses[id]?.checks.some((c) => c.id === check)
  if (has(nodeId, 'github')) return <Repo nodeId={nodeId} />
  const from = [...new Set(edges.filter((e) => e.to === nodeId && e.type === 'deploy').map((e) => e.from))].filter((id) => has(id, 'deploy'))
  return from.length === 1 ? <Loaded key={from[0]} nodeId={from[0]} /> : null
}
