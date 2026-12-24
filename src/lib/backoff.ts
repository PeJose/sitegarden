// Runs `run` again after a wait that doubles each time, up to `max`. At most one run is waiting; `reset` drops it and starts from the first wait again.
export function backoff(run: () => void, first = 1000, max = 15_000) {
  let timer: ReturnType<typeof setTimeout> | undefined, wait = first
  return {
    later() {
      if (timer) return
      timer = setTimeout(() => { timer = undefined; run() }, wait)
      wait = Math.min(wait * 2, max)
    },
    reset() { clearTimeout(timer); timer = undefined; wait = first },
  }
}
