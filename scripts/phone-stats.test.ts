import assert from 'node:assert/strict'
import { test } from 'node:test'
import { percentile, summarize } from './phone-stats'

const smooth = Array<number>(100).fill(8.3)

test('percentile takes the nearest rank, and 0 for no values', () => {
  assert.equal(percentile([5, 1, 4, 2, 3], 50), 3)
  assert.equal(percentile([5, 1, 4, 2, 3], 95), 5)
  assert.equal(percentile([], 95), 0)
})

test('a smooth gesture passes, a few dropped frames stay within p95', () => {
  const r = summarize('pan', { gaps: [...smooth, 50, 50], draws: 90, blank: 0, renders: 2 })
  assert.deepEqual([r.ok, r.p95, r.max, r.slow], [true, 8.3, 50, 2])
})

test('a stuttering gesture, a blank tile, no frames or no draws all fail', () => {
  assert.equal(summarize('pinch-in', { gaps: [...smooth, ...Array<number>(10).fill(40)], draws: 90, blank: 0, renders: 0 }).ok, false)
  assert.equal(summarize('pan', { gaps: smooth, draws: 90, blank: 1, renders: 0 }).ok, false)
  assert.equal(summarize('pan', { gaps: [], draws: 90, blank: 0, renders: 0 }).ok, false)
  assert.equal(summarize('pan', { gaps: smooth, draws: 0, blank: 0, renders: 0 }).ok, false)
})
