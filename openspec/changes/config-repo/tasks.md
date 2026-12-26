# Tasks

- [x] 1.1 `sg --base`: before, already there, changed in the app, changed while applying, first run, comment only. Verify: unit tests.
- [x] 1.2 Plan says what needs the owner and what a change of `auth:` means. Verify: unit tests.
- [x] 1.3 The template. Verify: actionlint; the shell steps against a server in Docker and a stand-in for GitHub: first run, node added, repeated run, squash and merge commit, a run left out, `auth:` and `plugins:`, a wrong config, a change in the app with and without `main` ahead, with an open pull request from before, and a merged change that needs the owner.
- [x] 1.4 The starter config in place of the sample. Verify: unit test of the layout; applied with `deploy/sg.sh` to a server with the drawn sample map, an open alert and a device.
- [x] 1.5 Backup, looking at it, putting it back. Verify: unit tests with failures and Ctrl-C during a slow stop; done in Docker, also with Ctrl-C, a closed terminal, a stop that fails, a restore that is cut off or killed, and an empty volume; an update and its way back likewise.
- [ ] 1.6 The owner's repo, token, tailnet policy and federated identity; the first real run on GitHub.
- [ ] 1.7 The owner's backup and its restore on another machine.
- [ ] 1.8 The real projects on the owner's server.
