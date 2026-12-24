import assert from 'node:assert/strict'
import { test } from 'node:test'
import { run } from './fake'
import { failing, isRepo, line, readCommits, readInactive, readPulls, readRuns, repoOf } from './read'

const list = (runs: any[], total = runs.length) => readRuns({ total_count: total, workflow_runs: runs })
const bad = (runs: any[], before: Parameters<typeof failing>[2] = [], total?: number) => { const r = list(runs, total); return failing(r.runs, r.oldest, before).map((f) => `${f.name}@${f.run}`) }
const FAIL = { conclusion: 'failure' }, LIVE = { status: 'in_progress', conclusion: null }
const old = { workflow: 1, name: 'Tests', run: 5, at: 0 }

test('the rule: per workflow, the newest run with a verdict', () => {
  const rows: [string, any[], string[]][] = [
    ['passed', [run(2), run(1, FAIL)], []],
    ['failed', [run(2, FAIL), run(1)], ['Tests@2']],
    ['timed out', [run(2, { conclusion: 'timed_out' })], ['Tests@2']],
    ['broken workflow file', [run(2, { conclusion: 'startup_failure' })], ['Tests@2']],
    ['neutral is a pass', [run(2, { conclusion: 'neutral' }), run(1, FAIL)], []],
    ['cancelled after a pass', [run(2, { conclusion: 'cancelled' }), run(1)], []],
    ['cancelled after a failure', [run(2, { conclusion: 'cancelled' }), run(1, FAIL)], ['Tests@1']],
    ['skipped, stale and waiting say nothing', [run(4, { conclusion: 'skipped' }), run(3, { conclusion: 'stale' }), run(2, { conclusion: 'action_required' }), run(1)], []],
    ['only cancelled', [run(1, { conclusion: 'cancelled' })], []],
    ['running after a failure', [run(2, LIVE), run(1, FAIL)], ['Tests@1']],
    ['running after a pass', [run(2, LIVE), run(1)], []],
    ['queued', [run(2, { status: 'queued', conclusion: null }), run(1, FAIL)], ['Tests@1']],
    ['two workflows', [run(3), run(2, { ...FAIL, workflow_id: 2, name: 'Deploy' }), run(1, FAIL)], ['Deploy@2']],
    ['the order of the answer does not matter', [run(1, FAIL), run(2)], []],
    ['a fork whose branch is called main', [run(2, { ...FAIL, head_repository: { id: 9 } }), run(1)], []],
    ['a pull request from main', [run(2, { ...FAIL, event: 'pull_request' }), run(1)], []],
    ['a comment bot', [run(2, { ...FAIL, event: 'issue_comment' }), run(1)], []],
    ['Dependabot', [run(2, { ...FAIL, event: 'dynamic', path: 'dynamic/dependabot/dependabot-updates' }), run(1)], []],
    ['Pages', [run(2, { ...FAIL, event: 'dynamic', path: 'dynamic/pages/pages-build-deployment' })], ['Tests@2']],
    ['nothing', [], []],
  ]
  for (const [what, runs, want] of rows) assert.deepEqual(bad(runs), want, what)
})

test('a known failure stands while it is run again or has left the list, and goes with a newer verdict or its run', () => {
  assert.deepEqual(bad([run(5, LIVE), run(4)], [old]), ['Tests@5'], 're-run in progress, an older run passed')
  assert.deepEqual(bad([run(5), run(4)], [old]), [], 're-run passed')
  assert.deepEqual(bad([run(9, { workflow_id: 2 })], [old], 50), ['Tests@5'], 'pushed off the list')
  assert.deepEqual(bad([run(9), run(8, { workflow_id: 2 })], [old], 50), [], 'a newer run passed')
  assert.deepEqual(bad([run(9, LIVE)], [old], 50), ['Tests@5'], 'a newer run in progress')
  assert.deepEqual(bad([run(9, { workflow_id: 2 }), run(4)], [old], 50), [], 'its run was deleted')
  assert.deepEqual(bad([], [old]), [], 'all runs were deleted')
})

test('disabled and deleted workflows', () => {
  const j = { total_count: 2, workflows: [{ id: 1, state: 'active' }, { id: 2, state: 'disabled_inactivity' }] }
  assert.deepEqual(readInactive(j, [1, 2, 3]), [2, 3])
  assert.deepEqual(readInactive({ ...j, total_count: 200 }, [1, 2, 3]), [2], 'not in a list that goes on: unknown')
})

test('text: one line, no control or reordering characters, cut by characters', () => {
  assert.equal(line('Fix it\n\nlong story', 50), 'Fix it')
  assert.equal(line('a\u202Eb\u0000c\u200Bd\x1b[31m', 50), 'a b c d [31m')
  assert.equal(line('<img src=x onerror=alert(1)>', 50), '<img src=x onerror=alert(1)>')
  assert.equal(line('🌱'.repeat(20), 10), '🌱'.repeat(9) + '…')
  assert.equal(line('x'.repeat(100_000), 120).length, 120)
  for (const v of [null, undefined, 5, {}, []]) assert.equal(line(v, 10), '')
})

test('rows that are not what they should be are left out, a wrong shape throws', () => {
  assert.deepEqual(list([run(1), { id: 'x' }, null, 5, run(-1), run(3, { workflow_id: '1' })]).runs.map((r) => r.id), [1])
  assert.equal(list([run(1, { head_sha: 'javascript:alert(1)' })]).runs[0].sha, '')
  assert.deepEqual([list([run(1)]).runs[0].ms, list([run(1, { updated_at: 'soon' })]).runs[0].ms, list([run(1, LIVE)]).runs[0].ms], [200_000, null, null])
  assert.equal(readCommits([{ sha: '../../x', commit: {} }, { sha: 'a'.repeat(40) }]).length, 1)
  assert.deepEqual(readPulls([{ number: '7' }, { number: 7 }]).map((p) => [p.number, p.title, p.who]), [[7, '', '']])
  for (const f of [readRuns, readCommits, readPulls, (j: any) => readInactive(j, [1])]) for (const j of [null, 5, {}, { workflow_runs: 5 }]) assert.throws(() => f(j as never))
})

test('the repo of a node: `repo:`, else the one all GitHub links lead to', () => {
  const links = (...urls: string[]) => repoOf({ id: 'n', type: 'repo', links: urls.map((url) => ({ label: 'x', url })) })
  assert.equal(repoOf({ id: 'n', type: 'repo', repo: 'acme/fernhill' }), 'acme/fernhill')
  assert.equal(repoOf({ id: 'n', type: 'repo', repo: '../..', links: [{ label: 'x', url: 'https://github.com/acme/notes' }] }), null)
  assert.equal(links('https://github.com/acme/notes/actions', 'https://github.com/Acme/notes/pulls', 'https://example.com/a/b'), 'Acme/notes')
  assert.equal(links('https://github.com/acme/notes/actions', 'https://github.com/acme/fernhill'), null)
  assert.equal(links('https://github.com/acme', 'https://github.com.evil.example/a/b', 'https://gitlab.com/a/b'), null)
  for (const u of ['orgs/acme/projects/1', 'settings/tokens', 'sponsors/acme', 'marketplace/actions', 'apps/dependabot', 'features/actions', 'topics/garden', 'Users/acme']) {
    assert.equal(links(`https://github.com/${u}`), null, u)
    assert.equal(links(`https://github.com/${u}`, 'https://github.com/acme/notes'), 'acme/notes', u)
  }
  assert.equal(repoOf({ id: 'n', type: 'repo' }), null)
  for (const r of ['a/..', './b', 'a/b/c', 'a', 'a b/c', 'a/b?x', '']) assert.equal(isRepo(r), false, r)
})
