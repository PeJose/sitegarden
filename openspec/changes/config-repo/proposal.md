# Proposal

## Why

The real map's config should live in a private repo of the owner: reviewed as a pull request, applied on merge. `sg` could not do that. It knows what a file is based on from a local state file, which a fresh checkout does not have, so in CI it always answered "drift".

## What Changes

- `sg plan` and `sg apply` take `--base FILE`: the config as it was before the change.
- A template for the private repo with three workflows: Plan, Apply, Bring home.
- A starter config, `sg` on the server with the server's own token, and a backup by hand.

## Decisions

- **Text against text.** The server may have the text of before or the new one; then its rev is the base. Anything else was changed elsewhere and is refused. The server's own check of the rev stays, so a change between looking and applying is refused too.
- **The base is the commit the server got last**, marked by the tag `applied`, not the commit before the push. The commit before is wrong when an apply failed, when GitHub dropped a waiting run for a newer one, and when a run is repeated. An older version from the history is no proof either: a switch turned back in the app gives exactly such a text.
- **An apply always takes the newest `main`.** So repeating an old run never takes the server back, and a run that was dropped is missed by nobody. Merge commits, squashes and several commits in one push make no difference.
- **Apply does not wait for the drawing** (`--no-wait`). What counts is that the config is stored; the tag moves right after. A small server draws for minutes, and a run that is cut off then would leave a server that the repo knows nothing of.
- **A comment on the pull request**, not only a red check: it is what a phone shows. It costs the right to write to pull requests.
- **A refused plan is a failed plan.** `sg plan` already ended with 1 for that; no flag needed. The rest of the plan is still shown, except for other plugins: these are not even loaded for a generated token.
- **Bring home is a pull request with exactly the server's text.** Once merged, whatever the method, the apply finds nothing to do. No merge of two changes is made by a machine.
- **What Apply will never bring there makes "Bring home" fail**, with what to do. It opens no pull request against `main` for that: nothing was changed on the server.
- **On the server the base is a file too.** `deploy/sg.sh` compares with what the file was made from, not with the last pull, so an old file is refused.
- **The published image, not a checkout.** It has `sg` and all it needs, so there is nothing to install. `sg-version` pins it in one place; Bring home follows the server's version, never downwards.
- **Workload identity federation** instead of an OAuth client: nothing to store, to leak or to renew. The subject is hard to guess since GitHub puts ids in it, so the first run prints it.
- **What needs the owner is not done through a pull request.** It is changed in the app or on the server and then brought home, so the CI token never has to be allowed more.
- **The backup is part of `update.sh`**, which already knew how to stop, pack, check and restore. Looking at a copy is a list of commands for another machine. Putting one back is `update.sh restore`, which backs up what is there first.

## Not in this change

An action in the public repo that talks to a server. Deleting old backups. Read-only API tokens. The owner's own set-up and real projects.

## Impact

New: `deploy/config-repo/`, `deploy/sg.sh`, `deploy/starter.yaml`. Changed: `server/sg.ts`, `/api/plan` (a warning for a changed `auth:`), `deploy/update.sh`. No migration, no new setting.
