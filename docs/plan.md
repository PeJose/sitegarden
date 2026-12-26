# sitegarden — plan

A self-hosted, open-source map of everything you run: repos, CMS studios, hosts and sites drawn as a cosy garden graph. You see what connects to what, whether it works (health checks), and what is moving right now (deploys and webhooks animated along the paths). From one place you can open any link, deploy, re-run, inspect and get alerted.

| Doc | What's in it |
|---|---|
| **plan.md** (this) | why, principles, architecture, config, roadmap, decisions |
| [features.md](features.md) | the full feature catalogue, grouped, with effort and milestone |
| [plugins.md](plugins.md) | core vs plugins, extension tree, loading, isolation tiers |
| [security-model.md](security-model.md) | VPN, auth, tokens, webhooks, SSRF guard, secrets |
| [visual.md](visual.md) | the garden look, procedural generation, rendering techniques |

## Why

There are 2 Sanity studios and 2 FTPS sites today, and more are coming. Existing tools don't fit:

- Homelab mappers (Homelable, Atlas) think in servers, racks and networks. Homelable is the closest in shape, but it has no animated flows and no deploy actions.
- Link dashboards (Homepage, Homarr, Glance) are tiles, not a graph.
- Uptime tools (Uptime Kuma, Gatus) are lists of checks with no picture of how things connect.
- Backstage is too heavy.

Nothing is built for "my websites + CMSes + repos as a graph with link lists, live status and actions." Animated traffic on paths exists only in big service-mesh tools (Kiali, Netflix Vizceral), not in anything personal.

## Principles

1. **Small core, everything else is a plugin.** Node types, integrations, checks, themes, buildings, map layers and list views are plugins. Built-in ones use the same API as third-party ones.
2. **Private by default.** The app lives behind a VPN. It holds tokens that can deploy your sites.
3. **Config in git.** `sitegarden.yaml` is the source of truth; the UI may write back to it.
4. **Instant and cached.** The UI renders cached data at once and says how old it is.
5. **Cosy but honest.** Ornaments never hide status. Every status has a colour, a shape and a label, and every map has a plain list next to it.

## Architecture

One `docker compose up`: the app, a Tailscale sidecar, and an optional screenshot worker.

| Piece | Choice |
|---|---|
| Server | Node + Hono: plugin host, scheduler, API, SSE, serves the web app |
| Storage | SQLite (WAL): cache, append-only events, status snapshots, audit log. Backup = `sqlite3 .backup` or Litestream |
| Web app | Preact 10 (through `preact/compat`, so the source still imports `react`), our own pan/zoom viewport, Vite |
| Live updates | Server-Sent Events, typed events, `Last-Event-ID` catch-up |
| Config | `sitegarden.yaml` in a private git repo + generated `schema.json` for editor autocompletion |
| Secrets | Env vars or `_FILE` secret files, referenced by name from YAML |
| Network | Tailscale sidecar; the app listens on localhost in the sidecar's network |
| Screenshots | Optional Playwright container, separate, no secrets |

There is no GitHub scheduled Action: the server does all scheduling.

### Map rendering: three layers

HTML handles what it is good at (pins, selection, keyboard); server-rendered tiles handle terrain; the browser's own animations handle motion. Pan and zoom are our own code (`src/map/viewport.ts`): one transform on a world layer, written imperatively, no library.

1. **World tiles (bottom):** paper, neighbourhood, plots and buildings, rendered **on the server** by the render pipeline below and served as immutable image tiles. The browser only draws images, never filters.
2. **Pins and labels (middle):** DOM pins in the viewport layer, labels in a world-sized SVG; transparent background.
3. **Flow layer (top):** lanterns, pulses and pings are a few small elements, moved along pre-sampled path points by the browser's own animations on its compositor. No loop of ours runs, and nothing is there when nothing moves.

Flow events are `flow.started {id, kind, edgeId, t0}` and `flow.finished {id, t1, result}`. The browser computes position from `now − t0`, so a replay (time scrubber) is the same code fed from stored events. Details in [visual.md](visual.md#rendering-techniques).

Alternatives considered: PixiJS (would mean rebuilding cards, keyboard access and hit-testing; keep as a later upgrade for full-screen shaders), Leaflet (stale, poor for rich nodes), Konva / deck.gl (no gain).

### Render pipeline: plan and apply (priority, decided 2026-11-20)

The map is infrastructure-as-code output, like Terraform: the config is the input, the server renders, the browser only downloads finished files.

1. **`plan`:** the CLI sends its local `sitegarden.yaml` to the server, which validates it with its own plugins, diffs it against the latest config revision (groups, nodes, edges, extensions) and hashes every layer of every tile against the current release. Output: "+ node x, 14 tiles to render (~8 s)". Nothing changes.
2. **`apply`:** the server stores the plan as the next config revision and renders only the missing hashes (or the CLI renders them locally with `--local-render` and uploads them), then write a new release manifest and swap it in atomically. The old release keeps being served until the new one is complete, so nobody sees half-drawn tiles.
3. **Triggers:** the CLI (`sg apply`) or a GUI edit; both go through the same validate-and-store path and make a revision (source `cli` or `gui`). The server's latest revision is the config state; the file on its disk is only imported once as rev 1. Plan and apply refuse when the CLI's base revision is behind the server's (`sg pull` brings GUI edits home). A private config repo does it with GitHub Actions over the tailnet (`deploy/config-repo`, since 1.13.0).

Storage, content-addressed:

- Every artifact's file name is the hash of its inputs: layer geometry for that tile + theme + zoom + renderer version. Same config means the same hashes, so a revisit or a restart renders nothing.
- Layers are stored separately and only changed ones are re-rendered: **texture** (paper grain, specks, fibres: position-independent, rendered once and repeated), **terrain** (neighbourhood + land, changes when estates move nearby), **estate** (one plot's land, buildings, paths; changes only when that estate changes), **night lights**.
- Per release, layers are flattened server-side into one image per tile, so the phone downloads one WebP/AVIF per visible tile, not a layer stack.
- Artifacts live in a data directory on the server (a Docker volume), not in git. They are reproducible from the config, and committing binaries would bloat the repo. The release manifest (hash list) can be kept for traceability.

Client (fast on a phone):

- Load order: tiny manifest → one small blurred preview image of the whole map (instant "loading" state) → visible tiles at the screen's density → neighbours.
- Tiles are immutable (`Cache-Control: immutable`, hash in the URL) and kept by a service worker, so a revisit shows the map with zero network.
- Only cheap live parts stay on the client: pins, chips and labels (HTML: crisp text, tap targets, accessibility), status washes, and the flow animation canvas, all driven by SSE. A status change never triggers a re-render.
- The only on-the-spot rendering ever needed is previews (theme editor, dragging a plot): show a flat placeholder shape until the server's apply finishes.

Speed work, measured first (profile which filter dominates):

1. Texture layer rendered once and composited instead of re-running noise filters per tile.
2. Terrain/estate layer split, so a change re-renders only its layer's tiles.
3. Use every CPU core (a worker pool), visible tiles first.
4. Watercolour filters rendered at reduced resolution and upscaled (soft by nature), and the first wave limited to the tiles on screen (done 2026-11-20: cold first view 2.6 s, full apply 67 s).
5. Later: draw the watercolour with a GPU shader, see milestone M9 below. That is the "faster language" step that matters; a Rust or Go rewrite of the same filters would not change much, and resvg (Rust) currently crashes on the design's `feDisplacementMap`.

### Plugins in one paragraph

The core holds the graph model, plugin host, extension tree, scheduler, store, secrets broker, event bus, status vocabulary, auth and the web shell. Everything else is an extension with an ID like `layer:garden:terrain`. A plugin replaces it by registering the same ID, and YAML can disable it. Web plugins are compiled into the web build and share the host's Preact. Themes and building packs are pure data. See [plugins.md](plugins.md).

### Security in one paragraph

Tailscale Serve exposes the app to your tailnet only; auth trusts the `Tailscale-User-Login` header and fails closed (password mode for tagged devices). Two fine-grained GitHub tokens: read, and deploy with only Actions: write. Deploys use `workflow_dispatch` with workflow and ref pinned server-side. Webhooks come in only through `/hooks/*`, HMAC-verified. Health checks go through a resolved-IP SSRF guard. See [security-model.md](security-model.md).

### Hosting

| Option | Cost | Notes |
|---|---|---|
| Oracle Cloud Always Free (A1) | free | 2 OCPU / 12 GB. **Reclaimed when idle**: over 7 days, p95 CPU < 20% and network < 20% and memory < 20%. Sitegarden fits all three. Upgrade to pay-as-you-go to avoid it |
| Small paid ARM VPS | a few €/month | No surprises. Check current price |
| Home box / Raspberry Pi | power only | Fine behind Tailscale. Checks come from your home IP |

## Config shape (draft)

```yaml
# yaml-language-server: $schema=./schema.json
plugins:
  - "@sitegarden/essentials"
  - "@sitegarden/theme-garden"
  - ./plugins/my-buildings            # local folder

secrets:                              # names only; values from env or *_FILE
  GITHUB_READ: { expires: 2027-11-01 }   # fallback if the API expiry header is absent
  GITHUB_DEPLOY: { expires: 2027-11-01 }
  SANITY_READ: {}

groups:
  - { id: fernhill, label: Fernhill }

nodes:
  - id: fernhill-repo
    group: fernhill
    type: repo
    repo: acme/fernhill              # adds Actions, Settings, Secrets, PRs, Issues links
    deploy:
      kind: workflow_dispatch         # needs only Actions: write
      workflow: deploy.yml            # pinned here, never sent by the browser
      ref: main

  - id: fernhill-cms
    group: fernhill
    type: cms
    sanity: <projectId>               # adds manage, API, webhooks links
    studio: fernhill                   # → https://fernhill.sanity.studio (not derivable from the id)

  - id: fernhill-site
    group: fernhill
    type: site
    url: https://fernhill.example
    host: host.example (FTPS)
    checks:
      - type: http
        every: 5m
        expect_status: 200
        expect_text: "Fernhill"       # catches "200 but broken"
        timeout: 10s
        alert_after: 2
      - { type: ssl, warn_days: 14 }
      - { type: domain, warn_days: 30 }   # RDAP; add `expires:` if the TLD has no RDAP expiry
    links:
      - { label: host.example panel, url: https://... }
    notes: ./notes/fernhill.md         # runbook shown in the side panel

  - id: fernhill-backup
    group: fernhill
    type: job
    checks:
      - { type: heartbeat, every: 1d, grace: 2h }   # the backup script pings /ping/<token>

edges:
  - { from: fernhill-cms, to: fernhill-repo, type: webhook }
  - { from: fernhill-repo, to: fernhill-site, type: deploy, label: FTPS }

extensions:                           # replace / disable any visual piece
  view:essentials:health: { config: { columns: [name, status, uptime_7d] } }
```

Short fields (`repo:`, `sanity:`) fill in the standard links automatically. That's the main selling point: one field instead of ten URLs.

## Roadmap

Budget: about **8–10 hobby days a month** (two evenings a week plus a weekend day). Each milestone ends with something you can see and use. Months are a guide, not deadlines; full feature list with estimates in [features.md](features.md).

| # | Name | Month | You get |
|---|---|---|---|
| M1 | Seed | Nov 2026 (1.0.0, done) | A working map of your 2 projects behind Tailscale, with links and HTTP checks |
| M2 | Pocket | Jan 2027 | The map on your phone: smooth zoom, phone layouts, installable PWA, push notifications |
| M3 | Roots and lanterns | Feb 2027 | GitHub status and deploy button; lanterns travel the paths |
| M3.5 | First real garden | Feb 2027 | Your real projects instead of the sample map, with the config in its own private repo |
| M4 | Watercolour | Mar 2027 | The garden look: paper, painted plots, buildings, night |
| M5 | Weather station | Apr 2027 | Expiries, heartbeats, richer checks, alerts on your phone |
| M6 | Visitors | May 2027 | Instant webhooks, Sanity webhook inspector, logs, Lighthouse |
| M7 | Toolshed | Jun 2027 | Plugin gallery, scaffolder, hot reload, CLI, MCP server |
| M8 | Seasons | Jul 2027 | Time scrubber, growing garden, seasons, postcards |
| M9 | Glasshouse | Aug 2027 | GPU-rendered watercolour (in the browser), instant re-renders, live seasons and weather |

### M1 — Seed (~14 days, done in 1.0.0 on 2026-11-29)

1. Core: graph model, YAML loader + schema merge, plugin host (tiers A/B), extension tree, store, scheduler, SSE (4 d)
2. Secrets broker with `_FILE`, SSRF guard (1 d)
3. `essentials`: node types, `repo:` / `sanity:` shorthands, HTTP + keyword checks (1.5 d)
4. Map v0 (plain theme), side panel, Inventory + Links lists, Refresh (2 d). Done in 0.8.0: `/api/status` + SSE drive the map, Refresh runs server checks, a server-side `mock` plugin replaces the client's fake engine (demo flows stay client-side until M3)
5. Dockerfile, compose with Tailscale sidecar, `tailscale` + `password` auth, README; first Playwright e2e suite that pins the stable flows (map loads, live statuses, refresh, login) and runs in PR CI (2.5 d) Done in 0.9.0: the server serves the built app, `tailscale` and `password` auth plus an API token for the CLI, Dockerfile and compose with the Tailscale sidecar, 5 Playwright e2e tests and a Docker build in PR CI
6. One web plugin end to end, built at build time against the host's Preact, to prove the SDK before it freezes (0.5 d) Done in 0.10.0: `essentials` ships a Checks tab as a web plugin (Vite plugin generates the imports from the config, `/api/config` gates them at runtime), web SDK 1.0.0 and plugin API v1 frozen in `docs/plugins.md`
7. Client performance pass, before more UI lands (1.5 d). Observed 2026-11-20: the browser's GPU process sits at ~300% while the POC map is open, even when idle and fully loaded, and pan/zoom animations feel slow. Profile first (Chrome Performance + Layers panels, dev vs production build), then fix what the data shows. Suspects (React Flow, since replaced by the own viewport and Preact, was the first): re-rendering every pin/chip/label per frame, `backdrop-filter` blur on panels over a moving map, many rough.js SVG pins, CSS opacity transitions, idle animations (deploy path, red wash) that never stop. Target: near-zero GPU when idle, 60 fps pan on a mid phone
8. pre4, smaller and faster client: our own viewport instead of React Flow (0.6.0) and Preact instead of React (0.7.0). Main chunk 181 KB to 40 KB gzip, pan and zoom unchanged (budgets in `perf/results.md`)
9. Settings page at `/settings`, after item 6 (1.5 d). Kept plain and simple: it exists to make the app debuggable and to give later work a home. **About:** app, plugin API and renderer versions, config revision with time and source, demo mode. **Plugins:** id, version, loaded or "failed to load" (the reason stays in the server log). **Dev tools:** the debug menu's buttons (deploy now, webhook now, plant / remove estate), which leave the map. **API tokens:** generate a named token (shown once, with a copy button), stored hashed in SQLite with created and last-used times, revoke in one click; the env `SITEGARDEN_API_TOKEN` stays as the bootstrap and recovery token. Opened from the hero menu (since 1.5.2 with the gear beside Refresh). Better design, display prefs, enable / disable and settings forms come in later milestones (M7). Done in 0.11.0: `/settings` with About, Plugins, API tokens (generated, hashed, revocable; the env token stays the bootstrap) and Dev tools; the `mock +` tab left the map

Done in 1.0.0 (2026-11-29), with the mobile tile fixes (0.11.1 to 0.11.3), `sg deploy` (0.12.0) and memory given back after a render (0.12.1). The remaining phone zoom stutter moves to M2.

### M2 — Pocket: mobile (~11.5 days, asked 2026-11-26)

Why: the first real-phone test (Android Chrome over Tailscale, 2026-11-25) showed the map flashing and lagging; the canvas engine (0.11.2) and WebGL with one frame owner (0.11.3) fixed it: on the phone on 2026-11-26 pan is smooth with no tile jumps, only zoom still stutters. The phone experience itself was never designed. Comes right after M1 because the phone is where the map gets opened most. Headless emulation never reproduced the phone bugs, so this milestone tests on a real device.

1. Phone designs in the design artifact: map, node details as a bottom sheet, lists, settings, status strip (2 d). Designed in the code instead, with screenshots at 320 to 844 px (1.1.0 and 1.5.0)
2. Mobile layout and touch pass: hero vs map stacking, bottom sheet, 44 px touch targets, double-tap and two-finger gestures, safe areas, landscape (2 d). Done in 1.1.0 (map first, menu sheet) and 1.5.0 (landscape, node details sheet, targets, gestures), still to be checked on real phones
3. PWA: web manifest, PNG and maskable icons (192/512, apple-touch-icon), install to home screen, offline last map through the existing service worker (1 d). Done in 1.3.0, still to be checked on real phones
4. Web Push: VAPID keys as secrets, push subscriptions per device in SQLite, a `push` notifier for down and recovered from the check results, per-device toggle in settings (M5 adds expiry reminders and rules on top); iOS needs the installed PWA (16.4+) (2.5 d). Cheap on the server: one small outbound HTTPS request per notification to the browser's push service, no open connections, so a 1 GB / 1 CPU box is plenty. Done in 1.4.0 (the server makes the VAPID keys itself, secrets override them), still to be checked on real phones
5. Real-device test lane: an `adb` + Chrome DevTools Protocol script for an Android phone (pan, pinch, zoom-out; frame p95, frames with blank tiles, renders per gesture) with budgets, run before every map change is called done (1.5 d)
6. Zoom stutter: pinch and button zoom still drop frames on the phone (0.11.3, OnePlus 10T); pan is fine. First candidate is the `gesture-zero-work` OpenSpec change (labels baked into the tiles, no Preact render during a gesture), measured with the item 5 lane (1.5 d). Profiled again for 1.5.0 in emulation with the CPU slowed 4x: no waste found in our own code (with the tile canvas hidden the frame p95 is 16.8 ms, the rest is software WebGL), so the next step needs numbers from the phone
7. Phone perf budget for the engine and live layer, tuned on the device (1 d)

### M3 — Roots and lanterns (~9 days)

1. GitHub source: CI status, runs, commits, open PRs (1.5 d). Done in 1.6.0 (`plugins/github`, off until turned on in Settings), still to be checked with a real fine-grained token on the server
2. Deploy (`workflow_dispatch`, tracked run id), re-run, cancel (1.5 d). Done in 1.7.0 (off until a second token is set and a workflow is chosen in the node details), still to be checked with a real deploy token on the server
3. Flow layer: lantern, webhook pulse, check pings, watchtower (3 d). Done in 1.8.0 as small elements moved by the browser's own animations instead of a canvas; webhooks are only the demo's until M6; still to be seen with a real deploy and on a real phone
4. Edge health, heartbeat breathing, focus mode, ⌘K palette, keyboard nav (2 d). Done in 1.9.0; the breath is one per check result instead of a loop, so that nothing is drawn at rest; failed webhooks join the red paths in M6; still to be seen with a real failed deploy and on a real phone
5. Deploys + Activity lists, audit log, read-only mode, self-monitoring (1.5 d). Audit log with its latest entries in Settings, and read-only mode, done in 1.7.0; the lists and self-monitoring done in 1.10.0, with a text filter for every list. Left out: column picker and CSV export, as the lists have no columns on a phone and nobody has asked for a file yet; and anything that notices a dead server, which only something outside of it can (README). Still to be seen with real deploys and on the real 1 GB server
6. Settings in categories, each with an address, and a switch for less motion (1 d, asked 2026-12-24). Done in 1.11.0. Still to be seen on the installed app of a real phone: the back gesture, the pull to refresh and a new version that loads by itself
7. The watchtower as the centre: bigger, with a clearing, the estates around it, and one action that arranges an older map (1 d, asked 2026-12-25). Done in 1.12.0. Still to be seen: how long arranging takes on the owner's server, and the look on a real phone

Done in 1.12.0, except for what is named above: failed webhooks and their flashes (M6), and the checks on the owner's server and phone with real GitHub tokens, a real deploy, a real failed one, and a screen reader.

### M3.5 — First real garden (~2.5 days, asked 2026-12-24)

Until now the server shows the sample map. This step puts the real projects on it. Mostly set-up and checking, little code. One instance only: the 1 GB server is not meant to run a sample and a real one side by side; to try something with made-up data, run it on your own machine.

Done in 1.13.0: all the code for it, tried with a real server in Docker and a stand-in for GitHub. What only the owner can do is marked **owner**; the steps are in the README (Backup, The server's own token, Your own map) and in `deploy/config-repo/README.md`.

1. Back up the server's data first (the database with revisions, devices, tokens and the audit log), and restore the backup once on another machine to see that it works. Done: `deploy/update.sh backup` and the commands to look at a copy. **Owner:** run them
2. A private repo for the config: `sitegarden.yaml` and notes, no secret values. Start it with `sg pull`. Done: the template `deploy/config-repo/`; "Bring home" does the first pull. **Owner:** make the repo
3. An Action in that repo: `sg plan` on pull requests, `sg apply` on merge, over Tailscale. No SSH from Actions. It gets a generated API token (Settings), and a tailnet ACL that lets the runner reach sitegarden's port and nothing else. Such a token cannot change `auth:`, `plugins:` or what a node deploys: those changes are made in the app or applied by the owner with the server's own token, and the plan says so on the pull request. Done: the workflows, `sg --base`, and Tailscale without a stored key (workload identity federation). **Owner:** token, tailnet policy, federated identity
4. Replace the sample map with the real projects and take `mock` out of `plugins:`. Each project has the same shape as in the sample: a repo, a CMS if there is one, a site, and the edges between them (say acme/fernhill, fernhill-cms on Sanity, and a site on host.example over FTPS). Done: `deploy/starter.yaml` and `deploy/sg.sh`, which applies it on the server with the server's own token. **Owner:** the real projects
5. Both GitHub tokens on the server (README), then the first real deploy, started by the owner from the phone, followed to its end, and one cancelled. **Owner**
6. Decide how changes made in the app (plugin switches, the deploy workflow) get back to the repo. Today they make a new revision, and the next `sg apply` refuses until somebody ran `sg pull`. Candidates: pull and commit by hand, an Action that opens a pull request with what the server has, or the config only in the repo. **Decided: an Action that opens a pull request** ("Bring home", every night and by hand).
   - By hand is forgotten, and then the next merge is refused at a bad moment. Only in the repo would take the switches and "Choose a workflow" out of the app, which are the things a generated token may not change.
   - The pull request has exactly the text of the server. So once it is merged, by whatever method, the apply finds nothing to do. When `main` had changes that the server never got, it takes them out again and says so; to merge the two by itself would mean applying something nobody has looked at
   - It writes nothing to the server and needs no more rights there than the plan
7. Check notifications on real sites: one real outage and one recovery on the phone, no false alarm for a week, quiet during a deploy. **Owner**

### M4 — Watercolour (~10 days)

1. World canvas synced to the viewport; tile bake worker + IndexedDB cache (2 d)
2. Procedural paper and specks; Hobbs-style plot watercolour; rough.js hedges (3 d)
3. Seeded layout + first building pack (SVG variants per node type) (2.5 d)
4. Night theme, day/night by clock, lit windows, red bloom (2 d)
5. Garden and plain as two theme plugins; reduced-motion and calm mode (0.5 d)

### M5 — Weather station (~10 days)

1. SSL, domain (RDAP) and token expiry; Expiries list (2.5 d)
2. Heartbeat check; Gatus-style conditions; TCP, DNS, FTPS login; flap damping (4 d)
3. Health + Incidents lists; maintenance pause (1.5 d)
4. Notifiers (ntfy, Telegram, Discord, email), rules, expiry reminders (2 d)

### M6 — Visitors (~9 days)

1. Hooks ingress recipe (Funnel on 8443 or Caddy) (1 d)
2. GitHub webhooks: instant flows, delivery log, redeliver (2.5 d)
3. Sanity webhooks: inspector (failing → red edge) and receiver (2.25 d)
4. Workflow log viewer (1.5 d)
5. Lighthouse / PageSpeed history per site (2 d)

### M7 — Toolshed (~13 days)

1. Plugin gallery with permissions and enable / disable (2 d)
2. `create-sitegarden-plugin` scaffolder + `sitegarden dev` hot reload (3 d)
3. Extension inspector + layer toggles; settings forms from schema (4 d)
4. CLI and MCP server (2 d, overlapping: the MCP server wraps the same API)
5. Passkey plugin: asks for the fingerprint or face of the phone (WebAuthn, also in the installed app) before a sensitive action (2 d, asked 2026-12-24)
   - Settings, with these defaults: it asks for deploy, re-run, cancel, choosing the workflow, API tokens, plugin switches and adding a device; not for viewing or for checks. After a confirmation it does not ask again for a few minutes, except for a deploy, which always asks
   - The server core enforces the confirmation: it refuses an action that needs one and has none, whatever the browser says. The plugin only supplies the method, so another one can take its place
   - Turning the plugin off, or loosening its settings, needs the passkey too. When it is lost: recovery over SSH on the server

### M8 — Seasons (~11 days)

1. Time scrubber replay (4 d). Reads the live tables for the last 30 days and `archive_events` / `archive_history` before that (the daily pruner moves rows there since 0.8.0). Includes compacting the archive: keep only status changes plus a downsampled sample of the rest (e.g. 1 of every 5 ok results), and hourly summaries for long ranges
2. Garden grows with uptime streaks (3 d)
3. Seasons from the calendar (2 d)
4. Weekly postcard PNG (2 d)

### M9 — Glasshouse: GPU rendering (~9 days, decided 2026-11-20)

Why: on the CPU, the design's watercolour filters (`aq`, `aqS`, `aqT`, `wash`, all `feDisplacementMap`-based) cost ~5.5 s per 512-unit tile (58 ms without filters). Baking hides that for revisits, but every config change pays it, and live effects (seasons, weather, growth) are impossible.

1. Re-implement the watercolour look as fragment shaders: domain-warped fbm for pigment, SDF edge darkening, granulation, paper grain, desaturate/fade for the grey neighbourhood (2 d)
2. Tune the shaders side by side against the v4.2 Light and Night boards in the design artifact (the private design artifact) until the look matches (2 d; this is the risk)
3. Render target, in this order of preference:
   - **In the browser (WebGL2):** every phone and laptop has a GPU, so the client renders terrain and plots from the World JSON in milliseconds, and the server only sends geometry. Bitmap tiles stay as the fallback for old devices and for postcards
   - **Server, no GPU:** the same shaders through headless GL / SwiftShader on the CPU, still much faster than SVG filters because there's no full-bbox filter pass per tile
   - **Bake elsewhere:** artifacts are content-addressed, so `sg apply` can run on any machine with a GPU (the owner's Mac) and sync `.data/` to the VPS
4. Where rendering runs is a choice in code and in `sitegarden.yaml`, not hard-wired. Preferred default: **local GPU render** on the owner's machine, synced to the server (1 d):

   ```yaml
   render:
     mode: local-gpu      # local-gpu | server | ci | client
     sync: rsync://sitegarden/data   # where local/ci renders push .data/ (local-gpu, ci)
     fallback: server     # what the server does if a release is missing: server | wait
     workers: auto        # CPU renders: auto = cores - 2
   ```

   | Mode | Who renders | Server role |
   |---|---|---|
   | `local-gpu` | `sg apply` on the owner's Mac (GPU shaders), then syncs `.data/` | serve only |
   | `server` | the server's CPU (current behaviour) | render + serve |
   | `ci` | the CI runner with `.data/` restored from cache, pushes over Tailscale | serve only |
   | `client` | the viewer's browser (WebGL2) from World JSON; tiles only as fallback | serve geometry |

   The server needs a "serve only" mode for `local-gpu` and `ci`: it never renders unless `fallback: server` and a release is missing.
5. Live effects on top: seasons, weather, day/night blend, garden growth (2 d)
6. Keep the SVG/sharp pipeline as the reference renderer and fallback (1 d of cleanup)

A GPU VPS is not worth it for this: small always-on GPU servers cost around €200/month (Hetzner L4 at about €0.44/h, per third-party listings), versus a few € for a CPU VPS, and the client GPU is free.

### After M8

Pick from the `later` items in [features.md](features.md): external status sources (Gatus / Kuma), importers queue, theme and building-pack editors, automations, weather, villagers, public status page, GitHub App, and more.

## Open decisions

1. ~~Name~~ — sitegarden (free on npm and GitHub as of 2026-11-19).
2. ~~Hono vs Fastify~~ — Hono.
3. ~~Paper texture: SVG filter or own code~~ — the design's SVG filters, rendered server-side by sharp (librsvg) into cached WebP tiles (POC, 2026-11-20). resvg-js crashes on `feDisplacementMap`; client-side rasterising was too slow.
4. ~~Module Federation vs import maps~~ — neither: web plugins are compiled into the web build (0.7.0) and share the host's Preact.
5. License (MIT suggested).
6. Hosting: Oracle on pay-as-you-go vs small paid VPS vs home box.
7. Webhooks in: Tailscale Funnel (rules out Headscale) vs Caddy proxy vs polling forever.
8. Config editing: YAML only, or the in-UI editor that writes back?

## Still to verify (before the code that depends on them)

| Fact | Needed in |
|---|---|
| `GitHub-Authentication-Token-Expiration` header on fine-grained PATs (one `curl -i`) | M5 |
| Whether a Sanity Viewer token can list webhooks | M6 |
| Sanity Manage deep-link paths (`/manage/project/<id>/...`) | M1 |
| undici `connect.lookup` option for the SSRF guard | M1 |
| Headscale release with Serve HTTPS (if using Headscale) | M1 |

## Next step

Turn M1 into an OpenSpec proposal (`/opsx:propose`), with the core and plugin SDK as its own design section. Review it, then build it with Sonnet subagents.
