import type { Details, Run } from './types'

// Made-up data for nodes with a `mock:` block: the sample map shows the panel, and GitHub is asked nothing about repos that do not exist.
const MIN = 60_000, HOUR = 60 * MIN
const WHO = ['wren', 'mossy', 'linden']
const DID = ['Fix the spacing of the opening hours', 'Add photos of the new greenhouse', 'Update dependencies', 'Load the map only when it is opened', 'Correct a typo on the contact page']
const PLANS = ['Show prices with tax', 'Dark theme for the gallery']
const hex = (seed: number) => Array.from({ length: 5 }, (_, i) => ((seed * 2654435761 + i * 40503) >>> 0).toString(16).padStart(8, '0')).join('')

export function demo(repo: string, now: number): Details {
  const seed = [...repo].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7), start = now - (now % HOUR) - (seed % 50) * MIN // moves once an hour
  const commits = DID.map((title, i) => ({ sha: hex(seed + i), title, who: WHO[(seed + i) % 3], at: start - i * 7 * HOUR }))
  const runs = commits.flatMap((c, i): Run[] => ['Tests', 'Deploy'].map((name, w) => ({ id: 1000 + (9 - i) * 2 - w, workflow: w + 1, name, title: c.title, sha: c.sha.slice(0, 7), who: c.who, state: 'passed', at: c.at + (w ? 3 * MIN : 0), ms: (90 + ((seed >> i) % 90)) * 1000 })))
  return { repo, renamed: false, branch: 'main', at: now, problem: null, retryAt: null, failing: [], runs, partial: false, commits, pulls: PLANS.slice(seed % 3 === 0 ? 1 : 0).map((title, i) => ({ number: 40 + i, title, who: WHO[(seed + i + 1) % 3], draft: i === 1, at: start - (i + 1) * 20 * HOUR })), morePulls: false, demo: true }
}
