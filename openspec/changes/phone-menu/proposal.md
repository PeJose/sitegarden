# Proposal

## Why

On a phone the hero stacked above the map and took about 80% of the first screen, so the map, the reason to open the app, started below the fold and two scroll areas competed for the same finger (plan M2 items 1 and 2).

## What Changes

- Below 760 px the map fills the screen and the hero becomes a sheet at the bottom. Closed, it shows one line: the logo and the headline. It opens by tap, swipe up or keyboard and closes by tap, swipe down, a tap outside or Esc.
- The command bar moves into the sheet, so it no longer covers the map.
- Picking an estate, a list or Settings closes the sheet. Node details keep opening as their own sheet, above it.
- Tapping the status dots opens the list of problems; on touch it closed again at once.
- Safe areas (notch, home indicator) are respected.

## Not in this change

- Phones held sideways are wider than 760 px and still get the desktop layout.
- Double-tap and two-finger gestures, PWA.

## Impact

- `src/ui/MenuSheet.tsx`, `src/ui/Hero.tsx`, `src/App.tsx`, `src/ui/StatusStrip.tsx`, `src/index.css`, `index.html`. Desktop is unchanged.
