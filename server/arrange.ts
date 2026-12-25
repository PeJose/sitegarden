import fs from 'node:fs'
import path from 'node:path'
import type { Positions } from '../src/gen/types'
import { TOWER } from '../src/gen/tower'
import { loadPositions, savePositions } from './config'
import { ART, currentRelease, DATA, writeAtomic } from './store'

// "Arrange the map around the watchtower": a map from before 1.12 keeps its places until somebody asks for this. It only changes the stored positions; the next
// apply draws what they mean. Until that is complete the map of before stays published, also over a restart, which goes on where it stopped.
const FILE = path.join(DATA, 'arrange.json')
// before: the places that "go back" gives; drawing: which of the two maps is being drawn; around: the places of the arranged map while the earlier one is drawn, so that this can be called off as well.
interface State { before: Positions | null; drawing: 'tower' | 'before' | null; around?: Positions }
export const arranged = (p = loadPositions()) => !!p[TOWER]?.centre
// It is written before the positions. When these could not follow (a full disk, a crash), they are what counts: nothing was asked for then.
function read(): State {
  let s: State = { before: null, drawing: null }
  try { s = { ...s, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) } } catch { return s }
  if (!s.drawing || arranged() === (s.drawing === 'tower')) return s
  return { before: s.drawing === 'tower' ? null : s.before, drawing: null }
}
const write = (s: State) => writeAtomic(FILE, JSON.stringify(s), true)

export const holding = () => !!read().drawing && !!currentRelease()
export const drawn = () => { const s = read(); if (s.drawing) write({ before: s.drawing === 'tower' ? s.before : null, drawing: null }) }
// ids: the estates of the config. Places of which none is there any more are no earlier map.
const known = (p: Positions | null, ids?: string[]) => !!p && (!ids || ids.some((id) => p[id]))
export function arrangement(ids?: string[]) {
  const s = read()
  return { around: arranged(), undo: s.drawing !== 'before' && known(s.before, ids), drawing: !!s.drawing, back: s.drawing === 'before' }
}

const MB = 1024 * 1024
export class NoRoom extends Error {}
// Both maps are on the disk until the new one is complete, so a second one of the same size has to fit, with something to spare. `share`: how much of it is still to be drawn.
export function room(share = 1, at = DATA, art = ART) {
  let used = 0, free: number
  try {
    for (const f of fs.readdirSync(art)) used += fs.statSync(path.join(art, f)).size
    const d = fs.statfsSync(at)
    free = d.bavail * d.bsize
  } catch { return } // not known: then it is tried
  const need = used * share * 1.25 + 20 * MB
  if (free < need) throw new NoRoom(`There is not enough room on the server's disk: drawing this map needs about ${Math.ceil(need / MB)} MB, and ${Math.floor(free / MB)} MB are free. The present map stays.`)
}

// null: done, else why not. The positions of before are kept, and undoing gives them back; groups added since then find a place of their own.
// stopped: the drawing failed, so the same may be asked for again.
export function arrange(undo: boolean, { stopped = false, ids }: { stopped?: boolean; ids?: string[] } = {}, enough = room): string | null {
  const s = read(), now = loadPositions()
  if (s.drawing === (undo ? 'before' : 'tower') && stopped) { enough(); return null }
  if (undo) {
    if (s.drawing === 'before') return 'The earlier map is being drawn already.'
    if (!s.before || !known(s.before, ids)) return 'There is no earlier arrangement to go back to.'
    if (!s.drawing) enough() // else the earlier map is still the published one
    write({ before: s.before, drawing: 'before', around: now })
    savePositions(s.before)
    return null
  }
  if (arranged(now)) return 'The map is already arranged around the watchtower.'
  const off = s.drawing === 'before' && s.around
  if (!off) enough()
  write({ before: now, drawing: 'tower' }) // first: a crash between the two loses nothing
  savePositions(off || { [TOWER]: { x: 0, y: 0, centre: true } }) // the estates find theirs when it is drawn
  return null
}
