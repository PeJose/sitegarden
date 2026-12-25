import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import YAML from 'yaml'
import { generateWorld } from '../gen/world'
import type { Pt } from '../gen/types'
import { closest, next, type Dir } from './walk'

const DIRS: Dir[] = ['left', 'right', 'up', 'down']
const reach = (pins: [string, Pt][], from: string) => {
  const seen = new Set([from]), todo = [from]
  for (let id = todo.pop(); id; id = todo.pop()) for (const d of DIRS) { const n = next(id, d, pins); if (n && !seen.has(n)) { seen.add(n); todo.push(n) } }
  return seen.size
}

test('the nearest one that way; one within 45 degrees before a nearer one at the side; nothing past the edge', () => {
  const pins: [string, Pt][] = [['a', [0, 0]], ['b', [100, 0]], ['c', [60, 65]], ['d', [-80, 70]], ['e', [0, 200]]]
  assert.deepEqual(DIRS.map((d) => next('a', d, pins)), ['d', 'b', null, 'c'])
  assert.equal(next('b', 'right', pins), null)
  assert.equal(next('x', 'right', pins), null)
  assert.equal(next('d', 'up', pins), 'a') // nothing straight ahead: whatever lies that way at all
  assert.deepEqual([closest([90, 10], pins), closest([0, 0], [])], ['b', null])
})

test('every node of a map can be reached from every other with the arrow keys', () => {
  const y = YAML.parse(readFileSync('sitegarden.yaml', 'utf8'))
  const w = generateWorld({ accountSeed: y.world.seed, estates: y.groups.map((g: { id: string; label: string }) => ({ ...g, nodes: y.nodes.filter((n: { group: string }) => n.group === g.id), edges: y.edges.filter((e: { from: string }) => y.nodes.find((n: { id: string }) => n.id === e.from).group === g.id) })) })
  const pins = w.estates.flatMap((e) => Object.entries(e.pins))
  assert.equal(pins.length, 23)
  for (const [id] of pins) assert.equal(reach(pins, id), pins.length, id)
  let s = 7
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647
  for (let k = 0; k < 20; k++) { const many = Array.from({ length: 100 }, (_, i): [string, Pt] => [`${i}`, [rnd() * 3000, rnd() * 2000]]); for (const [id] of many.slice(0, 5)) assert.equal(reach(many, id), 100) }
})
