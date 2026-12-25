import { memo, useEffect, useRef } from 'react'
import type { WorldData } from '../world'
import { countRender } from './renders'
import { createStage, type Stage } from './stage'

// An empty box over the map in which stage.ts puts what moves. It renders for a new map and never for an animation. Everything it shows is said in words elsewhere.
export const Flows = memo(function Flows({ world }: { world: WorldData }) {
  countRender()
  const host = useRef<HTMLDivElement>(null), stage = useRef<Stage>()
  useEffect(() => { const s = (stage.current = createStage(host.current!)); return () => { s.destroy(); stage.current = undefined } }, [])
  useEffect(() => stage.current!.place(world), [world])
  return <div className="stage" ref={host} aria-hidden="true" />
})
