import webPlugins from 'virtual:sitegarden-web-plugins'
import { createRegistry, type ExtensionConfig } from './tree'
import { registerWebPlugins } from './web'

export const registry = createRegistry()

// The `extensions:` block of sitegarden.yaml. Fetched once at start, and again with the next map when that failed; the map waits for it so a disabled layer never flashes.
export const extConfig: { extensions: Record<string, ExtensionConfig> } = { extensions: {} }
let config: Promise<void> | undefined
export const configReady = () => (config ??= (async () => {
  const r = await fetch('/api/config', { signal: AbortSignal.timeout(30_000) })
  if (!r.ok) throw new Error(String(r.status))
  const c: { extensions?: Record<string, ExtensionConfig>; plugins?: string[] } = await r.json()
  extConfig.extensions = c.extensions ?? {}
  registerWebPlugins(registry, webPlugins, c.plugins ?? [])
})().catch(() => { config = undefined }))
void configReady()
