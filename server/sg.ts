import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import readline from 'node:readline/promises'
import { Writable } from 'node:stream'

// pnpm sg plan | apply | pull | schema | hash-password | deploy | arrange [--undo] [--server URL] [--yes] [--no-wait] [--local-render] [--force] [--base FILE]
// plan/apply/pull talk to a server (SITEGARDEN_SERVER, default http://localhost:8787); the server's latest revision is the state.
const args = process.argv.slice(2), cmd = args[0], flag = (n: string) => args.includes(`--${n}`)
const CONFIG_FILE = path.resolve(process.env.SITEGARDEN_CONFIG ?? path.join(import.meta.dirname, '../sitegarden.yaml'))
const at = args.indexOf('--server')
const server = ((at >= 0 ? args[at + 1] : undefined) ?? process.env.SITEGARDEN_SERVER ?? 'http://localhost:8787').replace(/\/$/, '')

// Local state: the revision this file was last pulled from or applied to, and the hash of the text at that point.
const STATE = path.join(path.dirname(CONFIG_FILE), '.sitegarden/state.json')
const sha = (s: string) => createHash('sha1').update(s).digest('hex')
function state(): { rev: number; base?: string } {
  try { const s = JSON.parse(fs.readFileSync(STATE, 'utf8')); if (s.server === server) return s } catch { /* none yet */ }
  return { rev: 0 } // matches only an empty server
}
function remember(rev: number, yaml: string) {
  fs.mkdirSync(path.dirname(STATE), { recursive: true })
  fs.writeFileSync(STATE, JSON.stringify({ server, rev, base: sha(yaml) }))
}

const die = (code: number, msg: string): never => { console.error(msg); process.exit(code) }

// --base FILE is for a checkout without that state, such as CI: the config as it was before this change. The server may have that text or already the new one; anything else was
// changed on the server, and is never overwritten. What changes there after this look is caught by the server, which takes a change only on top of the rev it was planned on.
const from = args.indexOf('--base'), sameText = (a: string, b: string) => a.trim() === b.trim() // as the server compares
async function baseRev(yaml: string): Promise<{ rev: number; differs: boolean }> {
  const file = from < 0 ? undefined : args[from + 1]
  if (from >= 0 && (!file || !fs.existsSync(file))) die(2, `--base needs a file with the config as it was before this change${file ? `: there is no ${file}` : ''}`)
  const s = await call('/api/state'), differs = !sameText(s.yaml, yaml)
  if (!file) return { rev: state().rev, differs }
  if (differs && !sameText(s.yaml, fs.readFileSync(file, 'utf8'))) die(3, `The config on the server (rev ${s.rev}) is neither the one before this change nor this one, so something was changed in the app or by hand. Nothing was applied.\nBring that home first (in a config repo: run "Bring home" and merge its pull request; else: sg pull), then make this change on top of it.`)
  return { rev: s.rev, differs }
}
// A server with auth on wants the API token (the secret SITEGARDEN_API_TOKEN there) as a bearer token.
const token = process.env.SITEGARDEN_TOKEN
async function go(url: string, init: RequestInit = {}) {
  const r = await fetch(url, token ? { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } } : init)
  return r.status === 401 ? die(4, 'server needs a token: set SITEGARDEN_TOKEN') : r
}
async function call(p: string, body?: unknown) {
  const r = await go(server + p, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch((e: Error) => die(1, `cannot reach ${server}: ${e.cause ?? e.message}`))
  const out = { status: r.status, body: (await r.json().catch(() => ({}))) as any }
  if (out.status === 409 && out.body.error === 'drift') die(3, from >= 0 ? `The config on the server changed a moment ago (rev ${out.body.rev}). Nothing was applied: run this again.` : `server is at rev ${out.body.rev}, you are based on rev ${state().rev}: run sg pull`)
  if (out.status === 422 || (out.status === 200 && out.body.ok === false)) {
    for (const i of out.body.issues) console.error(`${path.basename(CONFIG_FILE)}:${i.line}${i.path ? ` ${i.path}` : ''}: ${i.message}`)
    process.exit(1)
  }
  if (out.status === 403 && p === '/api/plan') die(1, `warning: applying this will be refused. ${out.body.error}`) // a plan with other plugins is not even made for a generated token
  return out.status === 200 ? out.body : die(1, `${server}${p}: ${out.status} ${out.body.error ?? ''}`)
}

async function plan() {
  const yaml = fs.readFileSync(CONFIG_FILE, 'utf8'), base = await baseRev(yaml), p = await call('/api/plan', { yaml, baseRev: base.rev })
  console.log(`server ${server} at rev ${p.rev}`)
  for (const w of p.warnings ?? []) console.log(`warning: ${w.message}`)
  for (const d of p.diff) console.log(`${d.op} ${d.kind} ${d.id}`)
  if (!p.diff.length) console.log(base.differs ? 'no projects, nodes or paths change, only other text (comments or settings)' : 'no changes')
  const { jobs, tiles, ms } = p.render
  console.log(jobs || tiles ? `to render: ${jobs} layers, ${tiles} tiles, ~${(ms / 1000).toFixed(1)} s` : 'nothing to render')
  return { yaml, p, differs: base.differs }
}

// Follows the event stream (progress lines) until the release for this plan is complete.
async function release(id: string, ctl: AbortController) {
  const done = async () => { const r = (await (await go(`${server}/api/release`)).json().catch(() => null)) as { id?: string; complete?: boolean } | null; return r?.id === id && !!r.complete }
  const res = await go(`${server}/api/events`, { signal: ctl.signal })
  return { done, wait: async (rev: number) => { // the stream replays recent events first, so progress is filtered by rev
    let buf = ''
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      buf += Buffer.from(chunk).toString()
      for (let i = buf.indexOf('\n\n'); i >= 0; i = buf.indexOf('\n\n')) {
        const frame = buf.slice(0, i); buf = buf.slice(i + 2)
        const ev = /^event: (.*)$/m.exec(frame)?.[1], data = /^data: (.*)$/m.exec(frame)?.[1]
        if (ev === 'apply.progress') { const p = JSON.parse(data!); if (p.rev === rev) console.log(`[apply] ${p.done}/${p.total} tiles`) }
        if (ev === 'apply.failed') { const p = JSON.parse(data!); if (p.rev === rev) die(1, `apply failed on the server: ${p.message}`) }
        if (ev === 'release' && await done()) return
      }
    }
  } }
}

// --local-render renders in a scratch DATA dir here; the pipeline is imported only after DATA is set, and only on this path.
async function localRenderer() {
  const s = await call('/api/state'), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-render-'))
  process.env.SITEGARDEN_DATA = tmp
  process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }))
  const [{ RENDERER, art }, { loadGraph, toRenderConfig }, { computePlan }, { renderTiles }] = await Promise.all([import('./store'), import('./config'), import('./plan'), import('./apply')])
  if (RENDERER !== s.renderer) die(1, `renderer mismatch: server has ${s.renderer}, this machine ${RENDERER}: nothing was uploaded`)
  // Renders the tiles the server lacks and uploads them; returns the positions the plan was made with.
  return async (yaml: string) => {
    const plan = computePlan(toRenderConfig(await loadGraph(yaml)), s.positions), names = [...new Set(plan.tiles.map((t) => t.name))]
    const miss = new Set((await call('/api/artifacts/missing', { names })).missing as string[]), todo = [...new Map(plan.tiles.filter((t) => miss.has(t.name)).map((t) => [t.name, t])).values()]
    console.log(`rendering ${todo.length} of ${names.length} tiles here`)
    await renderTiles(plan, todo)
    const put = async (n: string) => { const r = await go(`${server}/a/${n}`, { method: 'PUT', body: fs.readFileSync(art(n)) }); if (!r.ok) die(1, `upload of ${n} failed: ${r.status}`) }
    for (let i = 0; i < todo.length; i += 8) await Promise.all(todo.slice(i, i + 8).map((t) => put(t.name)))
    console.log(`uploaded ${todo.length} tiles`)
    return plan.world.positions
  }
}

async function sure(question: string) {
  if (flag('yes')) return
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  let answered = false
  rl.once('close', () => setImmediate(() => answered || die(1, '\nnobody answered, so nothing was done. Without a terminal, add --yes'))) // later, as the answer may come with the end of the input
  const a = await rl.question(`${question} [y/N] `)
  answered = true
  rl.close()
  if (!/^y(es)?$/i.test(a.trim())) die(1, 'aborted')
}

if (cmd === 'plan') {
  if ((await plan()).p.refused) process.exit(1) // a check of a pull request must not pass when the apply will be refused
} else if (cmd === 'apply') {
  const render = flag('local-render') ? await localRenderer() : null // first: a renderer mismatch stops everything
  const { yaml, p, differs } = await plan()
  if (differs) await sure('Apply?') // also for what shows nowhere on the map, such as auth
  const ctl = new AbortController(), rel = flag('no-wait') ? null : await release(p.release, ctl)
  const positions = await render?.(yaml)
  const r = await call('/api/apply', { yaml, baseRev: p.rev, planId: p.planId, render: render ? 'client' : 'server', positions })
  if (r.unchanged) console.log(`no changes, server stays at rev ${r.rev}`)
  else {
    if (from < 0) remember(r.rev, yaml)
    console.log(p.diff.length ? `applied as rev ${r.rev}` : `no graph changes, text changed: stored as rev ${r.rev}`)
    if (rel && !(await rel.done())) await rel.wait(r.rev)
    console.log(rel ? 'release published' : 'rendering on the server')
  }
  ctl.abort()
} else if (cmd === 'pull') {
  const s = await call('/api/state'), st = state(), local = fs.existsSync(CONFIG_FILE) ? fs.readFileSync(CONFIG_FILE, 'utf8') : null
  if (local !== null && local !== s.yaml && !flag('force') && (st.base ? sha(local) !== st.base : true)) die(1, `${path.basename(CONFIG_FILE)} has changes that were never applied: sg apply them, or pull with --force`)
  fs.writeFileSync(CONFIG_FILE, s.yaml)
  remember(s.rev, s.yaml)
  console.log(`pulled rev ${s.rev} into ${CONFIG_FILE}`)
} else if (cmd === 'hash-password') { // the password comes from stdin, hidden on a terminal; the hash goes to stdout for SITEGARDEN_PASSWORD_HASH
  let pw = ''
  if (process.stdin.isTTY) {
    const rl = readline.createInterface({ input: process.stdin, output: new Writable({ write: (_c, _e, done) => done() }), terminal: true })
    process.stderr.write('Password: ')
    pw = await rl.question('')
    rl.close()
    process.stderr.write('\n')
  } else { for await (const chunk of process.stdin) pw += chunk; pw = pw.replace(/\r?\n$/, '') }
  if (!pw) die(1, 'empty password')
  console.log(await (await import('./auth')).hashPassword(pw))
} else if (cmd === 'arrange') { // the map around the watchtower, or with --undo back as it was; with auth on it wants the server's own token, not a generated one
  type Now = { around: boolean; undo: boolean; drawing: boolean; stopped: boolean; back: boolean; progress: { done: number; total: number } | null }
  const undo = flag('undo'), now = async () => (await call('/api/arrange')) as Now, was = await now()
  if (undo ? !was.undo && !(was.back && was.stopped) : was.around && !(was.drawing && was.stopped)) die(1, undo ? was.back ? 'the earlier map is being drawn already' : 'there is no earlier arrangement to go back to' : was.drawing ? 'the map is being drawn already' : 'the map is already arranged around the watchtower')
  if (was.drawing && was.back !== undo) console.log(`${undo ? 'The estates stay where they were' : 'The estates stay around the watchtower'}: the other map was not complete yet, so nothing is drawn again.`)
  else console.log(`${undo ? 'The estates go back to their earlier places' : 'The estates move to new places around the watchtower'} and the server draws the whole map again, which takes some minutes. The present map stays until the new one is ready.${undo ? '' : ' sg arrange --undo takes it back.'}`)
  await sure(undo ? 'Go back?' : 'Arrange?')
  await call('/api/arrange', { to: undo ? 'before' : 'tower' })
  for (let last = ''; !flag('no-wait');) {
    const n = await now(), line = n.progress ? `[apply] ${n.progress.done}/${n.progress.total} tiles` : ''
    if (line && line !== last) console.log((last = line))
    if (!n.drawing) break
    if (n.stopped) die(1, `the drawing stopped, see the log of the server; the ${undo ? 'map around the watchtower' : 'earlier map'} is still shown`)
    await new Promise((r) => setTimeout(r, 2000))
  }
  console.log(flag('no-wait') ? 'drawing on the server' : undo ? 'the earlier map is there' : 'the new map is there')
} else if (cmd === 'schema') {
  const { schemaJson } = await import('./config')
  const file = path.join(path.dirname(CONFIG_FILE), 'schema.json')
  fs.writeFileSync(file, `${JSON.stringify(await schemaJson(), null, 2)}\n`)
  console.log(`wrote ${file}`)
} else if (cmd === 'deploy') { // update a server over ssh: sg deploy [--build ci|local|server] --host "root@box -p 22" [--dir D] [--version V] [--arch A] [--dry-run]
  const { deployPlan, sshArgv } = await import('./deploy')
  type Build = import('./deploy').Build
  const opt = (n: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined }
  const build = (opt('build') ?? 'ci') as Build, host = opt('host') ?? process.env.SITEGARDEN_DEPLOY_HOST, dry = flag('dry-run')
  if (build !== 'ci' && build !== 'local' && build !== 'server') die(2, '--build must be ci, local or server')
  if (!host) die(2, 'deploy needs --host "user@box [ssh options]" (or SITEGARDEN_DEPLOY_HOST)')
  const ssh = ['ssh', ...sshArgv(host!)], line = (a: string[]) => a.map((w) => /^[\w@%+=:,./<>-]+$/.test(w) ? w : `'${w.replace(/'/g, `'\\''`)}'`).join(' ')
  const git = (...a: string[]) => spawnSync('git', a, { cwd: path.join(import.meta.dirname, '..'), encoding: 'utf8' }).stdout.trim()
  let arch = opt('arch')
  if (build === 'local' && !arch) {
    if (dry) console.log(`# host arch: ${line([...ssh, 'uname', '-m'])}`)
    else { const r = spawnSync(ssh[0], [...ssh.slice(1), 'uname', '-m'], { encoding: 'utf8' }); if (r.status !== 0) die(1, 'cannot read the host architecture over ssh'); arch = r.stdout }
  }
  let plan
  try {
    plan = deployPlan({ build, host: host!, dir: opt('dir') ?? '/opt/sitegarden', version: opt('version'), arch, branch: git('rev-parse', '--abbrev-ref', 'HEAD').replace(/^HEAD$/, '') || undefined,
      pkgVersion: JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../package.json'), 'utf8')).version })
  } catch (e) { die(2, (e as Error).message) }
  const steps = [...plan!.local, ...plan!.remote.map((s) => [...ssh, s])]
  if (dry) for (const s of steps) console.log(line(s))
  else for (const s of steps) { const r = spawnSync(s[0], s.slice(1), { stdio: 'inherit' }); if (r.status !== 0) process.exit(r.status ?? 1) } // the host script exits 5 when the app never came up
} else {
  die(2, 'usage: pnpm sg plan | apply | pull | schema | hash-password | deploy | arrange [--undo] [--server URL] [--yes] [--no-wait] [--local-render] [--force] [--base FILE]')
}
process.exit(0)
