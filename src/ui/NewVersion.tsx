import { loadNew, useNewVersion } from '../version'

// Only while the page could not load the new version by itself: something may be lost, or somebody is reading.
export function NewVersion() {
  const v = useNewVersion()
  return <div className="newer" role="status">{v && <><span>A new version is ready.</span><button className="btn ghost" onClick={loadNew}>Reload</button></>}</div>
}
