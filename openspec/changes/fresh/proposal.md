# Proposal

## Why

The installed app stayed on an old version: nothing compared the page with the server, and on a slow line a reload got the saved old page again. Settings showed what was true when it was opened. And a press on "Check for updates" waited for GitHub.

## What Changes

- The page finds out about another version and loads it, by itself when nothing can be lost.
- Settings reads itself again on return, on reconnect, with a button and with a pull.
- The server may look things up at its own pace; a person waits only a few seconds and is told how old the page is.

## Decisions

- **The files decide, not the number.** The version of the server only starts the search. Loading again helps only when the server gives a page with other files, so a proxy that keeps the old page causes no loop. On top, a tab loads itself at most once for each version.
- **Saved first, loaded then.** The worker answers the request for the new page when it is saved with its files, so the load works on any line.
- **By itself only unseen, or at once after coming back.** Fifteen seconds and no touch: after that somebody reads, and gets a line.
- **An update under way ends first**, as the server may still go back.
- **What was open is kept for one load** in the tab's own storage (node and list), as the address does not hold it. The token never is.
- **Four seconds without an answer are told, but the request goes on**: on a slow line it may be the one that gets through. An older answer never replaces a newer one.
- **A pull of our own**, as an installed app on iOS has none and the browser's one would reload the page. The sign follows the finger, the page does not move.
- **GitHub gets one second when Settings opens and three after a press**, then the check goes on without anybody waiting. The push service gets three.

## Not in this change

A page that loads itself while somebody reads. Refreshing the lists by a pull: they have their own news. Shorter limits for deploys, where a lost answer matters.

## Impact

New: `src/version.ts`, `src/ui/NewVersion.tsx`, `src/settings/{refresh,pull}.ts`, `server/soon.ts`. Changed: `public/sw.js`, `src/lib/load.ts`, `src/settings/*`, `src/select.ts`, `server/update.ts`, `server/push.ts`. `/api/update` says `checking`; `/api/update/check` and `/api/push/:id/test` may say `pending`. No migration, no new setting.
