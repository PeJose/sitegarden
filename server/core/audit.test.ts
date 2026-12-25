import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createAudit, LIMITS } from './audit'
import { openDb } from './db'

const make = () => { const c = { t: 1000 }, db = openDb(':memory:', () => c.t); return { c, db, audit: createAudit({ db, now: () => c.t, redact: (s) => s.replaceAll('hunter22', '[secret:PW]') }) } }

test('an entry is there before its result; text is one line, cut, and without secrets', () => {
  const { audit } = make(), id = audit.begin('wren\n\u202eevil', 'deploy', 'x'.repeat(500))
  assert.deepEqual([audit.list()[0].result, audit.list()[0].who, audit.list()[0].target.length], ['asked', 'wren evil', 200])
  audit.end(id, 'done', 'acme/fernhill', 'token hunter22')
  assert.deepEqual([audit.list()[0].result, audit.list()[0].target, audit.list()[0].detail], ['done', 'acme/fernhill', 'token [secret:PW]'])
})

test('the same refusal within an hour counts up; another one, a later one and what was done stand alone', () => {
  const { c, audit } = make(), add = (who: string, r: 'refused' | 'done') => { c.t += 1000; audit.end(audit.begin(who, 'deploy'), r, 'n', 'no') }
  add('bot', 'refused'); add('bot', 'refused'); add('wren', 'refused'); add('bot', 'refused'); add('wren', 'done'); add('wren', 'done')
  assert.deepEqual(audit.list().map((r) => [r.who, r.result, r.times]), [['wren', 'done', 1], ['wren', 'done', 1], ['bot', 'refused', 3], ['wren', 'refused', 1]])
  c.t += 2 * 3_600_000
  add('bot', 'refused')
  assert.deepEqual(audit.list(1).map((r) => [r.who, r.times]), [['bot', 1]])
})

test('it stays bounded, and refusals cannot push out what was done', () => {
  const { c, db, audit } = make()
  audit.end(audit.begin('wren', 'deploy', 'first'), 'done')
  for (let i = 0; i < LIMITS.refused + 50; i++) { c.t++; audit.end(audit.begin(`bot ${i}`, 'deploy'), 'refused') }
  assert.equal(db.audit(9999).length, LIMITS.refused + 1)
  assert.equal(db.audit(9999).at(-1)?.target, 'first')
  for (let i = 0; i < LIMITS.rest + 5; i++) { c.t++; audit.end(audit.begin('wren', 'deploy'), 'done') }
  assert.equal(db.audit(9999).length, LIMITS.refused + LIMITS.rest)
})
