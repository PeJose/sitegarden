# Proposal

## Why

The map shows that a deploy is needed, or that one failed, and then sends you to GitHub to do something about it (plan M3 item 2). Starting one is also the first thing the map does to the outside world, so the audit log and read-only mode (item 5) come with it.

## What Changes

- The details of a repo node, and of the site it deploys to, start the deploy workflow, run the failed jobs of the last deploy again, cancel a running one, and follow that exact run to its end.
- A second secret, `GITHUB_DEPLOY` (fine-grained, only Actions: write). Without it, or without `deploy:` on the node, nothing can be started and the card says why.
- `deploy:` can be set from the node details: a signed-in person picks one of the repo's workflows that can be started by hand.
- An audit log of everything that changes something, in SQLite, with the latest entries in Settings.
- `SITEGARDEN_READ_ONLY=1` refuses all of it on the server.
- Plugin API 1.5 and web SDK 1.2: actions, flows, a check that asks to run again soon.

## Decisions

- **What a run id may be.** Runs are only known from the list of runs of the pinned workflow on the pinned branch, which the server reads itself, without runs of forks. An id from the browser must be in that list. Cancel: it must be running. Re-run: it must be the newest run and have failed, so that an old commit never lands on top of a newer one.
- **One at a time.** Per repo, workflow and branch there is one start at a time: not while one is on its way or a run is in progress, not within a minute of the last, not more than ten an hour. The intent is stored before the request leaves, so neither a second tap, a second browser nor a restart can send it twice.
- **The run id.** GitHub answers with it when asked to (`return_run_details`, since February 2026). When it does not, the run is the only one started by hand that is newer than those seen just before, looked for after 45 seconds. Two of them: the card says so and claims neither.
- **A lost answer** (timeout, broken connection, 5xx, a server that stopped meanwhile) is never sent again. The card says that it is not known; the server looks. One new run: it is followed and called "most likely" this one. None in 3 minutes: the card says that it did not start and the button is back.
- **Redirects are not followed when writing.** A renamed repo has to be renamed in the config first.
- **The `deploy` check** is its own check on repo nodes with `deploy:`. It is `working` while a deploy runs, `degraded` ("Deploy failed") after a failed one, never `down`. That workflow then no longer counts for "CI failing", so one failure is told once.
- **The site** is shown as deploying by the map (a flow on the `deploy` edge), over a healthy status only. Its own status stays what its checks say. A failing check during a deploy sends "down" only when it still fails once the deploy is over, or 15 minutes after the site failed, however many deploys follow each other. When the deploy ends, the site is checked at once.
- **Another workflow or branch while one runs.** What is on its way belongs to the old one: it ends on the map and the site is checked. Put back, it is shown again.
- **A clock that was set back** neither locks the button nor hides an outage: stored times that lie ahead count as now.
- **Pace.** While a deploy runs its list is read every 15 seconds (3 minutes without a token), more slowly the longer it takes, through the same queue and limit as the rest. Unchanged answers are free with a token.
- **One place in the scheduler.** Everything that waits for GitHub stands in one line and takes one of the four places among the running checks, so following a deploy never holds up the outage checks.
- **`deploy:` is set in the node details,** because that is where its absence is noticed, and there is nothing to type: the server lists the workflows, reads which of them can be started by hand, and pins the choice to the default branch. It becomes a config revision like the other edits made in the app. Other branches: `sg apply`. No API token can do it in the app; in a config the server's own token can, a generated one cannot.
- **`deploy:` belongs to `essentials`,** so a config that has it stays valid when the GitHub plugin is turned off.
- **Actions are refused by default.** Every request that is not a read and not on a short list of harmless ones is recorded and, in read-only mode, refused. A route added later is covered without anyone thinking of it.
- **Refused attempts cannot push the rest out of the log:** the same one again within an hour raises a counter, and they have their own limit (500 of 2500 entries).

## What counts as an action

Refused in read-only mode: deploy, re-run, cancel, choosing the deploy workflow, updates (also automatic ones), config changes (apply, plugins, estates, uploads for them), API tokens. Still works: viewing, "Check now", checking for updates, planning a config change, notifications of one's own device, signing in and out.

## Threats

| Threat | What stops it |
|---|---|
| A stolen or generated API token starts deploys | Generated tokens get 403 on every action, and a config from them that changes `auth:`, `plugins:`, or the `deploy:` or repo of a node with one is refused; the server's own token may deploy and apply such a config, but not choose the workflow in the app |
| The config changes while the question is open | The question keeps its words and sends them along; the server compares them with the config and answers 409 |
| Another website makes the browser send a request (Tailscale mode has no cookie to protect it) | JSON only, and requests a browser marks as coming from another site are refused, also for the older routes |
| The browser names another repo, workflow, branch or input | It cannot: a request has a node id, maybe a run id, and what the question named, which is only compared; anything else is a 400 |
| A forged run id, or one of another repo or workflow | It must be in the server's own list, see above |
| Two starts for one wish | One at a time, stored before sending, no retry of any writing request |
| Following somebody else's run | GitHub's id, or a rule that prefers "not found" |
| The write token leaks | It goes to api.github.com only, in one function that only knows three POST paths, not across redirects; redacted in answers, events, logs and the audit log |
| The tokens are mixed up | Reading and writing are separate functions, each with one token |
| Hostile text from GitHub | One line, cut, shown as text; links are built from checked parts |
| A refused attempt nobody sees, or one that floods the log | Recorded; counted and limited apart |
| The GitHub limit is used up by following | Same budget as the rest; the last tenth is kept for what a person asks |
| Demo mode touches a real repo | The server refuses every action while the mock plugin is loaded |

## Not in this change

Inputs, other branches from the app, approving a waiting deploy, webhooks, the animation of flows (1.8.0), the Activity list (1.10.0), re-running workflows other than the deploy.

## Impact

New: `plugins/github/deploy.ts`, `server/core/{audit,flows}.ts`. Changed: SDK, plugin host, scheduler, alerts, `server/app.ts`, node details, Settings. New: `POST /api/actions/:id`, `GET /api/audit`. Migration 9 adds the table `audit`; 1.6.0 runs on the file unchanged, but does not accept a config with `deploy:` and then shows no statuses (see the changelog).
