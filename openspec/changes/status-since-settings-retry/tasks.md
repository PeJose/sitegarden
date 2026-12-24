# Tasks

- [x] 1.1 Store status changes and the announced status of each node, with a migration from history and archive. Verify: `server/core/db.test.ts`, and a timed run on a database with over a million results.
- [x] 1.2 True start of a status across restarts, several checks and config changes. Verify: `server/core/scheduler.test.ts`, `server/app.test.ts`.
- [x] 1.3 Settings, tokens and update status retry, then offer "Try again". Verify: `src/lib/load.test.ts`, e2e with failing and hung requests.
- [x] 1.4 A page opened while the server starts gets its statuses. Verify: `server/app.test.ts`, `src/live/store.test.ts`, e2e.
- [ ] 1.5 Check on the server after the update: times on the map against the known start of a status.
