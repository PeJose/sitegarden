import { useEffect, useState } from 'react'
import { useLoad } from '../lib/load'
import { ago } from '../lib/time'
import { lastId, obstacle, removeDevice, sendTest, syncPush, turnOff, turnOn, type Obstacle, type PushInfo } from '../push'
import { Group, NotYet, Sure } from './bits'

const WHY: Record<Obstacle, string> = {
  insecure: 'Notifications need a secure connection. Open sitegarden at its https:// address.',
  install: 'On an iPhone or iPad, first add sitegarden to the home screen: tap Share, then “Add to Home Screen”. Then open it from there and come back to this page.',
  old: 'Notifications need iOS 16.4 or newer. Update this device, then come back to this page.',
  unsupported: 'This browser cannot show notifications from a website. Try the current version of Chrome, Edge, Firefox or Safari.',
  blocked: 'Notifications from sitegarden are blocked on this device. To allow them, open the site settings from the icon next to the address, or for an installed app the notification settings of the phone. Then come back to this page.',
}
const FAILED = { dismissed: 'Notifications stay off, because the question was closed without an answer.', blocked: '', full: 'Too many devices get notifications. Remove one first.', failed: 'Could not turn notifications on. Reload the page and try again.' }
const TESTED = {
  ok: 'Sent. It should show up in a few seconds.', wait: 'A test was sent a moment ago. Try again in a few seconds.',
  slow: 'The push service has not answered yet. The test may still show up.',
  gone: 'This device is no longer subscribed. Turn notifications off and on again.', refused: 'The browser’s push service refused the message. Turn notifications off and on again.',
  unreachable: 'The server could not reach the browser’s push service. Try again in a while.', failed: 'Could not ask the server for a test. Try again in a while.',
}

// Asked for when Settings opens, as the list of categories says whether they are on here.
export function useNotifications() {
  const { data: info, problem, slow, load } = useLoad<PushInfo>('/api/push', true)
  const [why, setWhy] = useState(obstacle)
  const [mine, setMine] = useState<number | null>(null) // this device's id while notifications are on here
  const [unsure, setUnsure] = useState(false) // they were on, but the server did not confirm it
  const [busy, setBusy] = useState(true) // until it is known whether they are
  const [said, setSaid] = useState('')
  useEffect(() => {
    const look = () => { if (!document.hidden) setWhy(obstacle()) } // back from the phone's settings
    document.addEventListener('visibilitychange', look)
    return () => document.removeEventListener('visibilitychange', look)
  }, [])
  const ready = !!info
  const check = async (stopped = () => false) => {
    const id = await syncPush(info!)
    if (stopped()) return
    setUnsure(id === 'unsure'); setMine(id === 'unsure' ? null : id); setBusy(false)
    if (typeof id === 'number' && !info!.devices.some((d) => d.id === id)) void load()
  }
  useEffect(() => {
    if (!ready) return
    let stopped = false
    void check(() => stopped)
    return () => { stopped = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, why])
  // The list was read again: this device was removed from another one, or the server can be asked now.
  useEffect(() => {
    if (info && !busy && (unsure || (mine !== null && !info.devices.some((d) => d.id === mine)))) void check()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info])

  // Changes run one at a time; the list is read again after each.
  const act = async (f: () => Promise<string>) => {
    setBusy(true); setSaid('')
    setSaid(await f().catch(() => 'That did not work. Try again in a while.'))
    setWhy(obstacle())
    await load()
    setBusy(false)
  }
  const toggle = () => act(async () => {
    if (mine !== null) { if (!await turnOff(mine)) return 'Could not turn notifications off. Try again in a while.'; setMine(null); return '' }
    const r = await turnOn(info!.key!)
    if ('error' in r) return FAILED[r.error]
    setMine(r.id)
    return ''
  })
  const self = mine ?? (unsure ? lastId() : null), others = info?.devices.filter((d) => d.id !== self) ?? []

  return { data: info, problem, slow, load, why, mine, self, unsure, busy, said, others, act, toggle, again: () => { setBusy(true); void check() } }
}

export function Notifications({ of: { data: info, problem, slow, load, why, mine, self, unsure, busy, said, others, act, toggle, again }, token }: { of: ReturnType<typeof useNotifications>; token: boolean }) {
  return (
    <div className="push">
      <Group title="This device">
        {!info ? <NotYet problem={problem} slow={slow} token={token} what="the notification settings" to="get notifications" again={load} /> : (
          <>
            {why ? <p className="note">{WHY[why]}</p>
              : !info.key ? <p className="note">Notifications are off: the keys set on the server do not work. Its log says why.</p>
              : unsure ? (
                <div className="update">
                  <p role="alert">Notifications were on for this device, but the server could not confirm that they still are.</p>
                  <button className="btn ghost" disabled={busy} onClick={again}>Try again</button>
                </div>
              ) : (
                <>
                  <label className="switch"><input type="checkbox" checked={mine !== null} disabled={busy} onChange={toggle} />Tell this device when something goes down and when it is back up</label>
                  {mine !== null && <button key="test" className="btn ghost" disabled={busy} onClick={() => act(async () => TESTED[await sendTest(mine)])}>Send a test</button>}
                </>
              )}
            {said && <p key="said" className="muted note" role="status">{said}</p>}
          </>
        )}
      </Group>
      {info && (
        <Group title="Other devices">
          {!others.length && <p className="muted note">No other device gets notifications.</p>}
          {others.length > 0 && unsure && self === null && <p className="muted note">Maybe this one is among them.</p>}
          {others.map((d) => (
            <div key={d.id} className="irow">
              <span className="device"><b>{d.label}</b><span className="muted">added {new Date(d.created).toLocaleDateString()} · last reached {d.last_ok ? ago(d.last_ok) : 'never'}</span></span>
              <span className="grow" />
              <Sure word="Remove" of={d.label} busy={busy} yes={() => void act(async () => await removeDevice(d.id) ? '' : 'Could not remove it. Try again in a while.')} />
            </div>
          ))}
        </Group>
      )}
    </div>
  )
}
