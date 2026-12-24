// The node of a notification that was tapped while the app was open. It waits here when the map is not on the screen yet.
let waiting: string | null = null, take: ((id: string) => void) | undefined
export const askFor = (id: string) => { if (take) take(id); else waiting = id }
export function onAsk(f: (id: string) => void) {
  take = f
  if (waiting) f(waiting)
  waiting = null
  return () => { take = undefined }
}
