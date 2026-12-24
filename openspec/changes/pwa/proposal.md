# Proposal

## Why

The phone is where the map gets opened most, but it opens as a browser tab and shows nothing useful without a network (plan M2 item 3). The service worker caches the map, yet offline the page was only found under the exact address visited before, extension settings were lost, and every status turned unknown under a headline saying all is well. Its cache also never shrank.

## What Changes

- A web app manifest and PNG icons, so the map can be added to the home screen and opens without browser bars. The manifest and icons are readable without signing in; nothing else new is.
- With no network the last map opens at any app address, with the last known statuses. They are dimmed, and a line says "Offline, last seen ... ago".
- An open page notices a lost connection, and catches up by itself when it returns. An ended session says "Not signed in" instead of showing old statuses as current.
- The service worker keeps one map and the app version that goes with it, and drops the rest. A new version or map replaces the saved one only once its files are saved too.
- A page that is not the app (sign-in, a redirect, an error) is never saved.

## Not in this change

- Web push (next), a custom install prompt, downloading map tiles nobody has looked at.

## Impact

- `public/` (`manifest.webmanifest`, icons, `sw.js`), `scripts/icons.ts`, `index.html`, `server/auth.ts`, `src/world.ts`, `src/live/store.ts`, `src/pwa.ts`, `src/summary.ts`, `src/ui/`. No new dependency.
- The worker keeps the cache name of the first one, so an installed copy keeps its map through the upgrade.
