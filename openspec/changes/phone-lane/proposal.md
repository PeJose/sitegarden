# Proposal

## Why

Headless emulation never reproduced the phone bugs of 0.11.x, so M2 "Pocket" needs numbers from a real phone before and after every map change (plan M2 item 5).

## What Changes

- `pnpm phone`: drives Chrome on an Android phone over `adb` and the DevTools protocol with browser-side touch gestures (pan, pinch in, pinch out, zoom buttons) and reports frame times, frames with blank tiles and component renders per gesture. Over budget exits 1.
- `--cdp <port>` runs the same script against a desktop Chromium emulating a phone, to test the script itself; those numbers are not logged.
- The tile layer reports visible cells without a decoded tile (`__sgTiles.holes`), and the map components count their renders (`__sgRenders`), which `gesture-zero-work` needs too.

## Capabilities

### Modified Capabilities
- `map-performance`: measured on a real phone.

## Impact

- `scripts/phone.ts`, `scripts/phone-stats.ts`, `src/engine/tiles.ts`, `src/map/renders.ts` and the map components, `perf/README.md`. No visible change.
