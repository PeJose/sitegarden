# Design

## Decisions

### D1. Names stay in the DOM
Baking names into the tiles was dropped before it was built:
- The engine draws neighbouring cells from different levels on purpose (a sharper tile stays after zooming out). Names sized per level would be cut at such a border, one half larger than the other.
- One level is shown at zooms a factor of two apart on a phone (density 2) and on a density 1 screen, so one size per level fits neither.
- It would need a full re-render of every map and bundled fonts.

Scaling the existing labels during the gesture removes the same work without any of that. Text rendering was checked meanwhile: `resvg` with bundled font files gives identical pixels on the dev box and in Docker, so baking stays possible if the phone numbers ever ask for it.

### D2. Tracking outside Preact
`createTracker` follows the viewport in the frame owner's frame, keeps the settled level (zooming out lowers it at once, zooming in raises it after 200 ms of rest) and reports a view only when the level or the cell range changes. The feed in `TileLayer.tsx` turns a view into decodes, the `/api/want` report and the other theme's warm-up.

### D3. One layout after rest
`useSettledZoom` changes 200 ms after the zoom rests. Pins, chips and labels are laid out in world units for that zoom, so the layer transform alone scales them during a gesture.

## Trade-offs

- During a long pinch pins and names grow or shrink with the map and jump to their normal size when it rests. Chips and road names appear or disappear only then.

## Numbers

Emulated phone (412x915, density 2, CPU throttled 4x), two runs each, before to after: renders during pan 12 to 0, pinch in 36-37 to 0, pinch out 45-46 to 0; layout during pinch in 36-37 to 0 ms; main-thread time pinch in 515-531 to 407-409 ms, pinch out 612 to 515-518 ms; pan unchanged within noise (731-749 to 726-837 ms). Real phone: pending.
