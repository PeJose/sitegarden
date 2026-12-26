# sitegarden

A self-hosted map of everything you run: repositories, CMS studios, hosts and sites, drawn as a hand-painted garden. Each project is a plot; each repo, studio or site is a building on it. You see what connects to what, whether it is up, and what is moving right now, and every link and action is one click away.

> **Status: 1.0, the first milestone (Seed).** The map shows real check results from the server, runs in Docker behind Tailscale with auth, and is updated with `sg deploy` (the sample config runs a `mock` plugin so it looks alive). Repos can show their CI, runs and pull requests ([GitHub status](#github-status)) and be deployed ([Deploy from the map](#deploy-from-the-map)); what comes next is in the [Roadmap](#roadmap); breaking config changes are listed in the [changelog](CHANGELOG.md).

## Why

Homelab mappers think in servers and racks, link dashboards are tiles, and uptime tools are lists of checks with no picture of how things connect. sitegarden is for the small-but-growing set of websites, CMSes and repos one person or a small team looks after: a graph with links, live status and actions, that is pleasant to leave open.

## Features

- **Garden map.** Projects are laid out as plots with streets, buildings and paths, generated from a seed so the layout is stable. Light and night themes, plus a plain list view ("Boring") with the same data.
- **Status at a glance.** Every status has a colour, a shape and a label; nothing relies on colour alone.
- **Find and do from the keyboard.** `Ctrl+K`, `⌘K` or `/` opens a command bar that finds nodes, links and actions, arrow keys walk over the map, and `?` lists the keys. On a phone the command bar is in the menu.
- **GitHub status.** A repo shows whether its CI passes, its recent runs, the latest commits and the pull requests waiting to ship. Read only, off until you turn it on.
- **Deploy from the map.** Start a repo's deploy workflow, run its failed jobs again or cancel it, and follow that run to its end. Every action is written down.
- **Deploys and Activity.** A list of the deploys of all repos, and one time line of what happened: outages, deploys, who did what, config revisions. Every list has a filter. Deploys follows the latest runs of each workflow: running a very old one again on GitHub does not bring it back, and after a repo is renamed its list begins anew.
- **Rendered on the server.** The map is rendered once into content-addressed image tiles; the browser only downloads them. Unchanged config renders nothing.
- **Config in git.** One `sitegarden.yaml` describes your projects. `plan` shows what would change on the server, `apply` stores it as the next revision and renders it.

## Quick start

Requirements: Node.js 22+ and pnpm.

```sh
git clone https://github.com/PeJose/sitegarden.git
cd sitegarden
pnpm install
pnpm dev
```

Open http://localhost:5173. The API runs on port 8787 and renders the map on first start, which takes a while on the first run and is cached afterwards.

## Configuration

Projects live in `sitegarden.yaml` (override with `SITEGARDEN_CONFIG`). The file is a graph: groups (one per project), nodes (one per repo, studio or site) and edges between nodes of the same group. Plugins add node types and fields; `essentials` ships the five basic types and a Checks tab in the hero menu. A plugin can also ship a web part (manifest `web`), compiled into the web build at build time from the config's `plugins:` and shown only while the server has the plugin loaded (see [docs/plugins.md](docs/plugins.md)).

```yaml
# yaml-language-server: $schema=./schema.json
world:
  seed: garden-58
plugins:
  - ./plugins/essentials
groups:
  - id: fernhill
    label: fernhill
nodes:
  - id: fernhill-repo
    type: repo            # repo | cms | site | job | db
    group: fernhill
    name: acme/fernhill
    host: GitHub
    repo: acme/fernhill   # shorthand: Actions, Settings, Secrets, Pull requests and Issues links
edges: []
extensions: {}            # e.g. layer:garden:labels: { disabled: true }
```

A mistake (unknown field, missing node, bad type) is reported with its line number, and the server keeps its last good config. The old `estates:` shape is no longer read, see the [changelog](CHANGELOG.md).

The server's applied config is the state, stored as numbered revisions. The file is only imported once, as rev 1, when the server starts with an empty store; after that the server ignores it. Change the config through the CLI (or the GUI, which makes revisions too):

```sh
pnpm sg pull    # first time: record the server's rev (and write its config to the file)
pnpm sg plan    # validate the local file on the server: errors with lines, or what changes and what renders
pnpm sg apply   # the same plan, asks for confirmation (--yes skips), stores the next rev and waits for the release
pnpm sg pull    # bring server-side (GUI) edits home
pnpm sg arrange # a map from before 1.12: lay it out around the watchtower (--undo takes it back); draws the whole map again
pnpm sg schema  # write schema.json (git-ignored) for editor completion and validation
```

`--server URL` (or `SITEGARDEN_SERVER`, default `http://localhost:8787`) picks the server. `plan` and `apply` refuse when the server has a newer rev than the one you last pulled or applied (exit code 3); `pull` refuses to overwrite local edits that were never applied unless `--force`. `apply --local-render` renders the missing tiles on your machine and uploads them, so the server renders nothing (both need the same renderer version). `--no-wait` returns once the rev is stored. The last pulled or applied rev is kept in `.sitegarden/state.json` next to the config (git-ignored).

`--base FILE` is for a checkout without that state, such as CI: the config as it was before the change. `plan` and `apply` go on when the server has that text, or already the new one. Otherwise something was changed on the server, for example in the app, and they stop with exit code 3 and change nothing. `sg plan` ends with exit code 1 when the config is wrong, or when applying it would be refused for the token that asks.

### Shorthands and checks

A plugin can register a short field on a node type that expands into links when the config loads. `essentials` has `repo: owner/name` on `repo` nodes (GitHub: Actions, Settings, Secrets, Pull requests, Issues), `sanity: <projectId>` and optional `studio: <name>` on `cms` nodes (Sanity manage, API, Webhooks, Studio) and `url:` on `site` nodes (a link labelled with the host). Generated links come first; an explicit `links:` entry with the same label replaces the generated one. The stored YAML is untouched.

Nodes can have `checks:`, run on their own `every` (default `5m`). `essentials` provides the `http` check:

```yaml
  - id: fernhill-site
    type: site
    group: fernhill
    url: https://fernhill.example
    checks:
      - type: http              # url defaults to the node's url
        every: 5m
        expect_status: 200      # a number or a list; default any 2xx
        expect_text: Fernhill   # case-sensitive; catches "200 but broken"
        timeout: 10s
        alert_after: 2          # degraded until it failed twice in a row, then down
        allow_private: false    # true to reach a private or loopback address
```

A failing check is `degraded` until it has failed `alert_after` times in a row (default 1), then `down`; one success is `ok` again. The detail says what happened: `200 in 182 ms`, `expected 200, got 503 (95 ms)`, `text "Fernhill" not found (200, 182 ms)`, or the request error, and the result carries the time as `ms` (a plugin's check returns `{ status, detail?, ms? }`). Requests go through `ctx.http`, so the address rules in the next section apply.

The map, popover, status strip, Inventory and Links show the server's statuses: `GET /api/status` once, then `node.status` and `check.result` events over SSE. "Check now" and "Check everything" run the checks immediately (`POST /api/refresh`). A node without checks shows as not checked. A deploy travels its path as a lantern, and the watchtower (sitegarden itself, tap it for the version, the uptime and how the server is) sends a dot to a node when its check ran; with "reduce motion" set on the device, paths glow instead.

### Mock plugin and demo mode

`plugins/mock` provides a `mock` check type that makes up statuses and response times from a node's `mock:` block (`initialStatus` for the first run, `baseMs` for the timing), with the occasional slow or broken site that recovers by itself. The sample config lists it and gives each mocked node `checks: [{ type: mock, every: 15s }]`. While it is loaded, the map also plays demo deploy and webhook flows, and the server refuses to start anything real. `SITEGARDEN_DEMO=1` loads it even when the config does not list it.

### GitHub status

`plugins/github` reads GitHub for every `repo` node: from its `repo: owner/name`, or else from its GitHub links when they all lead to one repo. A node with a `mock:` block gets made-up data. Nothing is sent to GitHub until the plugin is on.

- **CI failing** (degraded) means that on the default branch the newest finished run of some workflow failed. Cancelled and skipped runs do not count, nor do pull request runs, disabled workflows and Dependabot's own jobs. A run in progress does not hide the failure before it. It is never "down", so it sends no notification. A repo with more than 100 runs says "no failed run among the latest" instead of "passed", as an older failure may never have been seen.
- When GitHub cannot be reached or the request limit is used up, the last data stays with its age; after a day the status is "No news from GitHub". A refused token, a repo that is not found and a missing permission are explained in the node details.
- Without a token only public repos work, and GitHub allows 60 requests an hour from your server's address: one repo is looked at every 10 minutes, five about every half an hour. With a token it is every 2 minutes. "Check now" asks at once.

**Turn it on.** For public repos open Settings (the gear beside Refresh), Integrations, and switch on "GitHub status"; that is all. For private repos, first give the server a token:

1. On GitHub: your picture, Settings, Developer settings, Personal access tokens, Fine-grained tokens, "Generate new token". Choose the owner of the repos, an expiry date, "Only select repositories" with the repos on your map, and under Repository permissions **Read-only** for **Actions**, **Contents** and **Pull requests** (Metadata comes by itself). Nothing else. Copy the token.
2. On the server, over SSH, in the sitegarden folder. Run these one at a time. The second one waits: paste the token and press Enter. It is not shown and does not end up in the shell history:

   ```sh
   cd /opt/sitegarden && install -d -m 700 secrets
   ```

   ```sh
   read -rs T && (umask 077; printf %s "$T" > secrets/github_read); unset T
   ```

   ```sh
   chown 1000:1000 secrets/github_read && chmod 400 secrets/github_read   # the app runs as user 1000
   ```

3. Tell Docker about it in `docker-compose.override.yml`, which Compose reads next to `docker-compose.yml` and which updates leave alone. This writes the file; if you already have one, add these lines to it by hand:

   ```sh
   [ -e docker-compose.override.yml ] && echo "you already have one, edit it" || cat > docker-compose.override.yml <<'EOF'
   services:
     sitegarden:
       environment:
         GITHUB_READ_FILE: /run/secrets/github_read
       secrets: [github_read]
   secrets:
     github_read:
       file: ./secrets/github_read
   EOF
   ./deploy/update.sh recreate
   ```

   It restarts the app only, not Tailscale, and keeps its version. If it answers with a usage line, [get the scripts](#scripts-on-the-server) first. (`docker compose up -d` would take the image called `latest` here, which may be an older one.)

4. On the phone: Settings, Integrations, switch on "GitHub status". Below it stands "GITHUB_READ is set".

A new token goes into the same file (steps 2, then `docker compose restart sitegarden`). `GITHUB_READ` as a plain environment variable works too, but then `docker inspect` shows it. Instead of the switch you can add `./plugins/github` to `plugins:` in the config and run `sg apply`; the switch makes the same edit, so run `sg pull` afterwards if you keep the config in git.

### Deploy from the map

The details of a repo node, and of the site its `deploy` path leads to, can start one GitHub workflow of that repo, run the failed jobs of the last deploy again, and cancel a running one. The node names the workflow and the branch; the browser can choose neither when it starts a deploy. When they were changed while the question was open, nothing is started and you see the new ones.

- **It starts once.** One deploy at a time per repo, workflow and branch, at least a minute apart and at most ten an hour. When GitHub's answer gets lost, the server sends nothing again: it looks whether the deploy started and says what it found, or that it does not know.
- "Run failed jobs again" is offered only for the newest deploy, so an old version never lands on top of a newer one.
- A running deploy is looked at every 15 seconds at first (every 3 minutes without the read token), also when it was started on GitHub.
- **Who may:** people who are signed in, and `SITEGARDEN_API_TOKEN`. API tokens generated in Settings, Security may not, and they cannot get there through the config either, see [below](#run-it-on-a-server). Choosing the workflow needs a signed-in person. With `auth` off, everyone who can open the map may.

**Turn it on.** First turn on [GitHub status](#github-status). Then:

1. The workflow must be one that can be started by hand: its file has `workflow_dispatch:` under `on:`, and asks for no required inputs.
2. On GitHub make a **second** token, as before: your picture, Settings, Developer settings, Personal access tokens, Fine-grained tokens, "Generate new token". The owner of the repos, an expiry date, "Only select repositories" with only the repos you want to deploy from the map, and under Repository permissions **Read and write** for **Actions**. Nothing else (Metadata comes by itself). Copy it. This token can start any workflow in those repos, so do not give it more of them than you need.
3. On the server, over SSH. Run these one at a time. The second one waits: paste the token and press Enter. It is not shown:

   ```sh
   cd /opt/sitegarden && install -d -m 700 secrets
   ```

   ```sh
   read -rs T && (umask 077; printf %s "$T" > secrets/github_deploy); unset T
   ```

   ```sh
   chown 1000:1000 secrets/github_deploy && chmod 400 secrets/github_deploy
   ```

4. Look at `docker-compose.override.yml`. If it has only what "GitHub status" put there, this replaces it with both tokens (the old file is kept as `.bak`); otherwise add the three lines with `github_deploy` or `GITHUB_DEPLOY` by hand:

   ```sh
   cat docker-compose.override.yml
   ```

   ```sh
   cp docker-compose.override.yml docker-compose.override.yml.bak; cat > docker-compose.override.yml <<'EOF'
   services:
     sitegarden:
       environment:
         GITHUB_READ_FILE: /run/secrets/github_read
         GITHUB_DEPLOY_FILE: /run/secrets/github_deploy
       secrets: [github_read, github_deploy]
   secrets:
     github_read:
       file: ./secrets/github_read
     github_deploy:
       file: ./secrets/github_deploy
   EOF
   ./deploy/update.sh recreate   # restarts the app only, not Tailscale, and keeps its version
   ```

5. On the phone: tap the repo on the map, "Choose a workflow…", pick the one that deploys, "Use this one". It is started on the repo's default branch. The button "Deploy…" is there now, also on the site. Settings, Integrations shows "GITHUB_DEPLOY is set" and which repos have a workflow.

"Change" next to the workflow's name picks another one or turns it off. The choice is an edit of the config like any other made in the app, so run `sg pull` afterwards if you keep the config in git. In the file it looks like this, and there you can name another branch:

```yaml
  - id: fernhill-repo
    type: repo
    group: fernhill
    repo: acme/fernhill
    deploy: { kind: workflow_dispatch, workflow: deploy.yml, ref: main }
edges:
  - { from: fernhill-repo, to: fernhill-site, type: deploy }   # the site shows the deploy too
```

### Read-only mode

`SITEGARDEN_READ_ONLY=1` in the app's `environment:` makes the server refuse everything that changes something, whoever asks:

- Refused: deploys, re-runs and cancels, choosing a deploy workflow, updates of the app (automatic ones wait), changes to the config (`sg apply`, plugins, projects), arranging the map, and making or revoking API tokens.
- Still works: looking at everything, "Check now", checking for updates, `sg plan` and `sg pull`, signing in and out, and notifications on your own device.

Settings, Security says when the mode is on and shows the last actions; the Activity list has all of them under "Who did what", refused ones included.

### Secrets

Secrets are declared by name in the config; the values never are. The server reads each value from the environment variable `NAME`, or else from the file named by `NAME_FILE` (surrounding whitespace is trimmed), so Docker secrets work as they are. A declared secret with no value does not stop the server: `sg plan` and the log warn, and a request that needs it fails with "secret NAME is not set".

```yaml
secrets:
  GITHUB_READ: { expires: 2027-03-01 }
nodes:
  - { id: fernhill-repo, type: repo, group: fernhill, notes: "token ${secret:GITHUB_READ}" }   # an undeclared name is a config error with its line
```

```yaml
# docker-compose.yml
services:
  sitegarden:
    environment:
      GITHUB_READ_FILE: /run/secrets/github_read
    secrets: [github_read]
secrets:
  github_read:
    file: ./secrets/github_read
```

Plugins never see a value. A plugin makes requests only through `ctx.http(url, init)`, which replaces `${secret:NAME}` in the URL and header values at send time, and only for names in the plugin's manifest `permissions.secrets`. `permissions.network` lists the hosts it may call (`api.github.com`, `*.example.org`, or `*`). Requests to loopback, private, link-local, CGNAT and metadata addresses are refused after DNS resolution (every answer is checked, and the connection uses the checked address); `allowPrivate: true` on a request opts in for an internal service (cloud metadata addresses stay blocked). Redirects are followed at most 5 times, each hop re-checked, and `authorization` and secret headers are dropped when the origin (scheme, host or port) changes. Requests time out after 10 s and responses are capped at 5 MB. Secret values (and their base64 form) are replaced with `[secret:NAME]` in logs, events and check details.

```json
{ "sitegarden": { "id": "github", "apiVersion": "^1.2", "server": "./server.ts", "permissions": { "network": ["api.github.com"], "secrets": ["GITHUB_READ"] } } }
```

| Variable | Default | Purpose |
|---|---|---|
| `SITEGARDEN_CONFIG` | `sitegarden.yaml` | config file |
| `SITEGARDEN_DATA` | `.data` | rendered artifacts and releases |
| `PORT` | `8787` | API port |
| `HOST` | `127.0.0.1` | listen address |
| `SITEGARDEN_INSECURE` | unset | `1` allows a non-loopback `HOST` with auth off or in tailscale mode |
| `SITEGARDEN_WEB` | `dist` | built web app the server serves |
| `SITEGARDEN_DEMO` | unset | `1` loads the `mock` plugin (demo statuses and flows) |
| `SG_RENDER_WORKERS` | CPU cores − 2 | parallel render workers |
| `SITEGARDEN_VAPID_SUBJECT` | the project's URL | contact given to push services: an `https://` or `mailto:` address |
| `SITEGARDEN_READ_ONLY` | unset | `1` refuses everything that changes something, see [Read-only mode](#read-only-mode) |
| `SITEGARDEN_UPDATES` | on | `off`: Settings offers no updates, and the server never asks GitHub for new releases |

## Run it on a server

One `docker compose up`: the app and a Tailscale sidecar. Nothing is published on the host; the map is reachable at `https://sitegarden.<your-tailnet>.ts.net` from your tailnet devices only (`tailscale serve` with a MagicDNS certificate, `deploy/serve.json`).

```sh
export TS_AUTHKEY=tskey-auth-...   # a Tailscale auth key
docker compose up -d               # pulls the published image; --build builds it here instead
```

### On your phone

Add the map to the home screen: in Android Chrome, menu, "Add to Home screen", "Install"; in iOS Safari, Share, "Add to Home Screen". It needs HTTPS, which `tailscale serve` provides. With no network it opens the last map, marked as offline. That copy stays in the browser until you clear the site's data, also after the session ends.

### Notifications

Settings, Notifications has a switch that tells this device when something goes down and when it is back up. Turn it on once per device and press "Send a test". It needs HTTPS and a signed-in user; an iPhone needs iOS 16.4 and the app on the home screen first. The server needs outgoing HTTPS to the push service of the browser (Google, Apple, Mozilla or Microsoft).

- "Down" is sent when a check fails twice in a row; the second run comes 30 seconds after the first. `alert_after` counts before that. "Back up" is sent when no check of the node fails any more. Slow, paused and unknown are never sent, nor is a new node that never worked.
- Five or more outages within five minutes are one notification. When the server itself is offline, messages are tried again for about 13 minutes; a restart in that time drops the ones still waiting, but not the "back up" of an outage that goes on.
- The server makes its own keys and keeps them in its database. To bring your own, set the secrets `SITEGARDEN_VAPID_PUBLIC_KEY` and `SITEGARDEN_VAPID_PRIVATE_KEY` (or their `_FILE` forms; `npx web-push generate-vapid-keys` prints a pair). With new keys, each device subscribes again the next time the app is opened on it.
- Signing out does not turn notifications off; use the switch, or remove the device from another one. A login taken out of `auth.users` gets nothing more.

- You also get one when sitegarden can no longer do its job: the checks have stopped, or the disk is nearly full. At most once a day for each.

### When sitegarden itself has a problem

Once a minute the server looks at itself. When something is wrong the watchtower on the map takes its flag down and gets a sign, and its details say what; the plain view says it above the map. It never changes how many of your nodes are "growing well".

| What | When |
|---|---|
| Checks late | one waits more than 2 minutes for its turn |
| Checks stopped | none has begun for 10 minutes although some should have, or the config could not be loaded. This is the one you are notified of. A config without checks is fine |
| A slow service | checks that ask one service in turn, such as GitHub, are 10 minutes behind; the others are not affected |
| Disk | under 1 GB free (or 10 % of a small disk): an update may not fit. Under 200 MB (or 2 %): nearly full |
| Memory | under 64 MB free for 5 minutes. Needs to know the server's memory, see below |
| Database | old rows were not archived for 3 days |
| GitHub | unreachable, token refused or request limit reached, for 10 minutes |
| Plugins, notifications | a plugin did not load; the last notification to a device was not delivered; forgotten after a day without another failure |

The server's memory is read from two mounts in `docker-compose.yml`, `/proc/meminfo` and `/sys/fs/cgroup`, because on a small rented server (LXC) Docker shows that of the whole physical machine. Without them, a total of more than 4 times the size of the data disk is not believed and only what sitegarden itself uses is shown, with no warning about little memory. That also happens on an ordinary server with much memory and a small data disk, such as 64 GB and 10 GB: add the two lines there as well. An LXC without `lxcfs` still shows the memory of the physical machine, as `free` does there: sitegarden cannot know better.

The details also show the last backup, but only the ones the updater makes: sitegarden knows nothing of backups you make yourself.

**What this does not cover:** a server that is off, has no power or no network, or whose app does not start, cannot tell you anything, and neither can a map that nobody opens. A full disk may also keep the notification about it from being sent, which is why it comes early. With a full disk the app goes on and the open map shows what the checks find, but nothing is kept: a restart in that time forgets it and may tell you of an outage twice, and nothing can be changed. Once there is room it stores again by itself. If you need to know that the server is gone, let something outside of it ask for `/api/health` (it needs no login), for example a free uptime service or a second machine in your tailnet.

### Scripts on the server

An update of the app does not bring the scripts in `deploy/`. Get them once, in the sitegarden folder; Backup, The server's own token and Your own map need them. Update the app to 1.13.0 or newer first:

```sh
cd /opt/sitegarden
sudo git fetch origin
sudo git checkout origin/main -- deploy/update.sh deploy/sg.sh deploy/starter.yaml
```

If you installed the updater, run `sudo ./deploy/update.sh install` again: a shutdown of the server then waits for an update that is under way.

### Backup

```sh
sudo ./deploy/update.sh backup
```

It stops the app for about half a minute, packs everything it keeps (config revisions, devices, tokens, the log of actions, the drawn map), checks the file and starts the app again, also when something fails or you press Ctrl-C. Only when the script itself is killed (`kill -9`) or the server loses power in that half minute does the app stay stopped, also after a restart of the server. This starts it (after a backup, not after a restore that was cut off, see below):

```sh
sudo docker compose start sitegarden
```

The file is in `/var/backups/<folder name>`, readable by root only, and is never removed by itself. **It holds the keys for notifications and the hashes of your tokens**, so keep it like a password. Not in it: `secrets/`, `docker-compose.override.yml` and the Tailscale state.

**See that it works**, on another machine with Docker, never on the server. Copy the file there; `1.13.0` is the version in its name. The second command also takes the devices out of the copy, so that it sends nothing to your phone:

```sh
IMG=ghcr.io/pejose/sitegarden:1.13.0
docker run --rm -i --network none --user root -v sg-look:/data --entrypoint sh $IMG -c 'tar -C /data -xzpf -' < manual-1.13.0-*.tar.gz
docker run --rm --network none -v sg-look:/data $IMG node -e 'const {DatabaseSync}=require("node:sqlite"),d=new DatabaseSync("/data/sitegarden.db"),n=(t)=>d.prepare("SELECT count(*) n FROM "+t).get().n;console.log({revisions:n("config_revs"),devices:n("push_devices"),tokens:n("api_tokens"),actions:n("audit")});d.exec("DELETE FROM push_devices")'
HASH=$(printf look | docker run --rm -i $IMG node --import tsx server/sg.ts hash-password)
docker run --rm --name sg-look -p 127.0.0.1:8788:8787 -e HOST=0.0.0.0 -e SITEGARDEN_INSECURE=1 -e SITEGARDEN_READ_ONLY=1 -e SITEGARDEN_UPDATES=off -e SITEGARDEN_PASSWORD_HASH="$HASH" -v sg-look:/data $IMG
```

Open http://localhost:8788, the password is `look`. The map must look like yours. Ctrl-C ends it (or `docker stop sg-look`), and `docker volume rm sg-look` removes the copy.

**Put a backup back** on the server, with the name of the file:

```sh
sudo ls /var/backups/sitegarden
sudo ./deploy/update.sh restore /var/backups/sitegarden/manual-1.13.0-20270101T120000Z.tar.gz
```

It checks the file, makes a backup of what is there now and names it, replaces the data, starts the app and waits until it answers. It also works when the app does not start any more, and when there is no database at all; then there is nothing to back up first, and it says so. When the restore fails or the app does not answer with the old data, what was there before comes back and the exit code is 1. If even that fails, the app stays stopped, and it says which command to run. A backup from a newer version than the one on the server is refused. Everything since that backup is gone from the server then, also config changes, devices and tokens; with a [config repo](#the-config-in-a-repo-of-its-own), run "Bring home" next.

**If the restore itself was killed** (`kill -9`, or the server lost power), the data may be half replaced and the app is stopped. Do not start it. Run the restore again, with the backup it had just made and named: the newest `manual-` file from before it was killed. The one you wanted to put back works too.

### The server's own token

`SITEGARDEN_API_TOKEN` may do what a signed-in person may, except for what belongs to a person. It is needed to apply a config that changes `auth:`, `plugins:` or what a node deploys. It stays on the server: do not give it to CI. Once, in the sitegarden folder, after [getting the scripts](#scripts-on-the-server), one line at a time:

```sh
sudo install -d -m 700 secrets
openssl rand -hex 32 | sudo install -m 400 -o 1000 -g 1000 /dev/stdin secrets/api_token
```

Then tell Docker about it in `docker-compose.override.yml`. If you have none yet, this writes it; else it says so, and you add the two lines with `api_token` or `API_TOKEN` and the name in `secrets: [...]` by hand:

```sh
[ -e docker-compose.override.yml ] && echo "you already have one, edit it" || sudo tee docker-compose.override.yml <<'EOF'
services:
  sitegarden:
    environment:
      SITEGARDEN_API_TOKEN_FILE: /run/secrets/api_token
    secrets: [api_token]
secrets:
  api_token:
    file: ./secrets/api_token
EOF
```

```sh
sudo ./deploy/update.sh recreate   # restarts the app only, not Tailscale, and keeps its version
```

With it `deploy/sg.sh` runs `sg` in the app's container, for example to add a login to `auth:`:

```sh
sudo ./deploy/sg.sh pull now.yaml     # the server's config, in a new file
sudo nano now.yaml
sudo ./deploy/sg.sh apply now.yaml    # shows what changes, asks, stores it; the server draws it after that
```

`pull` also keeps a copy, `now.yaml.before`. When the server has something else by the time you apply, for example because a plugin was switched in the app, it is refused and nothing changes: pull into a new file and make the change there.

### Your own map

The sample map has made-up projects, and its `mock` plugin makes up their state. To put your own there, both have to go at once, which needs [the server's own token](#the-servers-own-token):

```sh
sudo ./deploy/sg.sh pull sample.yaml
sudo cp deploy/starter.yaml my-map.yaml
sudo nano my-map.yaml
sudo ./deploy/sg.sh apply my-map.yaml sample.yaml
```

The second name in the last line is what the server has now, so that nothing else is replaced by accident.

- `deploy/starter.yaml` is one project: a repo, a CMS, a site and the paths between them. Start with one of yours; the others are easier to add later.
- **Take `auth:` from `sample.yaml`.** With another login there you lock yourself out (put it right with the same commands), and without it everyone in your tailnet can do everything. `apply` says it before it asks when that part changes.
- Use other ids than the sample's (`fernhill`, `notes` and so on). The map is then a new one: laid out around the watchtower and drawn in some minutes, while the old one stays on the screen. A project with an id from the sample would keep its place and its made-up history.
- The sample's nodes are no longer checked or counted, and nothing is sent about them. Activity still tells of them for a while. Devices, tokens and settings stay.
- `sudo ./deploy/sg.sh apply sample.yaml my-map.yaml` brings the sample map back, as long as nothing else was changed since.

### The config in a repo of its own

Keep `sitegarden.yaml` in a **private** repo of yours: a pull request shows what would change on the server, merging applies it, and what was changed in the app comes back as a pull request. GitHub reaches the server through your tailnet, with a generated API token; there is no SSH and no open port. The workflows and the steps are in [deploy/config-repo](deploy/config-repo/README.md). Do [Your own map](#your-own-map) first: a generated token may not change `plugins:`.

### Updating

**From Settings, General.** Install the updater once, in the sitegarden folder on the server (needs systemd):

```sh
sudo ./deploy/update.sh install     # uninstall removes it; logs: journalctl -u sitegarden-update-<folder name>
```

Settings, General then offers new versions with an Update button and a switch for automatic updates (off by default, never to a new major version). The updater looks for a request every minute, downloads the image, stops the app for the time of a backup, and starts the new version. When that does not answer within two minutes, or cannot load the config that the version before it could, the previous version and its data come back. An automatic update that failed, for example because there is no room for the backup, is tried again after a day; the button tries at once. The last two backups stay in `/var/backups/<folder name>`. It updates the app image only: changes to `docker-compose.yml`, `deploy/` and the Tailscale image are still yours to pull. An open page, also the installed app, loads the new version by itself the next time you come back to it, or offers a Reload button.

The updater itself is `deploy/update.sh` in that folder. To get its newest version, run these one at a time. It is optional, updates work with the old one too. Do not use `git pull`: `sitegarden.yaml` is part of the repo, and yours may be edited.

```sh
cd /opt/sitegarden
sudo git fetch origin
sudo git checkout origin/main -- deploy/update.sh
```

**From your machine.** Every release publishes a multi-arch image (`ghcr.io/pejose/sitegarden:<version>` and `:latest`). `pnpm sg deploy` updates the server over SSH and prints the running version, or the last 30 log lines (exit 5) when the app does not come up. The image that runs then is also called `latest` on the server, so a later `docker compose up -d` starts the same version. You choose where the image is built:

```sh
pnpm sg deploy --host "root@box.example -p 2222"                  # ci (default): the server pulls CI's image, nothing compiles there
pnpm sg deploy --build local --host "root@box.example -p 2222"    # built on this machine for the server's CPU, streamed over SSH
pnpm sg deploy --build server --host "root@box.example -p 2222"   # built on the server (git fetch + compose --build)
```

`--host` can be `SITEGARDEN_DEPLOY_HOST`; `--dir` (default `/opt/sitegarden`) is the checkout on the server; `--version` picks a release (default: `latest` for `ci`, this checkout's version otherwise; `server` checks out the tag `v<version>`, or this checkout's branch without `--version`); `--dry-run` prints exactly what would run. `server` is the slow one: on a small box the build can starve SSH and the map for minutes (it runs at `nice -n 10`).

The `ci` mode needs the image to be pullable: once, make the package public (GitHub profile, Packages, sitegarden, Package settings, Change visibility), or run `docker login ghcr.io` on the server with a token that can read packages.

Turn auth on in `sitegarden.yaml` (it is on even inside the VPN):

```yaml
auth:
  enabled: true
  mode: tailscale                  # trust the Tailscale-User-Login header from tailscale serve
  users: [owner@example.com]       # tailnet logins allowed in
```

- `mode: tailscale` (default): a request without the header gets 401, a login not in `users` gets 403. The header is only trustworthy on loopback behind `tailscale serve`, so the server refuses to start in this mode on another address.
- `mode: password`: a login page, a 30-day session cookie (HttpOnly, Secure, SameSite=Strict) and 5 tries per 15 minutes. Make the hash with `pnpm sg hash-password` and pass it as the secret `SITEGARDEN_PASSWORD_HASH` (or `SITEGARDEN_PASSWORD_HASH_FILE`). Setting it in tailscale mode also gives tagged devices, which have no Tailscale login, a way in.
- API token, both modes: requests with `Authorization: Bearer <token>` matching the secret `SITEGARDEN_API_TOKEN` are let in. The CLI sends `SITEGARDEN_TOKEN`, so `SITEGARDEN_TOKEN=... pnpm sg apply --server https://sitegarden.<tailnet>.ts.net` works against a locked server.
- Generated API tokens: Settings (the gear beside Refresh), Security, or `/settings/security`, has "API tokens". Name a token, copy it once (only its SHA-256 is stored), revoke it in one click. It is meant for `sg plan` and `sg apply`, from CI for example. It cannot create or revoke tokens, start deploys or updates, arrange the map, read the log of actions, or apply a config that changes `auth:`, `plugins:` or what a node deploys (`deploy:`, or the repo of a node with it): `sg plan` warns, `sg apply` is refused and says so. Make those changes in the app, or apply them with `SITEGARDEN_API_TOKEN`. The env token stays as the bootstrap and recovery token.

The server listens on `HOST` (default `127.0.0.1`) and refuses a non-loopback address while auth is off, unless `SITEGARDEN_INSECURE=1`. `GET /api/health` is open, for health checks.

## Development

```sh
pnpm test       # unit tests
pnpm e2e        # Playwright end-to-end tests against the production build (pnpm build first)
pnpm lint       # oxlint
pnpm build      # type-check and production build
pnpm sg schema  # regenerate schema.json after adding a plugin
pnpm perf       # performance measurements, see perf/README.md
pnpm icons      # app icons in public/ from favicon.svg
pnpm phone      # map gestures on a real Android phone over adb, see perf/README.md
```

How rendering works is described in [docs/rendering.md](docs/rendering.md).

Releases: every PR bumps the version in `package.json` and adds a matching entry to [CHANGELOG.md](CHANGELOG.md); merging to `main` tags `v<version>` and publishes a GitHub release with that entry as notes.

## Roadmap

| Milestone | Scope |
|---|---|
| Seed | core, plugin host, HTTP checks, Docker + Tailscale, auth |
| Pocket | phone: smooth zoom, phone layouts, PWA, push notifications |
| Roots and lanterns | GitHub status and deploy button, animated flows |
| Weather station | expiries, heartbeats, alerts |
| Visitors | webhooks, logs, Lighthouse history |
| Toolshed | plugin gallery, CLI, MCP server |

The full plan is in [docs/plan.md](docs/plan.md); feature list in [docs/features.md](docs/features.md), plugins in [docs/plugins.md](docs/plugins.md), security model in [docs/security-model.md](docs/security-model.md), visual design in [docs/visual.md](docs/visual.md).

## Security

sitegarden is meant to run privately (behind Tailscale or a VPN), because it holds tokens that can deploy your sites. See the [security model](docs/security-model.md) for how it is meant to be deployed, and [SECURITY.md](SECURITY.md) for reporting a vulnerability.

## License

Not decided yet. Until a license is added, all rights are reserved.
