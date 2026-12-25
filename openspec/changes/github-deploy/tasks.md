# Tasks

- [x] 1.1 Plugin API 1.5: actions, flows, `soon`, `serial`, requests without redirects. Verify: scheduler, host and http tests.
- [x] 1.2 Audit log (migration 9) and read-only mode, refused by default. Verify: every route in `server/actions.test.ts`; the file opened by the version before and again by this one.
- [x] 1.3 Deploy, re-run, cancel, following. Verify: unit tests with a fake GitHub on a fake clock: forged run ids, double starts, lost answers, restart in the middle, 401/403/404/422/5xx, one token per direction.
- [x] 1.4 Choosing the workflow. Verify: the node's `deploy:` after it, refusals for tokens and for anything not offered.
- [x] 1.5 Flows on the map, held "down" messages. Verify: store, flow and alert tests.
- [x] 1.6 Deploy section on repo and site, "Who did what" in Settings. Verify: rendering of hostile text; e2e against a local fake by thumb and by keyboard, 320 to 844 px, day and night.
- [x] 1.7 README with the owner's steps, docs, changelog, version 1.7.0.
- [x] 1.8 After the review: compared targets, limits for generated tokens, flows after a config change, held outages, a clock set back. Verify: `server/actions.test.ts`, `deploy.test.ts`, `alerts.test.ts`, `sg.test.ts`, e2e.
- [ ] 1.9 On the owner's server: a real token with Actions: write on one repo, one deploy started, followed and one cancelled, and the run id in GitHub's answer.
