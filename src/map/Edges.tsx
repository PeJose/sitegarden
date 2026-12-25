import { memo } from 'react'
import type { Box, Pt } from '../gen/types'
import { useEngine } from '../live/store'
import type { WorldData } from '../world'
import { boxOf } from './path'
import { countRender } from './renders'

// Paths whose last deploy failed: red dashes over the painted path, which stays as it is, so no tile is drawn again. Whoever fails something else along a path only has to put it into `failed`.
export const Edges = memo(function Edges({ world }: { world: WorldData }) {
  countRender()
  const failed = useEngine((s) => s.failed)
  return <>{world.estates.flatMap((e) => e.roads).filter((r) => failed[r.id]).map((r) => <Broken key={r.id} id={r.id} d={r.d} pts={r.pts} />)}</>
})

// `free`: a box it stays out of, where the name of the path is.
export function Broken({ id, d, pts, free }: { id: string; d: string; pts: Pt[]; free?: Box }) {
  const [x, y, x1, y1] = boxOf(pts, 20), w = x1 - x, h = y1 - y
  const clipPath = free && `path(evenodd, "M0 0H${w}V${h}H0ZM${free[0] - x} ${free[1] - y}H${free[2] - x}V${free[3] - y}H${free[0] - x}Z")`
  return (
    <div className="fx broken" data-edge={id} style={{ left: x, top: y }}>
      <svg width={w} height={h} viewBox={`${x} ${y} ${w} ${h}`} style={{ clipPath }} aria-hidden="true"><path className="under" d={d} /><path className="dash" d={d} /></svg>
    </div>
  )
}
