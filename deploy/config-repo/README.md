# The config of my sitegarden

`sitegarden.yaml` is the map: what is in `main` is what the server has. Keep this repo **private**: it names your projects, hosts and logins. Values of secrets never go in here, only their names.

| Workflow | When | What it does |
|---|---|---|
| Plan | a pull request changes the config | writes what merging would change as a comment. Red when it could not be applied |
| Apply | the config on `main` changes, or by hand | brings it to the server. Draws nothing itself: the map fills in on the server |
| Bring home | every night, or by hand | opens one pull request with what was changed in the app, or none |

## Every day

- **Add or change a project:** edit `sitegarden.yaml` on GitHub (also on the phone), "Create a new branch and start a pull request", wait for the comment, merge.
- **What needs the owner:** `auth:`, `plugins:` and what a node deploys (`deploy:`, or the repo of a node that has it). The token of this repo may not change them, so do not put them in a pull request. Switch plugins and choose deploy workflows in the app; `auth:` and other plugins are changed [on the server](https://github.com/PeJose/sitegarden#the-servers-own-token). Then run "Bring home", or wait for the night.
- **Plan or Apply says that something was changed in the app** (exit 3): run "Bring home", merge its pull request, then update your own (button "Update branch"). Nothing was overwritten.
- **Bring home says that `main` has changes the server never got:** somebody merged while the server had a change of its own. Merge it, then make your change anew.
- **A change that needs the owner was merged all the same**, or an old "Bring home" pull request after the app was set back: Apply refuses it, and everything merged after it waits too. "Bring home" then fails and says so. Take it out: open the merged pull request, "Revert", and merge that. Then change it in the app or on the server.
- **Apply says that the tag could not be moved:** the server has the config. Run Apply again before the next change.
- **Any other failed Apply** can simply be run again. A run always takes the newest `main`, also when it is an old one.
- The tag `applied` marks the commit the server got last. Leave it alone. Without it, Apply only goes on when the server has the very config of `main`; "Bring home" gets you there.

`sg-version` is the version of sitegarden the workflows use. It should be that of the server; "Bring home" puts it in its pull request after an update.

## Setting it up

Once, about 20 minutes. All of it works in the browser of a phone, except the first step, which is easier on a computer.

### 1. The repo

Make a new **private**, empty repo on GitHub, without a README. Then put these files in it, from any computer with git (or a GitHub Codespace of the new repo):

```sh
git clone https://github.com/OWNER/REPO.git my-map
cd my-map
curl -fsSL https://github.com/PeJose/sitegarden/archive/refs/tags/v1.13.0.tar.gz | tar -xz --strip-components=3 sitegarden-1.13.0/deploy/config-repo
git add -A
git commit -m "Start"
git push origin HEAD:main
```

On a phone alone: "Add file", "Create new file" for each of them; the name may hold folders, such as `.github/workflows/plan.yml`.

There is no `sitegarden.yaml` yet: "Bring home" brings it.

In the repo, Settings, Actions, General, "Workflow permissions": tick "Allow GitHub Actions to create and approve pull requests", Save. Leave the choice above it on read only.

### 2. The token for sitegarden

In the app: Settings, Security, API tokens: name it `config-repo`, "Generate", copy it. In the repo: Settings, "Secrets and variables", Actions:

| Where | Name | Value |
|---|---|---|
| **Secrets** | `SITEGARDEN_TOKEN` | the token, `sg_...` |
| Variables | `SITEGARDEN_SERVER` | `https://sitegarden.YOUR-TAILNET.ts.net` |

It is the only secret here. Never use the server's own token (`SITEGARDEN_API_TOKEN`) for this.

### 3. What the workflows may reach in your tailnet

In the Tailscale admin console, Access controls. Add the tag, and one rule that lets it reach only the HTTPS port of sitegarden:

```jsonc
{
  "tagOwners": {
    "tag:ci": ["autogroup:admin"],
  },
  "hosts": {
    "sitegarden": "100.64.0.10", // the address of the machine "sitegarden", from the Machines page
  },
  "grants": [
    // Your own devices, as before. NOT "src": ["*"]: that would be the workflows too.
    { "src": ["autogroup:member"], "dst": ["*"], "ip": ["*"] },
    { "src": ["tag:ci"], "dst": ["sitegarden"], "ip": ["tcp:443"] },
  ],
  "tests": [
    { "src": "tag:ci", "accept": ["sitegarden:443"], "deny": ["sitegarden:22", "sitegarden:8787"] },
  ],
}
```

Add to what you have, do not replace it. A new tailnet has one rule with `"src": ["*"]` (under `grants` or `acls`), which lets everything reach everything: change its `src` to `autogroup:member`. That means devices of people; if you have other **tagged** machines that must reach something, they need a rule of their own then. With `"src": ["*"]` left in, the rule for `tag:ci` limits nothing, and the test above refuses to save.

### 4. The way into the tailnet

No key is stored: GitHub vouches for the run, and Tailscale believes it only for this repo.

1. In the repo: Actions, "Bring home", "Run workflow". It fails, and its summary shows the **subject**, such as `repo:acme@123/map@456:*`.
2. In the Tailscale admin console: Settings, Trust credentials, new credential, OpenID Connect: issuer GitHub, the subject from above, scope **Auth Keys: write** with the tag `tag:ci`, nothing else.
3. It shows a client ID and an audience. They are not secret. In the repo, "Secrets and variables", Actions, **Variables**: `TS_CLIENT_ID` and `TS_AUDIENCE`.

A run then joins as a device of its own, tagged `tag:ci`, and is gone from the tailnet when it ends. (If you must use an OAuth client instead: put its secret under Secrets as `TS_OAUTH_SECRET`, and in the three workflows replace the line `audience:` by `oauth-secret: ${{ secrets.TS_OAUTH_SECRET }}`. That one never expires.)

### 5. The first run

1. Actions, "Bring home", "Run workflow". It opens a pull request with the config the server has. Merge it.
2. "Apply" starts by itself and says "no changes": both have the same now.
3. Change something small in `sitegarden.yaml`, such as a `notes:`, with a pull request, and look for the comment.

## Who can do what

Whoever can push to this repo, on any branch, can use its token, also to apply: a workflow on a branch gets the same secret. So give nobody write access who may not change the map. The token cannot start deploys or updates, change who may sign in, load plugins, or make other tokens. Revoke it in the app: Settings, Security. Pull requests from forks get nothing.
