import { useSyncExternalStore } from 'react'
import { alwaysCalm, deviceCalm, onMotion, setAlwaysCalm } from '../motion'
import type { Prefs } from '../prefs'
import { Group, NotYet } from './bits'
import type { Info, Load } from './Settings'
import { Updates, type useUpdates } from './Updates'

function Choice({ label, spot, options, children }: { label: string; spot: string; options: [name: string, on: boolean, pick: () => void][]; children: string }) {
  return (
    <div className="choice">
      <span id={`set-${spot}`} className="what" tabIndex={-1} data-spot={spot}>{label}</span>
      <div className="funswitch" role="group" aria-labelledby={`set-${spot}`}>
        {options.map(([name, on, pick]) => <button key={name} aria-pressed={on} onClick={pick}>{name}</button>)}
      </div>
      <span className="muted">{children}</span>
    </div>
  )
}

export function General({ prefs: { style, setStyle, scheme, setScheme }, info: { data: info, problem, slow, load }, updates }: { prefs: Prefs; info: Load<Info>; updates: ReturnType<typeof useUpdates> }) {
  const always = useSyncExternalStore(onMotion, alwaysCalm), device = useSyncExternalStore(onMotion, deviceCalm)
  return (
    <>
      <Group title="Appearance">
        <Choice label="Look" spot="look" options={[['Fun', style === 'fun', () => setStyle('fun')], ['Boring', style === 'boring', () => setStyle('boring')]]}>
          {style === 'fun' ? 'The garden map.' : 'A plain board with the same data.'}
        </Choice>
        <Choice label="Theme" spot="theme" options={[['Light', scheme === 'light', () => setScheme('light')], ['Dark', scheme === 'night', () => setScheme('night')]]}>
          {style === 'fun' ? 'The button on the map does the same.' : 'For the garden and this page. The plain board is always light.'}
        </Choice>
        <Choice label="Reduce motion" spot="motion" options={[['By device', !always, () => setAlwaysCalm(false)], ['Always', always, () => setAlwaysCalm(true)]]}>
          {always ? 'Nothing travels or flies on the map.' : device ? 'This device asks for less motion, so nothing travels or flies.' : 'This device does not ask for less, so the map moves.'}
        </Choice>
        <p className="muted note">Kept in this browser only.</p>
      </Group>
      <Updates of={updates} />
      <Group title="About">
        {!info ? <NotYet problem={problem} slow={slow} what="the version" to="see this" again={load} /> : (
          <p className="note">sitegarden {info.version}. <a href={`https://github.com/PeJose/sitegarden/releases/tag/v${info.version}`} target="_blank" rel="noreferrer">What changed in it ↗</a></p>
        )}
      </Group>
    </>
  )
}
