import assert from 'node:assert/strict'
import { test } from 'node:test'
import { advancedLine, generalLine, integrationsLine, needsOwner, notificationsLine, placeOf, securityLine, type InfoLike, type PushLike, type UpdateLike } from './summary'

const got = <T,>(data: T) => ({ data, problem: null }), none = (problem: 'failed' | 'denied' | null = null) => ({ data: null, problem })
const update = (x: Partial<UpdateLike> = {}) => got<UpdateLike>({ enabled: true, current: '1.11.0', latest: '1.11.0', failed: false, available: false, last: null, ...x })
const info = (x: Partial<InfoLike> = {}) => got<InfoLike>({ plugins: [{ id: 'essentials', status: 'loaded' }], offers: [{ id: 'github', on: true, secrets: [] }], deploys: [], config: { rev: 12 }, ...x })

test('General: the version, what waits, and an update that failed only while it still waits', () => {
  const wait = { latest: '1.12.0', available: true }, last = { state: 'rolledback', version: '1.12.0' }
  assert.deepEqual(generalLine(update(), '1.11.0'), { text: '1.11.0, newest' })
  assert.deepEqual(generalLine(update(wait), undefined), { text: '1.12.0 is available', mark: 'new' })
  assert.deepEqual(generalLine(update({ ...wait, last }), undefined), { text: 'The update to 1.12.0 failed', mark: 'bad' })
  assert.deepEqual(generalLine(update({ latest: '1.13.0', available: true, last }), undefined), { text: '1.13.0 is available', mark: 'new' })
  assert.deepEqual(generalLine(update({ ...wait, last: { state: 'updating', version: '1.12.0' } }), undefined), { text: 'Updating to 1.12.0' })
  for (const x of [{ failed: true }, { latest: null }, { enabled: false }]) assert.deepEqual(generalLine(update(x), undefined), { text: 'Version 1.11.0' })
  assert.deepEqual([generalLine(none('failed'), '1.11.0').text, generalLine(none('failed'), undefined).text, generalLine(none(), undefined).text], ['Version 1.11.0', 'Could not be loaded', 'Loading…'])
})

test('Notifications: this device first, then the others', () => {
  const p = (x: Partial<PushLike> = {}): PushLike => ({ blocked: null, keys: true, on: false, unsure: false, busy: false, others: 0, ...x }), line = (x: Partial<PushLike>) => notificationsLine(got({}), p(x), 'phone', []).text
  assert.deepEqual([line({ on: true }), line({ on: true, others: 1 }), line({}), line({ others: 2 }), line({ blocked: 'other' }), line({ blocked: 'blocked' }), line({ busy: true }), line({ on: true, busy: true }), line({ keys: false })],
    ['On for this phone', 'On for this phone and 1 other', 'Off for this phone', 'Off for this phone, on for 2 other devices', 'Not possible on this phone', 'Blocked on this phone', 'Loading…', 'On for this phone', 'Off: the keys on the server do not work'])
  assert.equal(notificationsLine(got({}), p({ unsure: true }), 'phone', []).mark, 'bad')
  assert.equal(notificationsLine(none('denied'), p(), 'phone', []).text, 'Sign in to see this')
})

test('Integrations, Security, Advanced', () => {
  assert.deepEqual(integrationsLine(info({ deploys: [1, 2] }), []), { text: 'GitHub is on, 2 repos deploy' })
  const broken = { plugins: [{ id: 'x', status: 'failed' }] }, told = [{ id: 'plugin:x', text: 'The plugin x did not load. The server log says why.' }]
  assert.deepEqual(integrationsLine(info(broken), told), { text: 'The plugin x did not load', mark: 'bad' })
  assert.deepEqual(integrationsLine(info(broken), [...told, { id: 'source:GitHub', text: 'GitHub: the token was refused' }]), { text: '2 things need a look', mark: 'bad' })
  assert.deepEqual(integrationsLine(info(), [{ id: 'source:GitHub', text: 'GitHub: the token was refused' }]), { text: 'GitHub needs a look', mark: 'bad' })
  assert.deepEqual(integrationsLine(info({ offers: [{ id: 'github', on: true, secrets: [{ name: 'GITHUB_READ', state: 'unreadable' }] }] }), []), { text: 'GITHUB_READ cannot be read', mark: 'bad' })
  assert.equal(securityLine(got([1, 2]), info().data).text, '2 tokens')
  assert.equal(securityLine(got([1]), { ...info().data, readOnly: true, signIn: { mode: 'off' } }).text, 'Read-only, sign-in is off, 1 token')
  assert.equal(securityLine(got([]), null).text, 'No tokens')
  assert.equal(advancedLine(info(), [], true).text, 'All well, config revision 12')
  assert.equal(advancedLine(info(), [], false).text, 'Config revision 12')
  assert.deepEqual(advancedLine(info(), [{ id: 'space', text: 'Little disk space is left: 512 MB free of 10.0 GB. An update may not have room.' }], true), { text: 'Little disk space is left', mark: 'bad' })
})

test('a problem belongs to one category, and only what does not pass by itself marks the gear', () => {
  assert.deepEqual(['plugin:x', 'source:GitHub', 'push', 'disk', 'late'].map(placeOf), ['integrations', 'integrations', 'notifications', 'advanced', 'advanced'])
  assert.deepEqual(['late', 'slow:GitHub', 'checks', 'disk', 'source:GitHub'].map((id) => needsOwner({ id, text: '' })), [false, false, true, true, true])
})
