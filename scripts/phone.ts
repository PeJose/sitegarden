import { execFileSync, execSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { BUDGET, summarize, type Row, type Sample } from './phone-stats'

const arg = (name: string, fallback = '') => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? fallback : process.argv[i + 1] }
const url = new URL(arg('url', 'http://localhost:4173'))
const label = arg('label', 'run'), only = arg('only'), emulated = arg('cdp')
const port = emulated || '9333'
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))
const fail = (message: string): never => { console.error(message); process.exit(1) }

function connectPhone(): string {
  const adb = (...args: string[]) => execFileSync('adb', args, { encoding: 'utf8' }).trim()
  const devices = adb('devices').split('\n').slice(1).filter(Boolean).map((line) => line.split('\t'))
  if (devices.length !== 1) fail(`need exactly one phone over adb, found ${devices.length}: plug it in and turn on USB debugging`)
  if (devices[0][1] !== 'device') fail(`phone is "${devices[0][1]}": unlock it and accept the USB debugging prompt`)
  adb('shell', 'input', 'keyevent', 'KEYCODE_WAKEUP')
  adb('shell', 'am', 'start', '-n', 'com.android.chrome/com.google.android.apps.chrome.Main')
  adb('forward', `tcp:${port}`, 'localabstract:chrome_devtools_remote')
  if (url.hostname === 'localhost') adb('reverse', `tcp:${url.port || 80}`, `tcp:${url.port || 80}`)
  return `${adb('shell', 'getprop', 'ro.product.model')}, Android ${adb('shell', 'getprop', 'ro.build.version.release')}`
}

const device = emulated ? 'desktop Chromium emulating a phone' : connectPhone()
const devtools = `http://127.0.0.1:${port}`
async function openTab() {
  for (let attempt = 0; attempt < 10; attempt++) {
    const response = await fetch(`${devtools}/json/new?about:blank`, { method: 'PUT' }).catch(() => null)
    if (response?.ok) return await response.json() as { id: string; webSocketDebuggerUrl: string }
    await sleep(500)
  }
  return fail(`Chrome does not answer on ${devtools}`)
}
const tab = await openTab()
const socket = new WebSocket(tab.webSocketDebuggerUrl)
await new Promise((done, reject) => { socket.onopen = done; socket.onerror = reject })
const waiting = new Map<number, { done: (value: never) => void; reject: (error: Error) => void }>()
let lastId = 0
socket.onmessage = ({ data }) => {
  const { id, result, error } = JSON.parse(String(data))
  if (!id) return
  if (error) waiting.get(id)?.reject(new Error(error.message)); else waiting.get(id)?.done(result as never)
  waiting.delete(id)
}
const send = <T = unknown>(method: string, params: object = {}): Promise<T> => new Promise((done, reject) => {
  waiting.set(++lastId, { done, reject })
  socket.send(JSON.stringify({ id: lastId, method, params }))
  setTimeout(() => { if (waiting.delete(lastId)) reject(new Error(`${method} timed out`)) }, 45_000).unref()
})
async function evaluate<T>(expression: string): Promise<T> {
  const { result, exceptionDetails } = await send<{ result: { value: T }; exceptionDetails?: { text: string; exception?: { description?: string } } }>('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
  return result.value
}

const startProbe = `(() => {
  const probe = window.__probe = { gaps: [], draws: 0, blank: 0, renders: window.__sgRenders, on: true }
  let last = 0, drawn = window.__sgTiles
  requestAnimationFrame(function tick(now) {
    if (!probe.on) return
    if (last) probe.gaps.push(now - last)
    last = now
    const tiles = window.__sgTiles
    if (tiles !== drawn) { drawn = tiles; probe.draws++; if (tiles.holes) probe.blank++ }
    requestAnimationFrame(tick)
  })
})()`
const stopProbe = `(() => { const p = window.__probe; p.on = false; return { gaps: p.gaps, draws: p.draws, blank: p.blank, renders: window.__sgRenders - p.renders } })()`

const touch = { gestureSourceType: 'touch' }
const pinch = (x: number, y: number, scaleFactor: number) => send('Input.synthesizePinchGesture', { x, y, scaleFactor, relativeSpeed: 400, ...touch })
const press = (name: string) => evaluate(`document.querySelector('[aria-label="${name}"]').click()`)
const scenarios: Record<string, { before?: (x: number, y: number) => Promise<unknown>; run: (x: number, y: number) => Promise<unknown> }> = {
  pan: { run: (x, y) => send('Input.synthesizeScrollGesture', { x, y, xDistance: -160, yDistance: -160, speed: 600, repeatCount: 3, repeatDelayMs: 50, preventFling: true, ...touch }) },
  'pinch-in': { run: (x, y) => pinch(x, y, 3) },
  'pinch-out': { before: (x, y) => pinch(x, y, 3), run: (x, y) => pinch(x, y, 0.33) },
  buttons: { run: async () => { for (const name of ['Zoom in', 'Zoom in', 'Zoom out', 'Zoom out']) { await press(name); await sleep(300) } } },
}

const rows: Row[] = []
try {
  await send('Page.enable')
  await send('Network.enable')
  await send('Network.setBypassServiceWorker', { bypass: true })
  if (emulated) {
    await send('Emulation.setDeviceMetricsOverride', { width: 412, height: 915, deviceScaleFactor: 2.625, mobile: true })
    await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  }
  await send('Page.bringToFront')
  for (const [name, { before, run }] of Object.entries(scenarios)) {
    if (only && !only.split(',').includes(name)) continue
    await send('Page.navigate', { url: 'about:blank' })
    await send('Page.navigate', { url: url.href })
    const deadline = Date.now() + 40_000
    while (!await evaluate<boolean>('location.href !== "about:blank" && !!window.__perf').catch(() => false)) {
      if (Date.now() > deadline) throw new Error(`the map did not show its tiles at ${url.href}`)
      await sleep(250)
    }
    if (await evaluate<boolean>('document.hidden')) throw new Error('Chrome is in the background: unlock the phone and keep it on screen')
    const [x, y] = await evaluate<[number, number]>(`(() => {
      const pane = document.querySelector('.pane')
      pane.scrollIntoView({ block: 'end', behavior: 'instant' })
      for (const fy of [0.5, 0.65, 0.35, 0.8]) for (const fx of [0.5, 0.7, 0.85]) {
        const x = Math.round(innerWidth * fx), y = Math.round(innerHeight * fy)
        if (pane.contains(document.elementFromPoint(x, y))) return [x, y]
      }
      throw new Error('no free spot on the map')
    })()`)
    await sleep(1500)
    if (before) { await before(x, y); await sleep(1500) }
    await evaluate(startProbe)
    await run(x, y)
    rows.push(summarize(name, await evaluate<Sample>(stopProbe)))
    console.log(JSON.stringify(rows.at(-1)))
  }
} catch (error) {
  console.error(String(error))
  process.exitCode = 2
}
await fetch(`${devtools}/json/close/${tab.id}`).catch(() => null)
socket.close()
if (process.exitCode) process.exit()

if (!emulated && rows.length) {
  const commit = execSync('git describe --always --dirty', { encoding: 'utf8' }).trim()
  appendFileSync('perf/results.md', `\n## ${new Date().toISOString().slice(0, 10)} phone ${label}\n\ncommit ${commit} · ${device}\n\n\`\`\`json\n${rows.map((row) => JSON.stringify(row)).join('\n')}\n\`\`\`\n`)
}
const over = rows.filter((row) => !row.ok).map((row) => row.scenario)
console.log(over.length ? `over budget (p95 ${BUDGET.p95} ms, blank ${BUDGET.blank}): ${over.join(', ')}` : `all within budget on ${device}`)
process.exit(over.length ? 1 : 0)
