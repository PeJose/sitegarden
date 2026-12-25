import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fold, score, search, SHOWN, type Item } from './palette'

const item = (id: string, kind: Item['kind'], title: string, sub = '', words = ''): Item => ({ id, kind, title, sub, words, run() {} })
const ITEMS = [
  item('n1', 'node', 'acme/fernhill', 'fernhill · healthy', 'fernhill-repo repo'), item('n2', 'node', 'fernhill.example', 'fernhill · down', 'fernhill-site site'), item('n3', 'node', 'Żółw café', 'notes', 'site'),
  item('e1', 'estate', 'fernhill', 'Estate'), item('d1', 'do', 'Check everything', '', 'refresh all'), item('d2', 'do', 'Check fernhill.example', 'fernhill', 'refresh now'), item('d3', 'do', 'Redeploy fernhill', '', 'deploy'),
  item('l1', 'link', 'Secrets', 'acme/fernhill', 'open link github'), item('l2', 'link', 'Secrets', 'acme/notes', 'open link github'),
]
const ids = (q: string, recent: string[] = [], first: string[] = []) => search(q, ITEMS, recent, first).map((i) => i.id)

test('accents, case and letters that have none on the keyboard', () => {
  assert.equal(fold('ŻÓŁW Straße Ærø'), 'zolw strasse aero')
  assert.deepEqual([ids('zolw'), ids('CAFE'), ids('żółw café')], [['n3'], ['n3'], ['n3']])
})

test('several words in any order, all of them needed; the examples in the bar find what they say', () => {
  assert.deepEqual(ids('secrets notes'), ['l2'])
  assert.deepEqual(ids('open fernhill secrets'), ['l1'])
  assert.equal(ids('redeploy fernhill')[0], 'd3')
  assert.equal(ids('check everything')[0], 'd1')
  assert.equal(ids('refresh all')[0], 'd1')
  assert.deepEqual(ids('fernhill nonsense'), [])
})

test('a whole title before its beginning, a beginning before a middle; one letter only finds beginnings', () => {
  assert.equal(ids('fernhill')[0], 'e1')
  assert.ok(score('fern', ITEMS[1]) > score('ernh', ITEMS[1]))
  assert.ok(score('ernh', ITEMS[1]) > 0)
  assert.equal(score('r', item('x', 'node', 'fern')), 0)
  assert.equal(score('  ', ITEMS[0]), 0)
})

test('between equals what was used last comes first; with nothing typed the recent ones and then what is offered, each once', () => {
  assert.deepEqual([ids('secrets')[0], ids('secrets', ['l2'])[0]], ['l1', 'l2'])
  assert.deepEqual(ids('', ['l2', 'gone', 'n1'], ['d1', 'n1']), ['l2', 'n1', 'd1'])
  assert.equal(search('a', Array.from({ length: 50 }, (_, i) => item(`x${i}`, 'node', `a${i}`)), []).length, SHOWN)
})
