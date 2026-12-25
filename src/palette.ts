export interface Item {
  id: string
  kind: 'node' | 'estate' | 'do' | 'link'
  title: string
  sub: string
  words: string // what else it is found by
  off?: string // why it cannot be chosen now
  run: () => void
}

const LETTERS: Record<string, string> = { ł: 'l', ø: 'o', đ: 'd', ı: 'i', ß: 'ss', æ: 'ae', œ: 'oe', þ: 'th', ð: 'd' }
// Without accents and case: "Żółw" is found by "zolw".
export const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[łøđıßæœþð]/g, (c) => LETTERS[c])
const split = (s: string) => fold(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean)
const fit = (token: string, words: string[]) => Math.max(0, ...words.map((w) => (w === token ? 4 : w.startsWith(token) ? 3 : token.length > 1 && w.includes(token) ? 1 : 0)))

// Every word of the query has to be somewhere in the item, in any order; the title counts most, whole words more than their beginnings, and those more than their middles. 0: not found.
export function score(query: string, item: Pick<Item, 'title' | 'sub' | 'words'>): number {
  const title = split(item.title), rest = split(`${item.sub} ${item.words}`)
  let sum = 0
  for (const t of split(query)) {
    const best = Math.max(3 * fit(t, title), fit(t, rest))
    if (!best) return 0
    sum += best
  }
  const q = split(query).join(' '), whole = title.join(' ')
  return q ? sum + (whole === q ? 8 : whole.startsWith(q) ? 3 : 0) : 0
}

// For the text filter of a list: every word that is typed is somewhere in the texts.
export const fits = (query: string, ...texts: (string | null | undefined)[]) => { const all = fold(texts.join(' ')); return fold(query).split(/\s+/).every((w) => all.includes(w)) }

const KIND = ['node', 'estate', 'do', 'link']
export const SHOWN = 12
// Best first; between equals what was used last, then places before actions before links, then the order they came in. With nothing typed: what was used last, then `first`.
export function search(query: string, items: Item[], recent: string[], first: string[] = []): Item[] {
  const by = new Map(items.map((i) => [i.id, i]))
  if (!split(query).length) return [...new Set([...recent, ...first])].flatMap((id) => by.get(id) ?? []).slice(0, SHOWN)
  const age = (i: Item) => { const at = recent.indexOf(i.id); return at < 0 ? Infinity : at }
  return items.map((i) => ({ i, s: score(query, i) })).filter((x) => x.s)
    .sort((a, b) => b.s - a.s || (age(a.i) === age(b.i) ? 0 : age(a.i) - age(b.i)) || KIND.indexOf(a.i.kind) - KIND.indexOf(b.i.kind)).slice(0, SHOWN).map((x) => x.i)
}

const KEY = 'sitegarden-recent', KEPT = 6
export function readRecent(): string[] {
  try { const l: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(l) ? l.filter((x) => typeof x === 'string').slice(0, KEPT) : [] } catch { return [] }
}
export function remember(id: string) {
  try { localStorage.setItem(KEY, JSON.stringify([id, ...readRecent().filter((x) => x !== id)].slice(0, KEPT))) } catch { /* private mode */ }
}
