import assert from 'node:assert/strict'
import { test } from 'node:test'
import { byItself, during, holding, pageSays, waits, type Moment } from './version'

test('the page loads itself again only when nobody looks, or before somebody who came back does anything, or after an update that was followed; never twice for a version, never over what would be lost', () => {
  const m = (x: Partial<Moment>) => byItself({ hidden: false, back: false, touched: false, followed: false, held: false, tried: false, ...x })
  assert.deepEqual([m({}), m({ hidden: true }), m({ back: true }), m({ back: true, touched: true }), m({ followed: true, touched: true }), m({ hidden: true, touched: true })], [false, true, true, false, true, true])
  for (const no of [{ held: true }, { tried: true }]) for (const yes of [{ hidden: true }, { back: true }, { followed: true }]) assert.equal(m({ ...yes, ...no }), false)
})

test('what the server gives as the page: other files, the ones that run already, or not the app', () => {
  const page = (v: string) => `<script src="/assets/index-${v}.js"></script><link href="/assets/index-${v}.css">`
  assert.deepEqual(pageSays(page('b'), '/assets/index-a.js'), ['/assets/index-b.js', '/assets/index-b.css'])
  assert.equal(pageSays(page('a'), '/assets/index-a.js'), 'same')
  assert.equal(pageSays('<form action=/login>', '/assets/index-a.js'), null)
})

test('a request whose answer matters holds the page until it has ended, also badly', async () => {
  let end!: () => void, fail!: (e: Error) => void
  const a = during(new Promise<void>((r) => { end = r })), b = during(new Promise<void>((_, r) => { fail = r }))
  assert.equal(holding(), true)
  end(); await a
  assert.equal(holding(), true)
  fail(new Error('lost')); await assert.rejects(b)
  await new Promise((r) => setTimeout(r, 600)) // what it said has to show first
  assert.equal(holding(), false)
})

test('an update under way is waited for, but not for ever', () => {
  assert.deepEqual([waits('requested', 0), waits('updating', 200_000), waits('requested', 301_000), waits('done', 0), waits(undefined, 0)], [true, true, false, false, false])
})
