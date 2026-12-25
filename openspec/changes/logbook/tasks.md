# Tasks

- [x] 1.1 Indexes, merged paging and rights. Verify: unit tests (equal times, filters, tokens, read-only), `EXPLAIN QUERY PLAN` and timings on a year of data (`perf/results.md`).
- [x] 1.2 From 1.9.0 and back on one database. Verify: unit test, and both servers in turn on the same data.
- [x] 1.3 Deploys kept by the GitHub plugin. Verify: unit tests, among them that no request is added; e2e with a made-up GitHub.
- [x] 1.4 The lists, their filter and the command bar. Verify: unit tests for grouping and joining; e2e on a desktop, at 390, 320 and 844 px and in the plain view.
- [x] 1.5 Live entries wait behind a button; nothing is asked for on a timer. Verify: e2e.
- [x] 1.6 Self-monitoring and its two notifications. Verify: unit tests for thresholds and the rate; e2e for the sign.
- [x] 1.7 Docs, changelog, version 1.10.0.
- [x] 1.10 A full disk, a paused machine, a slow service, an update that cannot load the config. Verify: unit tests with a database that takes nothing, `update.sh` with a made-up docker, once on a full tmpfs.
- [ ] 1.8 On the owner's server and phone: real deploys, and how the thresholds hold on 1 GB.
- [ ] 1.9 With a real screen reader.
