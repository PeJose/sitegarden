# Performance procedure

Measures the production build in system Chrome (headless, real GPU through ANGLE/Metal; if Chrome reports software rendering the script falls back to an off-screen headed window and says so). Results are appended to `results.md` with date, commit, Chrome version, machine, mode and GPU.

## Prerequisites

Google Chrome installed, `pnpm install`, and the API on :8787 (`pnpm dev:server`, wait until `http://localhost:8787/api/release` answers and the tiles are rendered).

## Run

```
pnpm build
pnpm preview &            # http://localhost:4173, proxies /api and /a to :8787
pnpm perf --label my-change --baseline perf/baseline
```

Options: `--url` (default http://localhost:4173), `--out` (screenshots, default `perf/out`, git-ignored), `--only pan,zoom`, `--baseline <dir>`. Stop `pnpm preview` when done. One JSON line per scenario is printed (the two fly scenarios only with `--only fly,fly-warm`) and one block is appended to `results.md`. Compare with the "baseline" block, same machine only.

Scenarios: `light`, `night` (animated scene, 10 s idle), `light-still`, `night-still` (`?still=1`, also saves the screenshot), `pan` (3 s drag), `zoom` (3 s wheel in and out), `pan-4x` (pan with CPU throttled 4x), `zoom-4x` (zoom with CPU throttled 4x). `hidden` (animated scene, 5 s with the page-side hidden signal faked: headless Chrome is never really hidden, `bringToFront`/minimise do not change `document.hidden`, so this tests the app's pause, not Chrome's throttling; prints `running` animations, rAF `frames` still tick in headless) and `reduced` (`?still=1` with `emulateMedia({reducedMotion:'reduce'})`, 5 s; `running` must be 0 and GPU at the static floor). Only with `--only fly,fly-warm`: `fly` (cold context; after tiles-visible click the last sidebar plot, measure the click plus 1.5 s) and `fly-warm` (one untimed flight to the first plot, then click the second plot and back, 3 s): the first-click stutter of task 2.5. Extra fields: `tileReqs` (tile requests in the window), `tileReqsOff` (tile requests in the window for tiles not mounted at the end: travel tiles of a flight), `ms.decode` (main-thread `Decode*` trace events), `ms.decodeAllThreads` (`ImageDecodeTask` on every thread; these two scenarios also trace `disabled-by-default-devtools.timeline`). Every scenario starts in a fresh, cold browser context with the service worker blocked, 1440x900, dpr 1 (`--dpr 2` for retina; the screenshot diff is skipped then).

## Numbers

- `zoom`: map zoom at measurement start. `loadMs`: `tiles-visible` mark.
- `bytes`: transferred up to tiles-visible (`total`, `texture`, `tiles`, `js`).
- `gpuPct`: GPU process CPU time / wall time during the window. Budget: idle < 10 %.
- `fps`: page-side requestAnimationFrame count / seconds (capped by the display, 60 headless). Budget: pan >= 55, pan-4x >= 50.
- `paints`: Paint events in a `devtools.timeline` trace; idle should be near 0. `paintAreaMpx` / `maxPaintMpx` use the nominal paint clip and are not a real painted area; use the count.
- `longTasks`, `longTaskMs`, `maxLongTask`: main-thread tasks over 50 ms in the window.
- `ms`: top-level trace time for style recalc, layout, scripting, paint and image decode.

## Screenshot check

`light-still.png` / `night-still.png` are compared with `--baseline` (mean absolute difference over 0.5 % or more than 2 % of values off by over 16/255 fails, exit code 1). To accept a new look on purpose, copy `perf/out/*.png` over `perf/baseline/`.

## On a real phone

`pnpm phone` runs the map in Chrome on an Android phone and is the check that counts for map changes: headless emulation never reproduced the phone bugs.

1. On the phone: turn on USB debugging (Developer options), connect it over USB, accept the prompt, keep the screen on and unlocked.
2. Here: `pnpm build`, the API on :8787 with its tiles rendered, and `pnpm preview`.
3. `pnpm phone --label my-change`. The phone reaches the preview through `adb reverse`, so no VPN or login is needed.

It opens its own tab and runs `pan`, `pinch-in`, `pinch-out` and `buttons` with touch gestures made by the browser itself. Per gesture: frame time `p50`, `p95`, `max` in ms, `slow` (frames over 20 ms), `draws`, `blank` (draws with a visible cell that had no decoded tile) and `renders` (map component renders). Budget: `p95` at most 20 ms and `blank` 0, otherwise exit 1. `renders` should be 0 for `pan`, `pinch-in` and `pinch-out`; it is printed, the e2e tests enforce it. Results are appended to `results.md`.

Options: `--url`, `--only pan,pinch-in`, `--label`. `--cdp <port>` runs against a desktop Chromium started with `--remote-debugging-port`, to test the script; it says nothing about a phone and is not logged.
