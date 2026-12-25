# sitegarden — plugin system

Goal: a user can swap the theme, add their own buildings, node types, connections and integrations, and replace the main puzzles (map layers, lists, side-panel tabs) without touching the core. The core is small and untouchable.

Design copies, in order of influence: **Backstage's new frontend system** (extension tree, replace by ID, disable in config), **VS Code** (declarative `contributes`, lazy activation, API version range), **Grafana** (shared runtime for web plugins; we build them in instead), **tldraw** (custom shape = small class with schema and migrations), **Obsidian** (every registration returns a disposer).

## The core (untouchable)

The core knows about graphs, time and permissions. It does not know about GitHub, Sanity or gardens.

| Core part | Does |
|---|---|
| Graph model | Entities (nodes), relations (edges), groups (plots). IDs, the YAML envelope, validation |
| Plugin host | Load, version check, permissions, lifecycle, disposers, error isolation |
| Extension tree | Root slots, attach, replace by ID, disable from config, "who replaced what" log |
| Scheduler | Intervals, jitter, backoff, concurrency limits, manual refresh |
| Store | SQLite: cache with `fetched_at`, append-only events, status snapshots, per-plugin key-value namespace |
| Secrets broker | Resolves `${secret:NAME}`, injects auth into outbound requests, SSRF guard |
| Event bus | Typed events, pushed to the browser over SSE with `Last-Event-ID` catch-up |
| Status vocabulary | Fixed: `ok`, `degraded`, `down`, `working`, `paused`, `unknown`. Every plugin maps onto it |
| Auth and audit | Sessions, roles, audit log |
| Web shell | Routing, root slots, command palette, theme token pipeline |

Core services (scheduler, store, secrets, auth, status vocabulary) can never be replaced. Everything visual and every integration can.

## Two kinds of contribution

| Kind | What | Runs code? | Trust tier |
|---|---|---|---|
| **Declarative** | themes (tokens), building packs (SVG + `pack.json`), shorthands, link templates, view definitions | no | A |
| **Code** | sources, checks, actions, node renderers, layers, views, notifiers | yes | B (later C/D) |

Declarative contributions are listed in the manifest, so the gallery and permission prompt can show what a plugin does before any of its code runs.

## Manifest

`package.json` → `sitegarden` key, validated with Zod:

```ts
const Manifest = z.object({
  id: z.string(),                               // "netlify"
  apiVersion: z.string(),                       // semver range, e.g. "^1" (like engines.vscode)
  dependsOn: z.record(z.string()).optional(),   // other plugin ids + ranges
  server: z.string().optional(),                // ESM entry
  web: z.string().optional(),                   // ESM entry (Preact, through the React API)
  activation: z.array(z.string()).default(['startup']), // 'onNodeType:netlify', 'onView:deploys' …
  contributes: z.object({
    themes: z.array(z.string()).optional(),          // tokens.json paths
    buildingPacks: z.array(z.string()).optional(),   // pack.json paths
    shorthands: z.array(ShorthandDecl).optional(),
    nodeTypes: z.array(z.object({ id: z.string(), extends: z.string().optional() })).optional(),
    edgeTypes: z.array(z.string()).optional(),
    views: z.array(z.object({ id: z.string(), title: z.string() })).optional(),
    configSchema: z.string().optional(),             // module exporting Zod fragments
  }),
  permissions: z.object({
    network: z.array(z.string()).default([]),       // hosts
    secrets: z.array(z.string()).default([]),       // secret names
    actions: z.array(z.string()).default([]),
  }),
  tier: z.enum(['trusted', 'worker']).default('trusted'),
})
```

## Extension tree (web side)

Every visual contribution is an extension with an ID `kind:plugin:name` that attaches to an input of a parent.

Root slots defined by the core:

| Slot | Input | Filled by |
|---|---|---|
| `map` | `layers` | `layer:*` extensions, ordered by `order` |
| `sidepanel` | `tabs` | `tab:*` |
| `node` | `details` | `details:*`, sections in the details of a node |
| `nav` | `views` | `view:*` |
| `palette` | `commands` | `command:*` |

Default map layers (from `@sitegarden/theme-garden`):

`paper (0)` → `terrain (10)` → `plots (20)` → `edges (30)` → `nodes (50)` → `flows (60)` → `status (70)` → `labels (80)`

Built so far: `layer:garden:tiles (10)`, `layer:garden:live (20)`, since 1.9.0 `layer:garden:edges (25)` (paths whose last deploy failed), `layer:garden:labels (30)` and, since 1.8.0, `layer:garden:flows (40)`, which holds everything that travels; `extensions: { layer:garden:flows: { disabled: true } }` turns it off.

```ts
export default defineWebPlugin({
  id: 'garden',
  extensions: [
    LayerExtension({ name: 'terrain', order: 10, render: TerrainLayer }),
    LayerExtension({ name: 'nodes', order: 50, render: BuildingsLayer }),
    BuildingRenderer({ nodeType: 'site', pack: 'cottage' }),
  ],
})
```

### Replace, wrap, disable

- **Replace:** register the same ID. Load order comes from the `plugins:` list in YAML; the last one wins. Every override is logged and shown on the extension inspector page.
- **Wrap:** `ext.override({ render: (orig) => (props) => <Frame>{orig(props)}</Frame> })`.
- **Disable or configure** from YAML:

```yaml
extensions:
  layer:garden:terrain: { disabled: true }
  view:essentials:health: { config: { columns: [name, status, uptime_7d] } }
```

- **Plugin-to-plugin:** a plugin can define its own inputs. Example: the Netlify plugin adds `netlify:deploy-targets`, and a separate "deploy-flow" plugin consumes it.

### Custom buildings (the tldraw lesson)

A building renderer is a small object:

```ts
BuildingRenderer({
  nodeType: 'site',
  propsSchema: z.object({ floors: z.number().default(1) }),
  geometry: (props) => ({ footprint, anchor, hitbox }),  // where paths attach, what is clickable
  render: (props, status) => <Cottage {...props} lit={status === 'ok'} />,
  migrations: [],                                        // when propsSchema changes
})
```

A **building pack** is the declarative version: SVG variants per node type plus `pack.json` with anchor points and footprint. Pack SVGs are sanitised on load (no `<script>`, `foreignObject`, event handlers or external hrefs) and rendered via `<img>` or `<use>`, never `dangerouslySetInnerHTML`.

## Server side

Typed registries: `sg.nodeTypes`, `sg.shorthands`, `sg.sources`, `sg.checks`, `sg.actions`, `sg.flows`, `sg.notifiers`, `sg.importers`. Each `add` returns a disposer, and `ctx.register*` collects them so unloading and hot reload never leak.

```ts
export default definePlugin({
  id: 'netlify',
  dependsOn: { essentials: '^1' },
  register(ctx) {
    ctx.registerNodeTypeExtension('site', { shorthand: 'netlify', schema: NetlifySiteSchema })
    ctx.registerSource({ id: 'netlify-deploys', every: '5m', fetch: (c) => c.http('netlify').get('/sites/...') })
    ctx.registerAction({ id: 'deploy', label: 'Deploy', run: (c, node) => { /* ... */ } })
    return { api: { listSites } }   // exposed to other plugins
  },
})
```

- **Hooks** (via `unjs/hookable`) only for cross-cutting pipelines: `status.changed`, `action.before`, `action.after`, `config.resolved`. Each with `order: 'pre' | 'normal' | 'post'` (the Vite pattern). Registries, not hooks, are the main mechanism.
- **Dependency injection:** `ctx.use('github')` returns that plugin's exported API, typed by module augmentation:
  `declare module '@sitegarden/sdk' { interface Services { github: GithubApi } }`

## Loading web plugins

- **Build-time plugins, one runtime.** A web plugin is compiled into the web build with the host, so it shares the host's Preact and there is no import map, no Module Federation and no runtime loading. Adding or removing a web plugin means rebuilding the web app. The earlier plan (an import map per request, Grafana style) is dropped: the web app now ships one UI runtime of about 40 KB gzip and nothing else to share.
- **Supported API: React 18 through `preact/compat` 10.** Plugins import `react` and `react-dom` as usual; the host's build aliases them to `preact/compat` (and `react/jsx-runtime` to `preact/jsx-runtime`). Hooks, `memo`, `Fragment`, `createPortal`, `useSyncExternalStore`, `useId`, `Suspense`/`lazy`, class error boundaries and `dangerouslySetInnerHTML` work. Not supported: `use()`, `useActionState`, `useOptimistic`, `ref` as a plain prop (use `forwardRef`), `<title>` hoisting; `startTransition` runs immediately. Events are native DOM events (no synthetic layer), `onChange` on inputs fires on `input`. No StrictMode double render in dev.
- A plugin must not bundle its own copy of `preact` or `react`: two runtimes break hooks. The conformance kit fails a plugin that does.
- Dev mode: the host's Vite dev server hot-reloads a plugin (`@preact/preset-vite`, prefresh).
- `vite/sitegarden-plugins.ts` reads the config's `plugins:` (`SITEGARDEN_CONFIG`, default `sitegarden.yaml`) at build time and imports each manifest's `web` entry as `virtual:sitegarden-web-plugins`; an unreadable manifest fails the build. At runtime a bundled plugin registers only when `/api/config` lists it in `plugins` (loaded on the server), so removing it from the config hides its web part without a rebuild. The web parts of the app's own `plugins/` are always in the build, so those can be turned on in a published image; adding a plugin of your own needs a rebuild. A plugin whose `register` throws is logged and leaves nothing behind.
- A web plugin imports only `@sitegarden/web-sdk` (`src/ext/sdk.ts`), never other `src/` files. `ctx.add` accepts only ids of the plugin's own id (`kind:<plugin>:name`).

## Plugin API v1 (frozen)

Stable until v2: additive changes bump the minor (`SDK_VERSION`, `WEB_SDK_VERSION`); removals or changed meaning need v2. Everything not listed is internal.

- **Server** (`server/core/sdk.ts`, `SDK_VERSION`): `definePlugin`, every member of `PluginContext`, `CheckResult` (`status`, `detail?`, `ms?`, `same?`), `CheckDef`, `Status`. Since 1.4 a check can have `when(node)` (which nodes it watches), `serial: true` (one node at a time, for a check that waits for one slow service: it then never takes more than one of the scheduler's four places), `words` (its own words for a status, in place of "Slow"; such a check adds no response times) and `details(node)` (JSON for the node details, served at `/api/details/<check>?node=<id>` with secrets redacted; since 1.5 it also gets `{ token }`, true when a generated API token asks); `run(node, { asked })` learns whether somebody pressed "Check now" and may return nothing (it was not time to look) or `same: true` (nothing new: only the time of the last result moves, no history row and no stored event; open pages are told). `ctx.secret(name)` says `set`, `missing` or `unreadable`, never the value.
- **Since 1.5**, in the same file:
  - `registerAction({ id, person?, check?, looks?, run(node, { run?, choice?, expect? }, by) })`: something a person may start on a node, served at `POST /api/actions/<id>`. The id must be in the manifest's `permissions.actions`. The host decides who may (`person: true` keeps the server's API token out as well; generated tokens never get in), refuses everything in read-only and demo mode, writes the audit log and runs the check named in `check` right after. `run`, `choice` and `expect` come from the browser: trust none. `expect` holds what the person was shown: compare it with the config and answer `why: 'changed'` when it differs, never use it to choose. `looks: true` is for an action that changes nothing: it is not in the audit log. The answer has one plain sentence (`say`); `set` stores fields on the node as a new config revision; `lost: true` means the request was sent and its answer never came, so do not send it again.
  - `ctx.flows.start({ id, kind, node, check, t0 })` and `ctx.flows.finish(id, node, result)`, `ctx.flows.open(node)`: something under way at a node. The host sends `flow.started` and `flow.finished` with the edge it travels, shows it on both ends while they are healthy, and holds back "down" for the far end until it is over (at most 15 minutes from the start of the outage). The host keeps them over a restart and ends them when the check leaves the config; `open` gives the ids still on their way, so that a check can finish those that are no longer its own. Starting twice does nothing.
  - `CheckResult.soon`: run again in so many milliseconds, when that is earlier than `every`.
  - `CheckDef.serial`: besides `true` also the name of a line that several checks share. A line never takes more than one of the scheduler's four places, so a slow service cannot hold up the outage checks.
  - `redirect: 'manual'` in the options of `ctx.http`, for requests that must not be sent anywhere else.
- **Since 1.6**: `ctx.flows.pulse({ kind: 'webhook', node, to? })`: something that is over at once. The host sends `flow.pulse` to the pages that are open, one for each edge of that type that leaves the node (or only the one to `to`), at most one a second for each edge, and the map shows a short flash along it. Nothing is stored. A plugin that calls it needs `apiVersion: "^1.6"`.
- **Since 1.7**: `ctx.flows.last({ kind: 'deploy', node, check, ok, at })`: how the last thing of that kind at the node ended, also when this server never saw it run: `true`, `false`, or `null` when nobody can say any more, which takes back a failure just as `true` does. After a cancelled one do not call it: then what is known stands. The host keeps the failed ones over a restart, lists them as `failed` in `/api/status`, sends `flow.health` when one changes, and the map dashes the path until something gets through. `flows.finish` with `ok` or `failed` does the same by itself. A plugin that calls it needs `apiVersion: "^1.7"`.
- **Since 1.8**: `CheckDef.deploys(node, { token })`: the deploys this check knows of at a node, as `DeployRow`s, for the Deploys list. It is asked when somebody opens the list, so answer from what is stored and ask no service. Leave out who started one when `token` is true. An `id` has to stay the same; a row that had to be shown before the service gave it an id names the earlier one in `was`, and keeps its place. `ctx.registerSource({ name, problem() })`: a service the plugin depends on. `problem()` is asked once a minute and says in one plain sentence what is wrong, or `null`; it must cost nothing. The watchtower shows it after ten minutes, as long as one of the plugin's checks is in use. A plugin that calls them needs `apiVersion: "^1.8"`.
- **Manifest**: `offer: "<what it does>"` gives a plugin in the app's own `plugins/` a switch in Settings, Integrations.
- **Web** (`src/ext/sdk.ts`, `WEB_SDK_VERSION` 1.4.0): `defineWebPlugin({ id, register(ctx) })`, `WebPluginContext` (`id`, `add`, `override`), `useNodes()`, `useStatuses()` (with `CheckState`), `useDetails(check, nodeId)` (since 1.1: `{ data, failed, now }`, read again when the check has news and once a minute; since 1.2 also `reload()`), since 1.2 `useEdges()`, `useMode()` (`{ demo, readOnly }`) and `act(action, { node, run?, choice? })` (starts an action once, never again by itself; `{ ok, lost, say, data? }`), `Extension` (`id`, `slot`, `input`, `order?`, `title?`, `render`, since 1.3 `takes?`), `Render`, `Status`. Since 1.3 a section of the node details can offer its question in the command bar: `takes: { deploy: '<check id>' }` lists "Deploy…" for each node with that check, and `useWish(nodeId, 'deploy', f)` calls `f` once when it was chosen. `f` opens the question and must start nothing by itself. Since 1.4 `ListSheet` (`title`, `label?`, `sorts?`, `onClose`), the sheet of the host's lists with its text filter: `children` is a function that gets `{ sort, fits }`, and `fits(...texts)` says whether a row stays.
- **Slots**: `map/layers` (`layer:*`) and `sidepanel/tabs` (`tab:*`; `title` labels the hero menu button, `render` gets `{ onClose, onPick(nodeId) }`), and since 1.1 `node/details` (`details:*`; `render` gets `{ nodeId }`, the host's CSS has `feed` classes for lists).

## Config schema merging

- Each plugin exports Zod fragments keyed by where they attach (`nodeTypes.site.fields`, `checks.http`, plugin `config`).
- The core builds one root schema: node types become `z.discriminatedUnion('type', …)`; shorthand fields are optional keys on the owning type.
- `z.toJSONSchema(root, { target: 'draft-2020-12', io: 'input', unrepresentable: 'any' })`. Avoid `transform`, `date` and `custom` in config schemas (they throw by default). Use `.meta({ description })` for editor hover docs.
- Served at `/schema.json` and written to disk by the CLI. `sitegarden.yaml` starts with `# yaml-language-server: $schema=./schema.json` so editors autocomplete every plugin's fields.
- The same schema auto-generates the plugin settings forms in the UI.

## Theming

- A theme is a tokens file in **W3C DTCG format** (`$value`, `$type`, `{alias}`), using the stable subset (color, dimension, duration, fontFamily) plus `$extensions.sitegarden` for custom data. The DTCG spec is still a draft, so keep to that subset.
- The core compiles tokens to CSS custom properties on `:root[data-theme=…]`. Light, dark and night are separate token sets.
- A theme that needs a different look, not just colours, replaces layer extensions by ID.
- Layer and pin extensions are resolved when the plugin set changes, never per render.

## Isolation tiers

| Tier | What | Isolation | When |
|---|---|---|---|
| **A** | Declarative: themes, packs, shorthands, link templates | No code; SVG sanitised | Default for anyone's pack. MVP |
| **B** | Trusted code in-process: first-party and local folders | Host HTTP client enforces the network allowlist and injects only granted secrets; lockfile pins version + hash | MVP. "Code you chose to install", stated plainly |
| **C** | `worker_threads` with only a message API (`ctx.http`, `ctx.store`, `ctx.emit`) | Crash and timeout isolation, capability discipline. **Not** a security boundary | Later, opt-in (`tier: worker`); user scripts |
| **D** | WebAssembly via Extism; host functions are the only capability (Helm 4 does this) | Real sandbox | Only if a real untrusted-plugin ecosystem appears |

Untrusted UI in the browser: a sandboxed iframe without `allow-same-origin`, talking only through `postMessage`, as Figma's plugin UI does.

Not used as a boundary:

- Node's permission model: its docs call it a seat belt, not a sandbox.
- `isolated-vm`: in maintenance mode, and it needs `--no-node-snapshot` on Node 20+.

## Versioning and quality

- `apiVersion` is a semver range checked against the SDK major version. An incompatible plugin is refused with a clear message.
- Keep the SDK surface narrow; mark new APIs `@experimental`; rename hooks via `deprecateHook` with warnings.
- `@sitegarden/plugin-test` conformance kit: manifest, schema merge, no bundled copy of Preact or React, permissions declared, disposers called.
- The build-time web plugin path is proven by `plugins/essentials/web.tsx` (its Checks tab): shared Preact, hot reload in dev.

## Pitfalls

1. Two copies of the UI runtime (Preact or React). Externalise, and fail loudly in the conformance kit.
2. Treating Node `--permission` or `vm` as a sandbox.
3. A wide SDK. Every export is a promise.
4. Silent overrides. Always log them and show "who replaced what".
5. Dependency conflicts between plugins (the Home Assistant / HACS failure). Plugins bundle their own deps; only the SDK set is shared.
6. SVG packs as an XSS vector.
7. A core that grows a PR queue for widgets (Homepage's situation). Writing a plugin must be easier than a core PR.
8. Registrations without disposers. Hot reload leaks.
9. Building marketplace security before there are third parties. Tiers A and B plus an honest README are enough for a long time.

## Sources

- [VS Code activation events](https://code.visualstudio.com/api/references/activation-events)
- Grafana: [plugin types](https://grafana.com/developers/plugin-tools/key-concepts/plugin-types-usage), [npm dependencies / externals](https://grafana.com/developers/plugin-tools/key-concepts/npm-dependencies), [plugin.json](https://grafana.com/developers/plugin-tools/reference/plugin-json), [Module Federation discussion](https://www.github.com/grafana/plugin-tools/discussions/202)
- Backstage: [frontend extensions](https://backstage.io/docs/frontend-system/architecture/extensions), [extension overrides](https://backstage.io/docs/frontend-system/architecture/extension-overrides), [backend extension points](https://backstage.io/docs/backend-system/architecture/extension-points)
- [tldraw shapes](https://tldraw.dev/docs/shapes), [Obsidian plugin guidelines](https://docs.obsidian.md/Plugins/Releasing/Plugin+guidelines), [Node-RED packaging](https://nodered.org/docs/creating-nodes/packaging), [Homepage discussions](https://github.com/gethomepage/homepage/discussions)
- [unjs/hookable](https://github.com/unjs/hookable), [Vite plugin API](https://vite.dev/guide/api-plugin), [es-module-shims](https://github.com/guybedford/es-module-shims), [Vite federation article](https://dev.to/unadlib/vite-plugin-federation-10-bringing-module-federation-into-the-production-era-for-vite-2bff)
- [Zod JSON Schema](https://zod.dev/json-schema), [DTCG format draft](https://www.designtokens.org/tr/drafts/format/), [React Flow custom nodes](https://reactflow.dev/learn/customization/custom-nodes)
- [Node permissions](https://nodejs.org/api/permissions.html), [isolated-vm](https://github.com/laverdet/isolated-vm), [Extism JS SDK](https://github.com/extism/js-sdk), [How Figma built its plugin system](https://www.figma.com/blog/how-we-built-the-figma-plugin-system/)
