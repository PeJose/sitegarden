# sitegarden — visual direction

Look and procedural generation for the garden theme (`@sitegarden/theme-garden`). The core knows nothing about this; it is one theme plugin. See plan.md for the plugin system.

## Visual direction

Cartography meets orchard: an estate garden plan, not a fantasy map.

- **References:** [felt.com](https://felt.com) (warm paper, faded grey contour lines, muted colour), [maggieappleton.com](https://maggieappleton.com) (hand-drawn outlines, serif headings, personal feel), Middle-earth interactive map for lettered place labels only (no burnt parchment, no gothic type).
- **Metaphor:** a project = a fenced plot (hedge outline); its repo, CMS and site = trees/buildings inside it; connections = dashed paths; a running deploy = ink moving along the path; contour lines = background texture only.
- **Look:** watercolour illustration (Felt-style): painted terrain, tree clusters, roads and buildings that dissolve into blank paper at the edges; crisp modern UI floats on top (white cards, Fraunces for headings and map labels, Outfit for text, JetBrains Mono eyebrows). Not hand-lettered or cartoonish.
- **Paper:** flat handmade paper, no 3D relief: warm off-white with random specks, small inclusions and short coloured fibres.
- **Two intensities:** project plots are muted Felt-like watercolour (sage, ochre, blue-green) with pooled pigment edges, granulation, small unpainted paper holes, drops and drips at ragged borders; everything else (neighbourhood, streets, background trees) is greyed out and fades softly into the paper, with no outline. No river.
- **Plot names:** Outfit semibold, spaced capitals (cartographic style), not serif.
- **Text smears:** the side menu and every map label sit on a soft, irregular smear of paper colour (no hard edges): fully opaque behind the text, fading out toward its edges, so specks and stars never show behind letters but creep back in around them. In the product the smears are generated around each label's bounding box and baked into the map bitmap.
- **Night theme:** same map, ink-blue sky paper; paper specks become small yellowish stars (a few twinkle). Lights carry status: healthy buildings have lit windows and greenhouses glow, a down site goes dark, a deploy is a lantern travelling along its road. Street lamps on roads, one seeded campfire per plot (flickers).

## Procedural generation

Everything visual is derived from seeds, so the map is identical on every reload and every device.

- **Seeds:** each account gets a random `accountSeed` stored server-side at creation. Every element uses `hash(accountSeed, entityId, purpose)` → seeded PRNG (mulberry32 or sfc32). Hashing per ID means adding or removing one project never changes the others.
- **Plot shape (no fixed templates):** target area = base + per-building area × count × random(0.85–1.3). Shape = closed blob from a polar outline whose radius is modulated by 1D simplex noise around the circle, random aspect (0.7–1.4) and rotation, smoothed with Catmull-Rom. Watercolour filter params (edge pooling, holes, drips) are also seeded per plot.
- **Building slots:** Poisson-disk sampling (Bridson) inside the shape, min distance from building footprints. Buildings are assigned along the plot's main axis in data-flow order (studio → repo → site), so roads read left to right.
- **Roads:** each connection is a seeded curve between its buildings; extra garden paths come from a minimum spanning tree over the slots plus a few random extra edges.
- **Garden style per plot:** seed picks a biome (orchard rows, meadow, vineyard stripes, pond garden, rock garden), which weights the Poisson scatter of trees, beds, rows and ponds.
- **Buildings:** type → family of variants. Studio = greenhouse / conservatory / glasshouse; repo = warehouse / barn / workshop; site = house / cottage / villa; database = silo / well; worker = mill / windmill; unknown = shed. Seed picks variant, footprint size, roof shape (gable, hip, flat), annexes (0–2), chimneys, and roof and wall colours from a curated muted palette (terracotta, slate, sage, ochre, plaster).
- **Watchtower:** sitegarden itself, and the centre of the map: a stone tower on a knoll, with a wide lookout under a red roof, 126 units high (a pin is 34). It is the only drawing that stands upright on the map, so it reads as the one that watches over the rest. Night: the lookout is lit and has a still, warm halo; nothing about it ever moves. Well: a green flag. Something is wrong with sitegarden itself: no flag, and a round sign with an exclamation mark, so the state is a shape and not only a colour. Far away it is never under 34 px high. It is an element over the tiles with its own ground (`src/map/Tower.tsx`), so its look can change without drawing the map again. A timber lookout and a slim lighthouse were tried too: the first was lost among the streets, the second too thin at a distance.
- **World layout:** the watchtower stands in the centre, in a clearing that streets and houses leave free; up to three lanes lead there from the street ends (since 1.12.0; a map from before keeps its places until it is arranged anew). Plots are placed in creation order on a spiral around it with collision avoidance (seeded jitter in angle and distance). Positions are saved once computed, so new projects grow the map outward and nothing jumps. Dragging a plot overrides and saves its position.
- **Neighbourhood:** a simplex-noise density field decides what goes where: town districts (street grid with a seeded rotation per district, houses along streets), fields (stripes), woods (dense trees), empty paper. Plots plus a margin are kept clear. Generated in tiles, rendered once to bitmaps (OffscreenCanvas) and cached (IndexedDB in the browser, also on the server); a tile is only regenerated when something near it changes.
- **Paper specks and night stars:** generated by our own code, not browser filters. A low-frequency simplex-noise density field decides *where* (clusters and empty patches); Poisson-disk sampling with radius scaled by that density decides *exact positions* (no clumps on top of each other, no grid look); size and opacity come from a power-law distribution (many tiny, few large). Light theme: brown specks plus a few coloured fibres. Night theme: same points, far sparser, as warm stars (a handful twinkle). Drawn once per tile into the cached bitmap.
- **Rendering:** paper, neighbourhood and stars are baked into cached bitmaps (Canvas). The watercolour plot look (edge pooling, grain, holes, drips) uses a small WebGL shader, or is baked into the bitmap too when the plot changes. Only pins, labels and cards are live HTML.
- **Libraries:** `simplex-noise`, a seeded PRNG (inlined mulberry32/sfc32), `poisson-disk-sampling`, `d3-delaunay` (path graph, also Voronoi for districts). All small, no game engine. See the library check below.
- **Status = classic colours** (the boldest colour on the map): green = healthy, amber = deploying/checking, red = down. Shown as map pins (white disc, coloured ring and icon) plus a red watercolour bloom around anything that is down. Each state also has its own shape (circle / rounded square / diamond) for colour-blind users.
- **Themes:** light (warm paper) and dark (night map, derived from the Maggie Appleton look). Plus a **fun / boring** switch: boring = same layout and data, no ornaments, flat white, plain sans, standard green/red status.
- **Switch UI:** the fun/boring switch is in Settings, General (the gear beside Refresh), with the theme, which also stays as a button on the map, and "Reduce motion". No sound anywhere in the app.
- **Tech:** rough.js for hand-drawn outlines (hedges, building edges), custom pin components (first React Flow nodes, own viewport since 0.6.0), paper texture generated by our own code and baked to bitmaps (no SVG noise filter). All looks come from token sets, so boring mode swaps tokens, not components.


## Rendering techniques

Researched 2026-11-20. Items marked **(from memory)** were not re-fetched.

### Layer stack

1. **World canvas** under the pin layer (this research predates the own viewport: it subscribed to React Flow's transform; now `viewport.subscribe`): paper, neighbourhood, plots. Subscribe to the viewport (`useStore(s => s.transform)` or `onMove`) outside React render, write it to a ref, redraw in rAF with `ctx.setTransform(zoom*dpr, 0, 0, zoom*dpr, x*dpr, y*dpr)`. Don't use React Flow's `<Background>` or `<ViewportPortal>` for this.
2. **Pin layer** (React Flow at the time of this research, now the own viewport) with a transparent background: buildings, pins, labels, selection, drag. Custom nodes `memo`'d; never read the whole `nodes` array in a node. `onlyRenderVisibleElements` only past a few hundred nodes.
3. **Flow canvas** on top (built as elements instead, see Motion): particles drawn from path points sampled once per edge (`getPointAtLength`). SVG `<animateMotion>` is fine under ~50 particles; the canvas handles hundreds.

Upgrade path: if a full-screen shader is ever wanted (weather, live paint), replace layer 1 with a PixiJS or raw WebGL canvas. The layer boundary stays the same.

### Baking tiles

- `OffscreenCanvas` in a module Worker (Chrome, Firefox, Safari 16.4+). Return `transferToImageBitmap()`, or `convertToBlob({ type: 'image/webp' })` for the cache.
- Tiles 512 or 1024 px, one set per zoom bucket. A decoded 1024² tile is ~4 MB, so keep an LRU of loaded tiles and draw only tiles in view. Browser canvas limits are ~16384 px per side (lower on iOS).
- Cache blobs in IndexedDB via `idb-keyval`. Key = `hash(accountSeed, tileXY, zoomBucket, themeId, inputsHash)`; `inputsHash` covers nearby plots, so a tile re-bakes only when something near it changes.
- Keep the draw code to common Canvas 2D calls so it can also run server-side (`@napi-rs/canvas` or `skia-canvas`) if first load is ever too slow. Expect small font and blend differences between Skia and browsers.

### Watercolour plots (Tyler Hobbs' method, from memory)

1. Seeded blob polygon, deformed 30–60 times by recursive midpoint displacement with gaussian jitter, each layer from the shared base shape.
2. Fill each at ~3% alpha with `globalCompositeOperation = 'multiply'`.
3. Pool the interior: a slightly shrunken copy at lower alpha.
4. Darken edges: stroke the outline at low alpha with a 1–2 px blur.
5. Granulation: multiply a seeded value-noise tile at 8–12%.
6. Holes: feathered `destination-out` blobs. Drips: short noise-walked strokes from the border (`perfect-freehand` helps).

About 100 lines of our own code, baked once per plot change. A WebGL shader (domain-warped fbm, SDF edges) is more flexible but harder to debug and cache. `p5.brush` has a watercolour fill but is ~3.5 MB and built around p5: use it as a visual reference only.

Reference: [Tyler Hobbs, "A generative approach to simulating watercolor paints"](https://tylerxhobbs.com/essays/2017/a-generative-approach-to-simulating-watercolor-paints) (URL from memory, open once to confirm).

### Motion

- **Built in 1.8.0** (`src/map/stage.ts`): no loop of our own. Each lantern, dot and glow is a small element in world coordinates with a Web Animation of `transform` and `opacity`, which the compositor runs: 0 paints and 0 lines of our code per frame, and a pan only moves the layer they are in. A flow canvas would redraw a screen-sized layer each frame. Above some 50 moving things at once a canvas becomes the better choice.
- A lantern takes 4.5 to 8 s for its path, in 30 steps a second, and rests a moment at the end. Its place follows from the start of the deploy, so all screens agree. Dots fly in waves of at most 8 with 20 s of rest between them.
- Nothing is there while nothing moves, off the screen, in a hidden tab or with Settings over the map (`src/motion.ts` is the one place that decides).
- **Built in 1.9.0:** a healthy node breathes once (2.5 s, 24 steps a second) when the dot of its check reaches it. An endless breath would keep the screen drawing for as long as the map is open, and would say "healthy" also when no check has run for an hour. A node that is down is dark with a red rim and never moves; paused and unknown stay light grey.
- A path whose last deploy failed has red dashes over the painted path (`src/map/Edges.tsx`): one still element, no tile is drawn again.
- Focus (`src/map/Focus.tsx`) is one paper-coloured sheet with a soft hole, painted once in the layer of the pins and faded in and out once. The pins of the estate, every pin that is down or slow, and a failed path elsewhere with the pins at its ends lie above it.
- Stars twinkle on a separate small canvas at ~10 fps; baked tiles stay static.
- CSS animations for DOM bits (status ring); the Web Animations API for one-off UI motion.
- Pause on `visibilitychange`. Cap ambient effects at 30 fps, 60 fps only during a visible flow, overlay dpr capped at 2 (if it is ever a canvas).
- `prefers-reduced-motion` (listen for changes), or "Reduce motion: Always" in Settings, kept per browser: no travelling particles; a flow shows as a steady glow on the path plus a list entry. Single non-looping fades are fine.
- Vizceral's lesson: particle count and speed follow rate, colour follows status. Vizceral itself is no longer maintained; copy the idea, not the library.

### Time scrubber

- Append-only `events(ts, type, entity, edge, payload)` in SQLite, indexed by `ts`, plus status snapshots every N minutes.
- `stateAt(t)` = nearest snapshot + a short fold over events; `flowsActiveAt(t)` feeds the same particle system.
- 7-day replay plays compressed (1 s ≈ 10 min), with flows shown as pulses.

### Postcard export

Compose on canvas: baked tiles for the chosen view, then pins, labels and flows drawn with the same draw functions at 2×, a paper frame and a caption. Labels are drawn, not rasterised from the DOM (`html-to-image` has font and filter quirks). The Playwright container is the server-side path for a scheduled weekly postcard.

### Fonts

- Fraunces (OFL) has variable axes `opsz` 9–144, `wght` 100–900, `SOFT` 0–100 (rounder, cosier labels) and `WONK` 0–1. High `opsz` for big place names, low for small labels. Outfit and JetBrains Mono are also OFL (not re-checked).
- Self-host the woff2 files; the app is VPN-only, so no runtime calls to Google.

### Library check (npm, 2026-11-20)

| Library | Status | Verdict |
|---|---|---|
| `@xyflow/react` 13.0.2 | MIT, active | Used until 0.5.0, replaced by the own viewport in 0.6.0 |
| `simplex-noise` 4.0.3 | MIT, stable, takes an injected `random` | Keep; pass it the seeded PRNG |
| `poisson-disk-sampling` 2.3.1 | MIT, maintenance mode | Keep; supports variable density (`distanceFunction`) and a custom rng |
| `d3-delaunay` 6.0.6 | ISC, active | Keep |
| mulberry32 / sfc32 | algorithms | Inline (5 lines each); seed with cyrb53 or xmur3. Avoid `seedrandom` (old, large) |
| `roughjs` 4.6.6 | MIT, last release 2023 | Outlines only; lazy-load, bake the output |
| `perfect-freehand` 1.2.3 | MIT, active | Optional, for drips and road strokes |
| `idb-keyval` 6.3.0 | Apache-2.0, ~1 KB | Tile cache |
| `p5.brush` 3.0.0 | MIT, ~3.5 MB | Reference only |

Sources: [React Flow animating edges](https://reactflow.dev/examples/edges/animating-edges), [React Flow performance](https://reactflow.dev/learn/advanced-use/performance), [Netflix Vizceral](https://github.com/Netflix/vizceral), [p5.brush](https://github.com/acamposuribe/p5.brush), [Fraunces](https://github.com/undercasetype/Fraunces).
