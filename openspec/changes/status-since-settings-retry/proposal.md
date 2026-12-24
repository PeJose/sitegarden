# Proposal

## Why

- The server worked out when a node's status began from the last 500 results. A site checked every minute that has been down for three days looked as if it went down about 8 hours ago, and a restart announced every status as new, so open pages started counting from zero.
- Settings showed "Loading…" forever when its first request failed or hung, which happens when the server is restarting or busy.

## What Changes

- Every status change of a check is stored in its own small table, filled once from the existing history and archive. The start of a node's status is found by undoing changes, newest first, until the status was a different one, counting only the checks the config runs now.
- The status last announced for each node is stored too, so a restart neither announces an unchanged status again nor moves its start. `node.status` events carry `since`.
- Database triggers record the changes, so they are not lost while an older version runs on the same file after a downgrade.
- `/api/status` answers 503 until the config is loaded, and a page without statuses asks again (after 1 second, then up to every 15) until it has them.
- When a config change alters which checks count and with them the status, `node.status` is sent at once instead of after the next result.
- Settings, the list of tokens and the update status give up on a request after 10 seconds, try twice more (after 1 and 3 seconds), then show a message with a "Try again" button.

## Not in this change

- Compacting the archived history. The table of status changes is not pruned: it grows only when a check changes status.
- Retrying anything that changes data (generating or revoking a token, asking for an update).

## Impact

- `server/core/db.ts` (`user_version` 7), `server/core/scheduler.ts`, `server/app.ts`, `src/live/store.ts`, `src/lib/load.ts`, `src/settings/`. The first start after the update reads all stored history once.
