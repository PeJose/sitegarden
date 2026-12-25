import { useRef, useState } from 'react'
import { useLoad } from '../lib/load'
import { ago } from '../lib/time'
import { Activity } from './Activity'
import { Group, NotYet, ReadOnly, Sure } from './bits'
import { during, useHold } from '../version'
import type { Info, Load } from './Settings'

const LIMIT_MS = 10_000
interface Tok { id: number; name: string; created: number; last_used: number | null }
const day = (t: number) => new Date(t).toLocaleDateString()

// It belongs to the whole of Settings: a new token is shown once, and must not be lost by looking into another category.
export function useTokens() {
  const { data, problem, slow, load } = useLoad<Tok[]>('/api/tokens', true)
  const [made, setMade] = useState<{ name: string; token: string } | null>(null) // the one time the value is shown
  useHold(!!made)
  const [copied, setCopied] = useState(false) // the app's toast sits under this page, so the button says it
  const [err, setErr] = useState('')
  const refused = async (r: Response | null, text: string) => { const { error } = (await r?.json().catch(() => null)) as { error?: string } ?? {}; setErr(error?.includes('read-only') ? error : text) }
  const [generating, setGenerating] = useState(false)
  const sending = useRef(false) // two presses of Enter would make two, and the value of the first would never be seen
  const generate = async (name: string) => {
    if (sending.current) return false
    sending.current = true; setGenerating(true)
    try { return await during(make(name)) } finally { sending.current = false; setGenerating(false) }
  }
  const make = async (name: string) => {
    setErr('')
    let r: Response | null = null, got: { name: string; token: string } | null = null
    try {
      r = await fetch('/api/tokens', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }), signal: AbortSignal.timeout(LIMIT_MS) })
      if (r.ok) got = await r.json()
    } catch { r = null } // no answer, or half of one
    if (!r) { setErr(`The server did not answer in time, so it is not known whether the token was made. Look in the list: if “${name.trim()}” is there, revoke it and generate it again.`); void load(); return false }
    if (!got) { await refused(r, r.status === 400 ? 'Name it with 1 to 64 characters.' : 'Could not generate a token.'); return false }
    setMade(got); setCopied(false); void load()
    return true
  }
  const revoke = async (id: number) => {
    setErr('')
    const r = await fetch(`/api/tokens/${id}`, { method: 'DELETE' }).catch(() => null)
    if (!r?.ok && r?.status !== 404) await refused(r, 'Could not revoke it. Try again in a while.')
    void load()
  }
  const copy = () => navigator.clipboard.writeText(made!.token).then(() => setCopied(true), () => setErr('Could not copy; select the token and copy it by hand.'))
  return { data, problem, slow, load, made, copied, err, generating, generate, revoke, copy }
}

const HOW = { password: 'with the password', tailscale: 'through Tailscale', server: 'with the server’s own token', token: 'with an API token' }
function Access({ info }: { info: Info }) {
  const s = info.signIn
  return (
    <>
      <dl className="kv">
        {s && <><dt>Sign-in</dt><dd>{s.mode === 'off' ? 'Off: whoever can open this page may change everything' : s.mode === 'tailscale' ? 'Through Tailscale' : 'With a password'}</dd></>}
        {s?.by && <><dt>You are</dt><dd>{s.by === 'server' ? '' : `${s.user}, `}signed in {HOW[s.by]}</dd></>}
        <dt>Read-only</dt><dd>{info.readOnly ? 'On (SITEGARDEN_READ_ONLY): nothing can be started or changed from here' : 'Off'}</dd>
      </dl>
    </>
  )
}

export function Security({ info: { data: info, problem, slow, load }, tokens: t }: { info: Load<Info>; tokens: ReturnType<typeof useTokens> }) {
  const [name, setName] = useState(''), token = info?.signIn?.by === 'token'
  return (
    <>
      <Group title="Access" spot="access">{info ? <Access info={info} /> : <NotYet problem={problem} slow={slow} what="who is signed in" to="see this" again={load} />}</Group>
      <Group title="API tokens" spot="tokens">
        <p className="note">Lets a program such as <code>sg</code> or a GitHub Action read statuses and change the map without signing in. It cannot sign in, switch plugins, choose deploys or start them.</p>
        {info?.readOnly ? <ReadOnly what="no token can be generated or revoked" /> : t.problem !== 'denied' && (
          <form className="tokform" onSubmit={(e) => { e.preventDefault(); void t.generate(name).then((ok) => { if (ok) setName((n) => (n === name ? '' : n)) }) }}>
            <input value={name} onInput={(e) => setName(e.currentTarget.value)} placeholder="Token name, e.g. ci" aria-label="Token name" maxLength={64} />
            <button className="btn primary" disabled={!name.trim() || t.generating}>{t.generating ? 'Generating…' : 'Generate'}</button>
          </form>
        )}
        {t.err && <p key="err" className="muted note" role="alert">{t.err}</p>}
        {t.made && (
          <div key="made" className="once" role="status">
            <div className="muted">{t.made.name}: shown once. Store it now.</div>
            <code>{t.made.token}</code>
            <button className="btn ghost" onClick={t.copy}>{t.copied ? 'Copied' : 'Copy'}</button>
          </div>
        )}
        {(t.problem || !t.data) && <NotYet key="not" problem={t.problem} slow={t.slow} token={token} what="the list of tokens" to="manage tokens" again={t.load} />}
        {t.problem !== 'denied' && t.data?.map((x) => (
          <div key={x.id} className="irow">
            <b>{x.name}</b>
            <span className="muted">created {day(x.created)} · last used {x.last_used ? ago(x.last_used) : 'never'}</span>
            <span className="grow" />
            {!info?.readOnly && <Sure word="Revoke" of={x.name} yes={() => void t.revoke(x.id)} />}
          </div>
        ))}
      </Group>
      <Activity token={token} />
    </>
  )
}
