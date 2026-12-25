// Nobody waits long for a service outside of this server: true when `p` ended within `ms`, else it goes on without them.
export async function soon(p: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout>
  try { return await Promise.race([p.then(() => true), new Promise<boolean>((r) => { timer = setTimeout(() => r(false), ms) })]) } finally { clearTimeout(timer!) }
}
