# sitegarden web (visual POC)

The map is rendered on the server once and only downloaded by the browser. `pnpm install && pnpm dev` (http://localhost:5173, API on 8787), `pnpm build`, `pnpm preview` (production build with the service worker), `pnpm test`.

## Render pipeline

`sitegarden.yaml` is the input (estates, nodes, edges). Layout positions live apart in `.data/positions.json`, with the place of the watchtower among them under `sitegarden:watchtower`.

Where the watchtower stands (`src/gen/tower.ts`):

- **New map** (no estate has a stored place): at 0,0 and marked `centre`. `layout.ts` keeps 185 units around it free of plots, names, chips and path labels, `hood.ts` ends the streets 150 units from it and draws the lanes. It never moves. A plot that grows to less than 115 units from it steps outward.
- **Map from before 1.12**: no estate moves and no tile changes, as nothing in the tiles depends on a watchtower without `centre`. `findSeat` looks for the spot with the most room (at least 95 units, more than 220 count no further) against the distance to the middle of the estates. The spot is stored, new estates keep off it, and it is given up only when something comes closer than 85 units.
- **Arranged** (`server/arrange.ts`, `POST /api/arrange`): the stored positions are put aside in `.data/arrange.json` and replaced by the centre alone, and the usual apply draws the new map. While `drawing` is set there, `apply` publishes nothing before the release is complete, also after a restart. Undoing puts the positions back.

- `pnpm sg plan`: estates added/changed/removed, artifacts still to render, estimated time.
- `pnpm sg apply`: renders the missing artifacts, publishes `release-<id>.json` and atomically points `current` at it. It renders tile by tile, the light preview and the tiles of the initial view first (`order` in `plan.ts`), then their neighbours, then night and the other levels, and republishes as tiles appear (`rev` in the release). The client reports visible tiles that are still missing (`POST /api/want`); those jump the queue.
- `pnpm dev` runs apply on start and whenever `sitegarden.yaml` changes; "plant an estate" and `POST/DELETE /api/estates` only edit that file. The browser learns about new releases over SSE (`/api/events`).
- Env: `SITEGARDEN_DATA` (data dir, default `.data`), `SITEGARDEN_CONFIG` (default `sitegarden.yaml`), `SG_RENDER_WORKERS` (default cpus - 2; renders run at nice 10).

Artifacts are files in `.data/a/` named by the hash of their exact inputs (SVG, theme, zoom, renderer version), so the same config renders nothing twice:

| file | what | granularity |
|---|---|---|
| `layer-soft-*` | the costly watercolour filters (land edge, washes, trees), rendered at `WC` px/unit (half or less of the level's) and shared by levels 2 and 3 | per estate / per tile |
| `layer-texture-*` | paper grain, specks, fibres (seamless, repeated every 1024 units) | per theme and zoom |
| `layer-terrain-*` | soft layer enlarged, plus full-resolution streets, houses and lamps (wobbled as geometry, no filter) | per tile |
| `layer-estate-*` | one plot: soft land enlarged x paper grain at full resolution, plus roads, trees, buildings, paths, lamps at full resolution | per estate (sliced into tiles when flattened) |
| `tile-*.webp` | the flattened tile the client downloads | per tile, theme, zoom |
| `preview-*.webp` | whole map in one small image | per theme |
| `world-*.json`, `config-*.json` | geometry and the node config | per release |

Zoom levels are 0.125 / 0.5 / 1 / 2 px per world unit (level 0 only feeds the preview). Files not referenced by the current release are deleted after a complete apply. The browser loads `/api/release` (tiny), the preview, then visible tiles; `/a/*` is `immutable`, and `public/sw.js` (production only) keeps the last map for offline visits.

Offline copy (`public/sw.js`, one cache): the page with the `/assets/` files it names, `/api/release` with its `/a/` files, `/api/config` and `/api/status`. Everything but the hashed files is network first, with the saved copy after 2 s, on a network error or on a 5xx. A new page or release is saved only after the files it needs; then files that neither it nor the previous page uses are deleted. While a release is still rendering, the last complete one stays the saved one. Only tiles that were looked at are saved; the preview covers the rest. A page that names no `/assets/` file, or came through a redirect, is not the app and is never saved. Saved statuses carry `X-Saved-At`, so the client (`src/live/store.ts`, `link` and `seen`) marks them as old; `cache: 'no-store'` requests skip the saved copy. When a page gets no answer within the 2 s, the release and the statuses it asks for next come from the copy at once; anything that answers ends that. The app's own load of a new version is answered from the copy it has just saved.

A new version (`src/version.ts`): the page knows the version it was built from and compares it with the one in `/api/status`, `app.updated` and `/api/update`; it asks for nothing more until they differ. Then it waits for a running update to end, fetches `/` past the saved copy (the worker answers once the page and its files are saved) and compares the files it names with its own: the same ones mean there is nothing to load, whatever version the server states. It loads itself again when it is hidden, within 15 s after somebody came back and touched nothing, or after an update that was followed in Settings; at most once for each version in a tab (`sessionStorage`), else a line offers it. `useHold` and `during` keep it back while something would be lost, and a touch before the new page is there stops it. What was open and where the map stood come back once from `sessionStorage`.

Whoever finds that the statuses are not current sets the link in `src/live/store.ts`, and that alone makes `src/world.ts` ask again until they are.

 `src/world.ts` owns the connection: after any gap it reads `/api/status` again before statuses count as current, asks again after 1, 2, 4, 8 and then every 15 s until it has an answer (a starting server says 503), and replaces an event stream that is closed or has not opened after 15 s.

Client tile levels: the level follows the zoom only after it has rested for 200 ms (while zooming, the decoded tiles are drawn scaled and the paper stays), `levelFor` counts screen density up to 2, and a cell is drawn from the sharpest decoded tile up to one level above the settled one, so zooming out never blurs what is decoded. Tiles are fetched and decoded once into `ImageBitmap`s (`src/engine/bitmaps.ts`, 32 Mpx budget, least recently drawn evicted first, never one drawn in the last frame); level 1 is always fetched under the sharper level. Per frame the canvas gets the paper texture (a pattern repeating every 1024 world units, only where a cell has no tile yet), the preview, then one tile per visible cell at whole backing pixels (no seams). `.world` keeps only the live layer and labels above the canvas.

## Map engine

`src/engine` is plain TS (no Preact): `frame.ts` (the frame owner), `bitmaps.ts` (decoded-bitmap cache), `gl.ts` (WebGL2 backend), `engine.ts` (`createEngine(canvas, frames, { gl?, onLost? })` returns `{ addLayer, removeLayer, invalidate, destroy }`; nothing runs while idle), `tiles.ts` (the tile layer).

- Frame owner: `createFrames` has one rAF per frame. Input, flights and invalidations (`frames.raf`, the viewport store's env) run first, then every `onFrame` applier gets the same `{x, y, zoom}`: the engine draws the canvas, `WorldLayer` and `MapView` write their CSS transforms (they no longer write them from `viewport.subscribe`). So a slow canvas frame can never show a different view than the pins and labels. A module-level instance (`frames` in `map/viewport.ts`) is used because the DOM layers mount before the engine and outlive it.
- Backend: WebGL2 (alpha, premultiplied, no antialias, `preserveDrawingBuffer: false`). Each decoded `ImageBitmap` is uploaded once (`texImage2D`, `generateMipmap`, `LINEAR_MIPMAP_LINEAR` / `LINEAR`, clamp; the paper repeats) and its texture is deleted when `bitmaps.ts` evicts the bitmap. One unit-quad buffer; per paper, preview and tile one `drawArrays` with a clip rect (`clipRect`, snapped to whole backing pixels like the 2D path, so no seams) and UVs. The paper is one full-screen quad with UVs in world units / 1024 (`paperUV`).
- Fallback: with no WebGL2 the same layer draws with 2D `drawImage`. On `webglcontextlost` drawing pauses and textures are re-uploaded from the bitmap cache on `webglcontextrestored`; if it does not come back in 2 s, `TileLayer` swaps in a fresh canvas drawn with 2D.
- Each frame builds a `Frame { x, y, zoom, dpr, w, h, rect, now }`; a layer is `{ id, order, draw(ctx2d), drawGL(gl), animating? }` and any `animating()` keeps the frames coming. Backing size is pane x min(dpr, 2). `TileLayer.tsx` mounts the canvas and runs the feed (world, theme and level for the layer, decodes, missing tiles). `map/track.ts` follows the viewport in the same frame and reports a view only when the tile level or cell range changes, so a pan or a pinch renders no component (`window.__sgRenders` counts them, an e2e test and `pnpm phone` read it). Names, pins and chips are laid out for the settled zoom (`useSettledZoom`) and only scale with their layer in between. Why a canvas: an `<img>` per tile inside one CSS-scaled `will-change` layer made Android Chrome re-rasterize the huge layer on every scale change; why WebGL: 2D `drawImage` scaling of 256-1024 px bitmaps every frame was the main-thread cost on phones. `window.__sgTiles` (`drawn`, `holes`, `cached`, `lastDrawMs`, `view`, `gl`) and `window.__sgAlpha` (centre alpha per draw) are read by e2e and `pnpm phone` only.

## Code

- `src/gen`: seeded isomorphic generator (`world`, `estate`, `hood`) and the SVG layer functions in `render.ts`.
- `server/`: `plan.ts` (hash everything), `apply.ts` (render, flatten, publish), `store.ts` (data dir, releases, GC), `config.ts` (YAML), `index.ts` (Hono, watcher, SSE), `sg.ts` (CLI).
- `src/map`: `viewport.ts` is the own pan/zoom store (wheel, drag, pinch, animated flights) and the pin layer's transform; the tile canvas follows it. `taps.ts` tells touch taps apart and finds the pin nearest to a finger. `stage.ts` draws what travels (deploy lanterns, check dots, webhook flashes) with the browser's own animations inside `.world`; `trips.ts` (which deploys are drawn, when dots fly) and `path.ts` (places on a path) are its pure parts. `Edges.tsx` has the red dashes of failed paths, `Focus.tsx` the veil of focus mode, `walk.ts` says which pin an arrow key means. `src/keys.ts` turns key presses into what they ask for and says what Esc closes first. `src/palette.ts` is the search of the command bar, `src/ui/commands.ts` what it can find. `tower.ts` has the watchtower's size on the screen and where a finger meets it; it is an element over the tiles with its own ground, so its drawing never causes a render. `src/motion.ts` says whether things may move. The phone layout is decided in `src/lib/layout.ts` only: `usePhone` for components (the value waits while a text input has the focus), the classes `phone` and `sideways` on `<html>` for styles. `src/engine`: the canvas map engine. Chips and path labels fade out by on-screen size (see `MapView`).
- `src/mock`: data and the fake live engine. `src/Boring.tsx`: Boring.dc.html.
- URL helpers: `?theme=night`, `?style=boring`, `?select=copperleaf-site`, `?panel=inventory|links`, `?still=1` (no events, no animations: deploys that are under way show a lantern at one fixed place).
