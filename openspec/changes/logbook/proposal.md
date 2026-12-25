# Proposal

## Why

The map shows now. It does not say what was deployed last week, what happened during the night, or that sitegarden itself runs out of disk space (plan M3 item 5).

## What Changes

- Deploys: a list of the deploys of all repos.
- Activity: one time line of status changes, deploys, what people did, config revisions and app updates.
- A text filter for every list, sorting for services and checks, every list in the command bar and in the plain view.
- Self-monitoring: the watchtower has a sign and says why; a notification when the checks stopped or the disk is nearly full.
- "Who did what" in Settings shows the last three and leads to Activity.
- Plugin API 1.8 (`CheckDef.deploys`, `ctx.registerSource`), web SDK 1.4 (`ListSheet`).

## Decisions

- **Deploys come from what the GitHub plugin reads anyway.** The last 50 runs of each followed workflow are kept in its key-value table, so nothing more is asked of GitHub, the list is bounded, and it is the same after a restart.
- **Activity has no table of its own.** Everything is already in `events`, `archive_events` and `audit`; a second copy would have to be kept in step and pruned. The server merges them for each page.
- **A cursor is a time and a row**, so entries with the same time are neither lost nor shown twice, and new ones do not shift the older pages.
- **Four partial indexes, only over the five kinds of events that are listed.** Without them "only config" read through all check results (110 ms on a year of data, now under 1 ms). Migration 10 only adds indexes, so 1.9.0 runs on the same file. The audit log has at most 2500 rows and needs none.
- **Only trouble and what ended it.** A node that starts or stops deploying is told by the deploy; a node that was new and is fine is no news.
- **Grouping is done on the page**, over what it has loaded: four or more changes of one node with at most an hour between them are one line. The server stays simple and the cursor exact, and an older page makes the group longer.
- **One line for one thing.** A deploy to two sites, and an action together with the config revision it made, are one line each.
- **New entries wait behind a button.** Events the page gets anyway say that there is something new; it is read once, not on a timer. A list that moves under the finger opens the wrong node.
- **What people did reaches an open list with the next event** or when it is opened again: a signal of its own would tell API tokens that somebody did something.
- **A text filter works on what is loaded, and the list says so**; kinds and nodes are filtered on the server, where there is an index for them.
- **The server looks at itself once a minute and stores no measurements.** 0.04 ms of CPU each time. Sizes of the map files are counted when somebody opens the watchtower, at most every ten minutes.
- **Few and plain thresholds**, each with its reason next to it in `server/health.ts`: late is more than the shortest check interval, low is where an update no longer fits, short breaks are not shown.
- **The sign is still**, it differs in shape and is part of the button's name, and never changes how many nodes grow well: sitegarden is not one of them.
- **`/api/health` stays 200 without a config** and says `map: false`: a failing answer would make a wrong config look like a broken version. The updater compares with what the version before said, so a mistake that was there already never takes an update back.
- **Two notifications, no more**: checks stopped, disk nearly full. Once a day for each, also over a restart. The rest can wait until somebody opens the map.
- **Nothing for a dead server.** It cannot report itself; the README says what can.

## Old and new together

An old page ignores `server.health` and has no lists. A new page with an older server says that the list could not be loaded and shows no sign. 1.9.0 runs on the database of 1.10.0 and back.

## Not in this change

Column picker and CSV export, uptime and incidents (M5), a backup made by sitegarden, a switch for any of this in Settings (1.11.0).

## Impact

New: `server/{health,core/activity}.ts`, `src/{activity,lists}.ts`, `src/ui/{ListSheet,Deploys,Activity}.tsx`, `/api/{deploys,activity,server}`. Changed: `server/core/{db,scheduler,events,sdk,plugins}.ts`, `server/{app,push,update}.ts`, the GitHub and essentials plugins, both views, the command bar, the watchtower, Settings, styles.
