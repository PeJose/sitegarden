import fs from 'node:fs'
import path from 'node:path'
import type { Positions } from '../src/gen/types'
import { TOWER } from '../src/gen/tower'
import { loadPositions, savePositions } from './config'
import { currentRelease, DATA, writeAtomic } from './store'

// "Arrange the map around the watchtower": a map from before 1.12 keeps its places until somebody asks for this. It only changes the stored positions; the next
// apply draws what they mean. Until that is complete the map of before stays published, also over a restart, which goes on where it stopped.
const FILE = path.join(DATA, 'arrange.json')
interface State { before: Positions | null; drawing: boolean }
const read = (): State => { try { return { before: null, drawing: false, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) } } catch { return { before: null, drawing: false } } }
const write = (s: State) => writeAtomic(FILE, JSON.stringify(s))

export const arranged = (p = loadPositions()) => !!p[TOWER]?.centre
export const holding = () => read().drawing && !!currentRelease()
export const drawn = () => { const s = read(); if (s.drawing) write({ ...s, drawing: false }) }
export const arrangement = () => { const s = read(); return { around: arranged(), undo: !!s.before, drawing: s.drawing } }
// null: done, else why not. The positions of before are kept, and undoing gives them back; groups added since then find a place of their own.
export function arrange(undo: boolean): string | null {
  const s = read(), now = loadPositions()
  if (undo) {
    if (!s.before) return 'There is no earlier arrangement to go back to.'
    write({ before: null, drawing: true })
    savePositions(s.before)
    return null
  }
  if (arranged(now)) return 'The map is already arranged around the watchtower.'
  write({ before: now, drawing: true }) // first: a crash between the two loses nothing
  savePositions({ [TOWER]: { x: 0, y: 0, centre: true } }) // the estates find theirs when it is drawn
  return null
}
