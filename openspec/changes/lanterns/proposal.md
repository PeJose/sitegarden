# Proposal

## Why

The map should show what is moving right now (plan M3 item 3). Since 1.7.0 the server knows when a deploy starts and ends; until now only the word "Deploying" said so, while the demo had dashes and a lantern of its own.

## What Changes

- A lantern travels the path of every deploy under way, and ends in green, in red, or quietly.
- The watchtower: sitegarden itself on the map, with a small card.
- Dots from the watchtower to a node and back when a check ran.
- A flash along a path for something that is over at once (webhooks). Only the mock plugin sends it.
- Plugin API 1.6: `ctx.flows.pulse`. `/api/status` also says the server's version and start.

## Decisions

- **Elements and the browser's animations, not a canvas.** There are rarely more than ten moving things. Small elements with an animation of `transform` and `opacity` run on the compositor: none of our code runs in a frame, nothing is painted, and a pan moves one layer. A canvas over the map would need a loop and redraw a screen-sized layer each frame, also while panning.
- **No component renders.** One empty host element belongs to the component tree; what is in it is made by hand from the store's list of deploys.
- **The list of deploys is the truth.** What is in it is on its way, whenever the page came; what has left it is over, also when the page never heard the end. While the server cannot be asked nothing travels, because nobody knows. So a lantern cannot stay behind.
- **Its place follows from the start time**, not from when the page was opened, so a reload or a second screen shows it at the same place.
- **30 steps a second** for the lantern. It is calm enough that this is not seen, and a 120 Hz phone draws a quarter of the frames.
- **Dots fly in waves:** what comes within half a second flies together, at most 8, then 20 seconds of rest. The map is at rest about nine tenths of the time with 25 nodes as with 1000. A check asked for on a node flies at once.
- **Pings need nothing new from the server.** The events `check.result` and `check.same` already say that a check ran. Events sent again after a break (the first 1.5 s of a stream) are no pings.
- **The watchtower is not a node.** Its place is worked out from the finished map: the first spot on a seeded spiral around the oldest plot that is clear of plots, names, chips, houses and streets. So it is in no config, count, alert or stored position. It is an element over the tiles: no tile is drawn again.
- **It can move** when a new plot takes its spot (10 of 108 steps in a test of growing maps). Reserving its place would mean a stored position and could move plots.
- **A pulse is not stored** and is limited to one a second for each edge, on the server.
- **Two clocks.** `/api/status` says the server's `now` next to its start, so the uptime is right on a device whose clock is off.
- **Back after more than a minute in the background** no lantern is shown until the server has answered.
- **Less motion** is decided in one function (`calm` in `src/motion.ts`), which the switch planned for 1.11.0 can feed.
- **The marching dashes are gone.** They repainted 30 times a second; a steady glow with a lantern says the same.

## Old and new together

An old page ignores `flow.pulse` and the new field in `/api/status`. A new page with a 1.7.0 server shows lanterns and pings; the watchtower's card then has no version and no uptime. No migration.

## Not in this change

Webhook receivers (M6), edge health and heartbeat (M3 item 4), self-monitoring in the watchtower's card (1.10.0), a "Reduce motion" switch in Settings (1.11.0), lanterns in the plain view (it lists what is under way in words).

## Impact

New: `src/motion.ts`, `src/map/{path,trips,stage,tower}.ts`, `src/map/{Flows,Tower}.tsx`, `src/ui/TowerCard.tsx`. Changed: `src/live/{store,demo}.ts`, map components, styles, `server/core/{flows,sdk}.ts`, `/api/status`, the mock plugin.
