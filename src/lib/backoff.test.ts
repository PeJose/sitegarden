import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { backoff } from './backoff'

test('one run at a time, waits of 1, 2, 4, 8, 15, 15 s, and from the start after a reset', () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  let runs = 0
  const b = backoff(() => { runs++ })
  for (const s of [1, 2, 4, 8, 15, 15]) {
    const before = runs
    b.later(); b.later() // the second changes nothing
    mock.timers.tick(s * 1000 - 1)
    assert.equal(runs, before)
    mock.timers.tick(1)
    assert.equal(runs, before + 1)
  }
  b.later()
  b.reset()
  mock.timers.tick(60_000)
  assert.equal(runs, 6)
  b.later()
  mock.timers.tick(1000)
  assert.equal(runs, 7)
  mock.timers.reset()
})
