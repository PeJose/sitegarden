import { edges, groups, nodeById, nodes } from '../mock/data'
import { live } from '../live/store'
import { deploy } from '../live/demo'
import { extConfig, registry } from '../ext/registry'
import type { Item } from '../palette'
import { isBad, wordOf } from '../summary'
import { openList } from '../lists'
import { wish } from '../select'
import type { Category } from '../settings/route'

// What the command bar can do besides checking: each view says how.
export interface Go { node: (id: string) => void; estate: (id: string) => void; settings: (to?: Category, spot?: string) => void; look: { to: string; run: () => void }; theme?: { to: string; run: () => void }; keys?: () => void }

const TYPE = { cms: 'studio', repo: 'repository repo', site: 'site', job: 'job', db: 'database db' } as const
const STATE = { ok: 'healthy', working: 'deploying', degraded: 'slow', down: 'down', paused: 'paused', unknown: 'not checked yet' } as const

const LIST: Record<string, string> = { 'tab:essentials:inventory': 'inventory nodes', 'tab:essentials:deploys': 'deployments runs releases', 'tab:essentials:activity': 'log history audit who did what happened events' }

// The categories of Settings, and what in them is worth a name of its own.
const SETTINGS: [title: string, sub: string, words: string, to: Category, spot?: string][] = [
  ['General settings', 'Look, theme, motion, updates', 'options preferences about version', 'general'],
  ['Reduce motion', 'Settings, General', 'animation animations calm still less moving', 'general', 'motion'],
  ['Updates', 'Settings, General', 'update upgrade new version automatic', 'general', 'updates'],
  ['Notifications', 'Settings', 'push alerts phone device test', 'notifications'],
  ['Integrations', 'Settings: plugins, GitHub, deploys', 'plugin plugins github secrets workflow', 'integrations'],
  ['Security', 'Settings: sign-in, tokens, who did what', 'login read-only audit', 'security'],
  ['API tokens', 'Settings, Security', 'token key ci sg generate revoke', 'security', 'tokens'],
  ['Arrange the map', 'Settings, Advanced', 'watchtower tower centre layout estates places around', 'advanced', 'map'],
  ['Advanced', 'Settings: versions, config, the server, the map', 'server health storage disk memory config revision demo dev tools', 'advanced'],
]

// Everything that can be typed for, as things are now. `first`: what is offered before anything is typed.
export function commands(go: Go, say: (m: string) => void): { items: Item[]; first: string[] } {
  const st = live.getState(), label = (id: string) => groups.find((g) => g.id === id)?.label ?? id
  const away = st.link === 'live' ? undefined : st.link === 'offline' ? 'Not possible while the server cannot be reached' : 'Sign in first'
  const items: Item[] = nodes.map((n) => {
    const s = st.nodes[n.id]
    return { id: `node:${n.id}`, kind: 'node', title: n.name, sub: `${label(n.group)} · ${(s && wordOf(st.words, s)) ?? STATE[s?.status ?? 'unknown']}`, words: `${n.id} ${n.group} ${TYPE[n.type]} ${n.host} go show details`, run: () => go.node(n.id) }
  })
  for (const g of groups) items.push({ id: `estate:${g.id}`, kind: 'estate', title: g.label, sub: `Estate · ${nodes.filter((n) => n.group === g.id).length} nodes`, words: `${g.id} project go show`, run: () => go.estate(g.id) })
  items.push({ id: 'do:check', kind: 'do', title: 'Check everything', sub: 'Runs all checks now', words: 'refresh all statuses reload', off: away, run: () => { void live.checkAll(); say('Checking everything…') } })
  for (const n of nodes) if (st.nodes[n.id]?.checks.length) items.push({ id: `check:${n.id}`, kind: 'do', title: `Check ${n.name}`, sub: `${label(n.group)} · runs its checks now`, words: `${n.id} ${n.group} ${TYPE[n.type]} refresh now`, off: away, run: () => { void live.check(n.id); say(`Checking ${n.name}…`) } })
  // Real deploys only open the question in the details; without a plugin that asks it there is nothing to choose. In demo mode they are made up.
  const by = registry.resolve('node', 'details', extConfig.extensions).flatMap((x) => x.takes?.deploy ?? [])
  for (const from of new Set(edges.filter((e) => e.type === 'deploy').map((e) => e.from))) {
    const n = nodeById(from), e = edges.find((x) => x.type === 'deploy' && x.from === from)!
    if (!n || !(st.demo || st.nodes[from]?.checks.some((c) => by.includes(c.id)))) continue
    const words = `redeploy ${n.id} ${n.group} ${nodeById(e.to)?.name ?? ''} ship publish`
    items.push(st.demo
      ? { id: `deploy:${from}`, kind: 'do', title: `Redeploy ${label(n.group)}`, sub: `${n.name} · made up, this is a demo`, words, run: () => {
          if (live.getState().deploys.some((d) => d.edgeId === e.id)) return say(`${label(n.group)} is already redeploying.`)
          deploy(e.id); say(`Redeploying ${label(n.group)}…`)
        } }
      : { id: `deploy:${from}`, kind: 'do', title: `Deploy ${n.name}…`, sub: `${label(n.group)} · asks before anything starts`, words, off: st.readOnly ? 'The server is in read-only mode' : away, run: () => { wish(from, 'deploy'); go.node(from) } })
  }
  for (const t of registry.resolve('sidepanel', 'tabs', extConfig.extensions)) items.push({ id: `list:${t.id}`, kind: 'do', title: t.title ?? t.id, sub: 'Opens the list', words: `list show all ${LIST[t.id] ?? ''}`, run: () => openList(t.id) })
  items.push({ id: 'do:settings', kind: 'do', title: 'Settings', sub: 'All categories', words: 'open options preferences', run: () => go.settings() })
  for (const [title, sub, words, to, spot] of SETTINGS) items.push({ id: `set:${spot ?? to}`, kind: 'do', title, sub, words: `${words} settings`, run: () => go.settings(to, spot) })
  if (go.theme) items.push({ id: 'do:theme', kind: 'do', title: `${go.theme.to} theme`, sub: 'Look of the map', words: 'dark light night day mode switch', run: go.theme.run })
  items.push({ id: 'do:look', kind: 'do', title: `${go.look.to} look`, sub: go.look.to === 'Fun' ? 'The garden' : 'The plain view', words: 'fun boring plain view garden map switch style', run: go.look.run })
  if (go.keys) items.push({ id: 'do:keys', kind: 'do', title: 'Keyboard shortcuts', sub: 'What the keys do', words: 'help keys', run: go.keys })
  for (const n of nodes) n.links.forEach((l) => items.push({ id: `link:${n.id}:${l.label}`, kind: 'link', title: l.label, sub: `${n.name} · opens in a new tab`, words: `${n.id} ${n.group} ${label(n.group)} ${n.type === 'repo' ? 'github' : TYPE[n.type]} ${l.url.replace(/^https?:\/\//, '')} open link`, run: () => { window.open(l.url, '_blank', 'noopener') } }))
  return { items, first: [...nodes.filter((n) => st.nodes[n.id] && isBad(st.nodes[n.id].status)).slice(0, 4).map((n) => `node:${n.id}`), 'do:check', ...groups.slice(0, 4).map((g) => `estate:${g.id}`), 'do:settings'] }
}
