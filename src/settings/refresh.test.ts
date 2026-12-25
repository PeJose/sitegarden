import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Pull } from './pull'
import { oldest, outcome } from './refresh'

test('one part that failed is told, with the age of the oldest; a run another one took over from says nothing', () => {
  assert.deepEqual(outcome(['answered', 'failed', 'passed'], 5, true), { is: 'failed', from: 5 })
  assert.deepEqual([outcome(['answered'], 5, true), outcome(['answered'], 5, false), outcome(['answered', 'passed'], 5, true)], [{ is: 'done' }, null, undefined])
  assert.deepEqual([oldest([9, 0, 4]), oldest([0]), oldest([])], [4, 0, 0])
})

const at = (...ps: [number, number][]) => ps.map(([clientX, clientY]) => ({ clientX, clientY }))
test('a pull: one finger, from the top, downwards', () => {
  const p = new Pull(), run = (top: boolean, ...moves: ReturnType<typeof at>[]) => { p.start(at([100, 100]), top); const mine = moves.map((m) => p.move(m)); return [mine.at(-1), p.end()] }
  assert.deepEqual(run(true, at([100, 104]), at([102, 180]), at([104, 240])), [true, true])
  assert.deepEqual(run(true, at([100, 104]), at([100, 150])), [true, false]) // too short
  assert.deepEqual(run(true, at([100, 240]), at([100, 110])), [true, false]) // taken back
  assert.deepEqual(run(false, at([100, 300])), [false, false]) // a scroll that began lower
  assert.deepEqual(run(true, at([140, 110]), at([140, 300])), [false, false]) // sideways first
  assert.deepEqual(run(true, at([100, 80]), at([100, 300])), [false, false]) // upwards first
  assert.deepEqual(run(true, at([100, 200]), at([100, 300], [200, 300]), at([100, 300])), [false, false]) // a second finger
  assert.equal(p.by, 0)
})
