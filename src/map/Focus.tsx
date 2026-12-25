import { useEffect, useRef } from 'react'
import type { Box } from '../gen/types'
import { still, useEngine } from '../live/store'
import { Broken } from './Edges'
import { roadNames, useSettledZoom } from './viewport'
import { calm } from '../motion'
import { isBad } from '../summary'
import type { WorldData } from '../world'

const REACH = 1400 // past the world's edge, further than the map can be moved
const STEPS = [0, 26, 52, 78] // a veil in four sheets, each with a larger hole, so its edge is soft without a blur
const hole = ([x0, y0, x1, y1]: Box, by: number) => {
  const x = x0 + 30 - by, y = y0 + 30 - by, w = x1 - x0 - 60 + 2 * by, h = y1 - y0 - 60 + 2 * by, r = Math.min(150 + by, w / 2, h / 2)
  return `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${2 * r - w}a${r} ${r} 0 0 1 ${-r} ${-r}v${2 * r - h}a${r} ${r} 0 0 1 ${r} ${-r}z`
}

// Focus mode: one sheet of paper over everything but the estate of the chosen node. Paths never leave an estate, so its paths and what they lead to are in it.
// It lies in the layer of the pins and is painted once: a pan or a pinch moves it with them. Pins that belong, and problems wherever they are, lie above it (`lit`).
// A failed path elsewhere is a problem too: its dashes are drawn once more above the veil, but not over its name, and the pins at its ends are lit because they lie on it.
export function Focus({ world, node }: { world: WorldData; node: string | null }) {
  const host = useRef<HTMLDivElement>(null)
  const estate = node ? world.estates.find((e) => e.pins[node]) : undefined
  const bad = useEngine((s) => (estate ? Object.keys(s.nodes).filter((id) => isBad(s.nodes[id].status)).join('\n') : ''))
  const failed = useEngine((s) => s.failed), named = roadNames(useSettledZoom()) > 0, last = useRef(estate)
  if (estate) last.current = estate // while the veil fades they stay
  const red = last.current ? world.estates.filter((e) => e.id !== last.current!.id).flatMap((e) => e.roads).filter((r) => failed[r.id]) : [], ends = red.flatMap((r) => [r.from, r.to]).join('\n')
  useEffect(() => {
    if (!estate) return // what was above the veil stays there while it fades
    const above = new Set([...Object.keys(estate.pins), ...bad.split('\n'), ...ends.split('\n')])
    host.current!.parentElement!.querySelectorAll<HTMLElement>('.pinbox').forEach((p) => p.classList.toggle('lit', above.has(p.dataset.pin!)))
  }, [estate, bad, ends])
  useEffect(() => {
    if (!estate) return
    const { x, y, w, h } = world.bounds, el = document.createElement('div'), sheet = `M${x - REACH} ${y - REACH}h${w + 2 * REACH}v${h + 2 * REACH}h${-w - 2 * REACH}z`
    el.className = 'veil'
    el.innerHTML = `<svg width="1" height="1" overflow="visible" aria-hidden="true">${STEPS.map((by) => `<path fill-rule="evenodd" d="${sheet}${hole(estate.bb, by)}"/>`).join('')}</svg>`
    host.current!.append(el)
    const fade = !calm() && !still
    if (fade) el.animate([{ opacity: 0 }, { opacity: 1 }], 260)
    return () => {
      if (!fade || calm()) return el.remove()
      el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, fill: 'forwards' }).onfinish = () => el.remove()
    }
  }, [estate, world.bounds])
  return (
    <>
      <div className="veils" ref={host} aria-hidden="true" />
      {red.map((r) => <Broken key={r.id} id={r.id} d={r.d} pts={r.pts} free={named ? r.labelBox : undefined} />)}
    </>
  )
}
