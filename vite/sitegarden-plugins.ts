import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import YAML from 'yaml'
import type { Plugin } from 'vite'

const ID = 'virtual:sitegarden-web-plugins'

// The module text: one import per listed plugin whose manifest has a `web` entry. An unreadable manifest fails the build instead of dropping the plugin.
// Plugins in `bundled` (the app's own plugins/) are always in: a published image must be able to turn them on. The app registers only what the server has loaded.
// shortcut: a missing config file means no web plugins (not an error), when a build without a config should fail instead.
export function webPluginsModule(configFile: string, watch: (f: string) => void = () => {}, bundled?: string): string {
  watch(configFile)
  const dir = path.dirname(configFile), list = fs.existsSync(configFile) ? (YAML.parse(fs.readFileSync(configFile, 'utf8')) as { plugins?: unknown } | null)?.plugins : []
  const own = bundled ? fs.readdirSync(bundled).map((d) => path.join(bundled, d)).filter((d) => fs.existsSync(path.join(d, 'package.json'))) : []
  const imports: string[] = []
  for (const e of [...Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [], ...own]) {
    try {
      const pkgFile = /^[./]/.test(e) ? path.resolve(dir, e, 'package.json') : createRequire(configFile).resolve(`${e}/package.json`)
      watch(pkgFile)
      const web = (JSON.parse(fs.readFileSync(pkgFile, 'utf8')) as { sitegarden?: { web?: string } }).sitegarden?.web
      const entry = web && JSON.stringify(path.resolve(path.dirname(pkgFile), web))
      if (entry && !imports.includes(entry)) imports.push(entry)
    } catch (err) { throw new Error(`web plugin "${e}": cannot read its manifest (${(err as Error).message})`) }
  }
  return `${imports.map((p, i) => `import p${i} from ${p}`).join('\n')}\nexport default [${imports.map((_, i) => `p${i}`).join(', ')}]`
}

export function sitegardenPlugins(): Plugin {
  let root = ''
  return {
    name: 'sitegarden-web-plugins',
    configResolved: (c) => { root = c.root },
    resolveId: (id) => (id === ID ? '\0' + ID : undefined),
    load(id) {
      if (id === '\0' + ID) return webPluginsModule(path.resolve(root, process.env.SITEGARDEN_CONFIG ?? 'sitegarden.yaml'), (f) => this.addWatchFile(f), path.resolve(root, 'plugins'))
    },
  }
}
