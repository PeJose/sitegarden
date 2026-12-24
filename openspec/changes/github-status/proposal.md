# Proposal

## Why

A repo on the map is only a set of links. Whether its last push passed CI, what is running and which pull requests wait to ship is a trip to GitHub away (plan M3 item 1).

## What Changes

- A new plugin, `plugins/github`, watches every `repo` node: CI on the default branch, recent runs, latest commits and open pull requests, shown in the node details. Read only.
- It is off until it is in the config's `plugins:`. Settings has a switch for it, so nobody has to edit YAML on a server.
- It works without a token for public repos. The secret `GITHUB_READ` adds private ones and a much larger request limit.
- Plugin API 1.4 and web SDK 1.1: what a check needs to show more than a status (see Decisions).

## The rule for the status

- **Which runs count:** runs on the default branch started by a push, a schedule, by hand or by another workflow. Pull request runs do not count, not even those of a fork whose branch has the same name, nor do Dependabot's own update jobs.
- **Per workflow, the newest run with a verdict:** success or neutral is a pass; failure, timed out and startup failure are a failure. Cancelled, skipped, stale and waiting runs say nothing, so the run before them counts.
- **A failure stands** until a newer run of that workflow passes, also while a run or a re-run is in progress and when newer runs of other workflows push it off the list. It is dropped when the workflow is disabled or deleted, or its run is; a failure that left the list is looked up by its run once an hour.
- **The list has an end.** The first look asks for 100 runs, later ones for 20, and for 100 once more when those do not reach the last run seen. While there are runs that were never seen, nothing is called "passed" or "no CI runs".
- Any failing workflow: `degraded`. Never `down`, which is for outages and reaches the phone. Otherwise `ok`, also for a repo without CI. Never `working`: a test run is not a deploy.
- **Trouble with GitHub** (network, 5xx, rate limit, an answer that makes no sense) leaves status and data as they were, with their age. After a day without an answer the status is `unknown`.
- **Trouble with access** (token refused or without permission, repo not found) is `unknown` with the reason in plain words. A renamed repo keeps working and the details name the new one.

## Decisions

- **The check attaches itself to repo nodes** (`when` on a check) instead of asking for a `checks:` entry per node. The repo comes from `repo:`, or from the node's GitHub links when they all lead to one repo, so an existing map needs no edit.
- **One queue and one budget for all repos.** Requests go out one at a time, as GitHub asks, and the check is `serial`: it takes at most one of the scheduler's four places, so slow GitHub does not delay the checks of sites. A look costs three requests (runs, commits, pull requests); the repo itself is asked about once a day and the list of workflows only while one fails. With a token each repo is looked at every 2 minutes and unchanged answers are free; without one every 10 minutes, less often from 2 repos on. The last tenth of the limit (10 requests without a token) is left for "Check now".
- **REST, not GraphQL,** which has no access without a token and no conditional requests.
- **Only changes are written to the history.** An answer that says the same moves the time of the last result and nothing else. Open pages are told with `check.same`, which has no id and is not stored.
- **Details are asked for by the open card,** not sent with every status, so the map stays as light as it was.
- **No address from GitHub is used.** Links are built from the repo name, run id, commit hash and pull request number, each checked by its form.
- **The web part of every bundled plugin is in the image.** It registers only when the server has the plugin loaded. Before, the image knew only the plugins of the sample config, so turning one on would have meant building an image.

## Not in this change

- Deploy, re-run and cancel (1.7.0). Runs carry their id for them.
- Webhooks (M6), GitHub Enterprise, a list of deploys across repos, token expiry reminders (M5).

## Impact

- New: `plugins/github`. Changed: check scheduler, SDK, `/api/status` (`words`), new `GET /api/details/:check` and `PUT /api/plugins/:id`, Settings, node details. No database migration.
