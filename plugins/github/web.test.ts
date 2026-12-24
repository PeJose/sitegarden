import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { render } from 'preact-render-to-string'
import { commit, pull, run } from './fake'
import { readCommits, readPulls, readRuns } from './read'
import type { Details } from './types'

const { Panel, ago, link } = await import('./web')
const NOW = Date.parse('2027-01-10T12:00:00Z')
const base: Details = { repo: 'acme/fernhill', renamed: false, branch: 'main', at: NOW - 5 * 60_000, problem: null, retryAt: null, failing: [], runs: [], partial: false, commits: [], pulls: [], morePulls: false }
const html = (d: Partial<Details>, failed = false) => render(createElement(Panel, { d: { ...base, ...d }, now: NOW, failed }))
const hrefs = (s: string) => [...s.matchAll(/href="([^"]*)"/g)].map((m) => m[1])

test('text from GitHub stays text, and every address leads to github.com', () => {
  const evil = '<img src=x onerror=alert(1)><script>alert(2)</script>" onclick="x', { runs } = readRuns({ total_count: 1, workflow_runs: [run(10, { name: evil, display_title: evil, actor: { login: evil }, html_url: 'javascript:alert(3)' })] })
  const s = html({
    branch: evil, problem: evil, runs, commits: readCommits([{ ...commit(3, evil), html_url: 'https://evil.example' }]), pulls: readPulls([{ ...pull(7, evil), html_url: 'https://evil.example' }]),
    failing: [{ workflow: 1, name: evil, run: 10, at: NOW }],
  })
  assert.ok(!/<(img|script)/.test(s)); assert.ok(!/ onclick="/.test(s)); assert.ok(!/evil\.example|javascript:/.test(s))
  assert.deepEqual(new Set(hrefs(s).map((h) => new URL(h).origin)), new Set(['https://github.com']))
  assert.equal(hrefs(s).length, 4)
  assert.equal((s.match(/rel="noreferrer"/g) ?? []).length, 4)
})

test('a link is built only from parts that are what they should be', () => {
  assert.equal(link('acme/fernhill', 'pull', 7), 'https://github.com/acme/fernhill/pull/7')
  for (const r of ['acme', '../x', 'a/..', 'a/b/c', 'a/b?x', 'a/b#', '//evil.example', 'a@evil.example/x']) assert.equal(link(r, 'pull', 7), undefined, r)
  for (const id of ['x', '-1', '1/../..', '', 0]) assert.equal(link('a/b', 'pull', id), undefined, String(id))
  assert.equal(link('a/b', 'commit', 'zz'), undefined)
  assert.deepEqual(hrefs(html({ repo: '//evil.example', runs: readRuns({ total_count: 1, workflow_runs: [run(1)] }).runs })), [])
})

test('says what is known, how old it is, and what is wrong', () => {
  assert.match(html({}), /No CI runs on main · asked 5 min ago/)
  assert.match(html({}), /No open pull requests/)
  const passed = html({ partial: true, runs: readRuns({ total_count: 1, workflow_runs: [run(1)] }).runs })
  assert.match(passed, /No failed run among the latest on main/); assert.ok(!passed.includes('CI passed'))
  assert.match(html({ pulls: null, commits: null, runs: null, at: null }), /not asked yet/)
  assert.ok(!html({ pulls: null }).includes('WAITING TO SHIP'))
  assert.match(html({ problem: 'GitHub does not answer.', retryAt: NOW + 90_000 }), /does not answer\. Next try in 2 min\. What you see is from 5 min ago\./)
  assert.match(html({ failing: [{ workflow: 1, name: 'Tests', run: 10, at: NOW - 60_000 }] }), /Tests.*failed.*on main · 1 min ago/)
  assert.match(html({}, true), /could not be read again/)
  assert.match(html({ demo: true }), /made-up data/)
  assert.match(html({ repo: 'acme/fern-hill', renamed: true }), /now called acme\/fern-hill/)
  const pulls = Array.from({ length: 10 }, (_, i) => ({ number: i + 1, title: 't', who: 'wren', draft: false, at: NOW }))
  assert.match(html({ pulls, morePulls: true }), /WAITING TO SHIP · 10\+/)
  assert.equal(hrefs(html({ pulls })).length, 3) // the rest behind "Show all"
  assert.deepEqual([ago(NOW, NOW), ago(NOW - 3 * 3_600_000, NOW), ago(NOW - 72 * 3_600_000, NOW)], ['just now', '3 h ago', '3 days ago'])
})
