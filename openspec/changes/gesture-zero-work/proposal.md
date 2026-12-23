# Proposal

## Why

On a phone, panning and pinching made the browser recompute things while the finger moved: label font sizes, pin and chip sizes, and Preact renders whenever the visible tile range changed. The GPU can move finished pictures almost for free, so nothing else should run during a gesture.

## What Changes

- During a gesture the browser does one thing per frame: the frame owner applies the viewport to the canvas and one CSS transform to each DOM layer. No Preact render, no layout.
- Labels, pins, chips and the live layer scale with the map while the zoom moves; 200 ms after it rests they are laid out once for the exact zoom.
- Visible, wanted and missing tiles are tracked outside Preact (`src/map/track.ts`, the feed in `TileLayer.tsx`).

Not done, on purpose: the first version of this proposal baked the names into the server tiles. See D1.

## Capabilities

### Modified Capabilities
- `map-tiles`: zero recomputation during gestures.

## Impact

- `src/map/track.ts` (new), `TileLayer.tsx`, `WorldLayer.tsx`, `MapView.tsx`, `viewport.ts` (`useSettledZoom` replaces `useSteppedZoom`), `src/ext/garden.tsx` (map layers get `size` instead of `view`), docs, tests. No renderer bump: nothing is rendered again.
