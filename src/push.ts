// This browser's side of phone notifications: permission, the push subscription, and telling the server about it.
export interface PushInfo { key: string | null; devices: { id: number; label: string; created: number; last_ok: number | null }[] }
export type Obstacle = 'insecure' | 'install' | 'old' | 'unsupported' | 'blocked'

const ON = 'sitegarden-push' // this device's id, while notifications are wanted here: a subscription the browser dropped is then made again
export const lastId = () => { try { return Number(localStorage.getItem(ON)) || null } catch { return null } }
const want = (id: number | null) => { try { if (id) localStorage.setItem(ON, String(id)); else localStorage.removeItem(ON) } catch { /* private mode */ } }

// Why notifications cannot be turned on here, if so. iOS has them only in an app on the home screen, and says "unsupported" in the browser.
export function obstacle(): Obstacle | null {
  if (!isSecureContext) return 'insecure'
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    if (!/iPhone|iPad|iPod/.test(navigator.userAgent) && !(/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)) return 'unsupported' // an iPad says it is a Mac
    return matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone ? 'old' : 'install'
  }
  return Notification.permission === 'denied' ? 'blocked' : null
}

const worker = () => Promise.race([navigator.serviceWorker.ready, new Promise<never>((_, no) => setTimeout(() => no(new Error('no service worker')), 10_000))])
const encoded = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
const post = (url: string, body: object) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
export const loadInfo = async (): Promise<PushInfo> => { const r = await fetch('/api/push'); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json() }

// The subscription for the server's current key; one made for another key gets nothing any more and is replaced.
async function subscription(key: string) {
  const { pushManager } = await worker(), old = await pushManager.getSubscription(), its = old?.options?.applicationServerKey
  if (old && (!its || encoded(its) === key)) return { sub: old }
  await old?.unsubscribe()
  return { sub: await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }), replaces: old?.endpoint }
}

// Tells the server about the subscription this browser has, in case the server lost it or the browser changed it. Gives the device's id, null when notifications are off, 'unsure' when they were on and the server did not answer.
async function report(info?: PushInfo): Promise<number | null | 'unsure'> {
  if (obstacle() || Notification.permission !== 'granted') return null
  let on = lastId() !== null
  try {
    on ||= !!await (await worker()).pushManager.getSubscription()
    if (!on) return null
    const { key } = info ?? await loadInfo()
    if (!key) return null
    const { sub, replaces } = await subscription(key), res = await post('/api/push', { ...sub.toJSON(), replaces, sync: true })
    if (!res.ok) return 'unsure'
    const r = await res.json() as { id: number } | { removed: true }
    if ('id' in r) { want(r.id); return r.id }
    want(null) // removed from another device
    await sub.unsubscribe()
    return null
  } catch { return on ? 'unsure' : null }
}
let running: ReturnType<typeof report> | undefined // the app's start and Settings may ask at the same time
export const syncPush = (info?: PushInfo) => running ??= report(info).finally(() => { running = undefined })

// From a tap only: browsers ignore, or punish, a question nobody asked for. `key` is known by then, as iOS forgets the tap while something loads.
export async function turnOn(key: string): Promise<{ id: number } | { error: 'dismissed' | 'blocked' | 'full' | 'failed' }> {
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') return { error: permission === 'denied' ? 'blocked' : 'dismissed' }
  try {
    const { sub, replaces } = await subscription(key), res = await post('/api/push', { ...sub.toJSON(), replaces })
    if (res.ok) { const r = await res.json() as { id: number }; want(r.id); return r }
    await sub.unsubscribe()
    return { error: res.status === 409 ? 'full' : 'failed' }
  } catch { return { error: 'failed' } }
}
export const removeDevice = async (id: number) => { const r = await fetch(`/api/push/${id}`, { method: 'DELETE' }); return r.ok || r.status === 404 }
export async function turnOff(id: number) {
  want(null)
  const told = await removeDevice(id).catch(() => false)
  const gone = await (await (await worker()).pushManager.getSubscription())?.unsubscribe() // even when the server did not hear of it: the push service will tell it
  return told || !!gone
}
export async function sendTest(id: number): Promise<'ok' | 'slow' | 'gone' | 'refused' | 'unreachable' | 'wait' | 'failed'> {
  try { const r = await post(`/api/push/${id}/test`, {}); return r.status === 202 ? 'slow' : r.ok ? 'ok' : (await r.json()).error ?? 'failed' } catch { return 'failed' }
}
