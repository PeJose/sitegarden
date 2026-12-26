# sitegarden — security

Threat model: the box holds tokens that can trigger deploys of your sites. The worst case is a leaked token pushing code or running a workflow. So: keep the app off the internet, keep every token narrow, verify everything that comes in, log every action.

Facts below were checked against official docs on 2026-11-20 (sources at the bottom). Items still marked **verify** were not confirmed.

## 1. Network: behind a VPN

### Default: Tailscale sidecar

```yaml
services:
  tailscale:
    image: tailscale/tailscale
    hostname: sitegarden
    environment:
      TS_AUTHKEY: ${TS_AUTHKEY}          # auth key or OAuth secret (+ tag via TS_EXTRA_ARGS)
      TS_STATE_DIR: /var/lib/tailscale   # must persist, or every restart is a new node
      TS_SERVE_CONFIG: /config/serve.json
      TS_AUTH_ONCE: "true"
    volumes:
      - ts-state:/var/lib/tailscale
      - ./ts-config:/config              # mount the directory, not the file
  app:
    image: sitegarden
    network_mode: service:tailscale      # shares the sidecar's network namespace
    # no `ports:` — nothing is published on the host
```

- The app listens on `127.0.0.1` inside the sidecar's namespace. `tailscale serve` exposes it on 443 with a MagicDNS HTTPS certificate, tailnet only.
- No open ports on the VPS except SSH, and SSH can go over Tailscale too.
- Get `serve.json` by running `tailscale serve status --json` once and saving it.

### Fully self-hosted: Headscale

- Same Tailscale clients, your own coordination server.
- `serve` over HTTPS was only recently supported (Headscale PR #3554, milestone v0.34). **Verify** your release includes it.
- **Funnel does not work on Headscale** (issue #3435, not planned). For inbound webhooks, use the public-ingress recipe below instead.

### Alternatives

Plain WireGuard; Cloudflare Tunnel + Access (works, but the control plane is Cloudflare's, so it is not self-hosted).

### Inbound webhooks: the one public need

GitHub and Sanity webhooks give instant updates. Until this exists, sitegarden polls.

| Option | How | Notes |
|---|---|---|
| Tailscale Funnel | UI on 443 via Serve (tailnet only); a **separate Funnel on 8443** whose only handler is `/hooks` | Funnel is per port, not per path. Allowed ports: 443, 8443, 10000. Tailscale-hosted control plane only |
| Tiny public proxy | Caddy on a public box, or a Cloudflare Tunnel, forwarding only `/hooks/*` | The Headscale option |
| Poll | No ingress at all | Default |

Every `/hooks/*` request is verified before anything else happens (see §4).

## 2. App auth: on even inside the VPN

| Mode | How | When |
|---|---|---|
| `tailscale` (default) | Trust `Tailscale-User-Login` from `tailscale serve`; allowlist of logins. Serve strips incoming copies of the header, and the app listens on localhost only, so it can't be forged | Inside a Tailscale tailnet |
| `password` | scrypt hash (built into Node, so no native dependency in the image; OWASP-listed next to Argon2id), session cookie (HttpOnly, Secure, SameSite=Strict), 5 failed logins per 15 minutes per client, optional TOTP or passkey later | No VPN, tagged devices, or as a second factor |
| `oidc` (later) | Pocket ID, Authelia, Authentik | Already running an IdP |

- **Fail closed.** If `Tailscale-User-Login` is missing, return 401. Serve does **not** set it for traffic from **tagged devices** or via **Funnel**. So a tagged laptop or a script on a tagged node needs the password mode or an API token.
- Later: `--accept-app-caps` (Tailscale 1.92+) forwards ACL-granted capabilities, which also work for tagged nodes. That could map tailnet ACLs to sitegarden roles.
- Optional `whois` via the tailscaled socket turns an IP into a device name ("deployed from owner-laptop") for the audit log. Its API is marked not stable, so it is a later nicety.
- Roles: `viewer` (map and lists) and `operator` (actions). A single user is fine for MVP, but every action records who did it.

## 3. Tokens: least privilege

### GitHub (fine-grained PATs, selected repos only)

| Token | Repository permissions | Used for |
|---|---|---|
| `GITHUB_READ` | Metadata (implicit), Contents: read, Actions: read, Pull requests: read, Webhooks: read | CI status, runs, jobs, logs, commits, PRs, webhook delivery log |
| `GITHUB_DEPLOY` | Actions: **write** | `workflow_dispatch`, re-run, cancel |
| `GITHUB_ADMIN` (optional, short-lived) | Webhooks: write, Issues: write | One-off webhook setup, "incident → issue" |

`GITHUB_READ` as used by `plugins/github` since 1.6.0 needs only Contents, Actions and Pull requests, all read. It leaves the server in one place, the `Authorization` header to `api.github.com`; the browser learns only whether it is set. Text from GitHub (titles, messages, names) is shown as text, cut to a length, without control and direction characters; addresses GitHub sends are ignored, links are built from checked parts and lead to `https://github.com` only.

Confirmed facts:

- `workflow_dispatch` needs **Actions: write**. `repository_dispatch` needs **Contents: write**, which can also push code. So deploys use `workflow_dispatch`.
- Actions: write cannot push code or edit `.github/workflows/*` (that needs Contents: write and the separate Workflows permission).
- But Actions: write **can dispatch any workflow on any ref** in the selected repos. So `workflow` and `ref` are pinned server-side from YAML. The browser never sends a ref or inputs unless they are on an allowlist. Protect production with GitHub environment rules.
- The dispatch call answers **200 with `workflow_run_id`, `run_url` and `html_url`** when the body has `return_run_details: true` (GitHub changelog, 2026-02-19), and 204 with nothing otherwise. So sitegarden asks for it and tracks the exact run it started. Without an id it claims a run only when exactly one new run was started by hand.
- Workflow logs: `GET .../runs/{id}/logs` returns a 302 to a zip that expires in 1 minute. Download server-side and redact before showing.

Expiry:

- Fine-grained PATs can be set to never expire, unless an org policy caps their lifetime. The default is 30 days and the UI offers up to 366 days. Unused PATs are removed after 1 year.
- API responses carry a `GitHub-Authentication-Token-Expiration` header (GitHub changelog, not the REST reference; **verify** on a fine-grained token: `curl -i https://api.github.com/rate_limit -H "Authorization: Bearer $T"`). Read it automatically; use `expires:` in YAML as the fallback.

Later: a **GitHub App** instead of PATs.

- 1-hour installation tokens, each narrowed to specific repos and permissions; not tied to your user; webhooks built in.
- Setup via the manifest flow: sitegarden POSTs a manifest, GitHub redirects back with a code, sitegarden exchanges it for the app id, private key and webhook secret. About a day of work as a setup wizard.
- Costs more code (JWT signing, a private key to guard). PATs for MVP. Make "GitHub auth provider" an interface so the App slots in later.

### Sanity

| Need | Role |
|---|---|
| Read project info, datasets, content | Viewer |
| List webhooks and delivery attempts | a custom role with `sanity.project.webhooks/read` (**verify** whether Viewer can) |
| Manage webhooks, tokens, CORS | Developer or Administrator, only if you enable those actions |

- Robot tokens can carry `expiresAt`; `GET /projects/{id}/tokens` lists them (without values), which feeds the Expiries list.
- Webhook management API: `https://{projectId}.api.sanity.io/{apiVersion}/hooks/projects/{projectId}` (list, create, patch, delete, `/attempts`, `/messages`).
- Delivery: 30 s timeout, 2 retries 30 s apart, one concurrent request. 2xx = success, 4xx except 429 = undeliverable, 429/5xx = retried.

### Storage

- Values come from env vars, or from files via the `_FILE` convention (`GITHUB_READ_FILE=/run/secrets/github_read`). The `_FILE` convention is something the app implements itself: read the file, trim it.
- Plain `docker compose` supports top-level `secrets:` with `file:` sources, mounted at `/run/secrets/<name>`, no Swarm needed. Without Swarm they are bind mounts, so set ownership and `0400` on the host file.
- Optional SOPS + age: commit `secrets.enc.env` to the config repo, decrypt at deploy to a tmpfs file (or `sops exec-env secrets.enc.env 'docker compose up -d'`). Keep the age private key only on the box and in an offline backup.
- YAML references secrets by name: `token: ${secret:GITHUB_READ}`. The config repo never contains a value.
- Never leaked: not sent to the browser, redacted from logs, errors and workflow logs, auth headers stripped before a response is cached.

## 4. Everything that comes in or goes out

### Inbound webhooks

| Source | Header | Verify |
|---|---|---|
| GitHub | `X-Hub-Signature-256: sha256=<hex HMAC-SHA256 of raw body>` | `crypto.timingSafeEqual` on the raw body |
| Sanity | `sanity-webhook-signature: t=<ms>,v1=<base64url HMAC>` | `@sanity/webhook` `isValidSignature`, which also checks the timestamp |

The Hono route reads `await c.req.text()` first, verifies, and only then parses JSON. Invalid signature = 401, nothing stored.

### Outbound requests (health checks, SSRF guard)

Checks hit URLs from your own config, but a guard still matters: plugins and imported configs can add URLs, and DNS can change.

- Resolve first, then check **every resolved IP**, then connect to that validated IP (keeping the hostname for SNI and the Host header). This blocks DNS rebinding. In Node: a custom `lookup` on an undici `Agent({ connect: { lookup } })` using the built-in `net.BlockList` (**verify** the undici `connect` option).
- Denied by default: loopback, `0.0.0.0/8`, RFC 1918, `169.254.0.0/16`, `100.64.0.0/10` (tailnet / CGNAT), `fe80::/10`, `fec0::/10`, `fc00::/7`, `192.0.0.0/24`, `198.18.0.0/15`, `240.0.0.0/4`, multicast, IPv6 ranges that carry an IPv4 address (`::/96`, `2002::/16`), NAT64 (`64:ff9b::/96`) when the IPv4 address in it is denied, IPv4-mapped forms of all of these, `fd00:ec2::254`, `metadata.google.internal`.
- Redirects are not followed automatically; each hop is re-validated.
- Opt-in per check: `allow_private: true` for internal services or tailnet nodes.
- The same guard wraps SSL-expiry checks, RDAP lookups and every plugin's `ctx.http`.

### Phone notifications

What leaves the server: for each notification, one HTTPS request to the push service of the browser (Google, Apple, Mozilla or Microsoft). The text is encrypted for the device (RFC 8291), so the service cannot read it. It does see the server's IP address, the device's subscription, the time, the size, the urgency, a hash that is the same for all messages about one node, and the VAPID subject, which is the project's URL unless `SITEGARDEN_VAPID_SUBJECT` is set.

- **The text is made for a lock screen:** node id, project and the reason, after secret redaction, with addresses cut down to the host name and anything that looks like a token removed.
- **Endpoints come from clients, and the server sends to them.** They must be `https://` on the default port of a host name, not an IP address, at most 2048 characters. Requests go through the guarded client above, so a name that resolves to an internal address is refused on every send, and redirects are not followed at all. At most 20 devices per user and 100 in total.
- **An endpoint is a capability.** It is never logged or returned by the API; the log names the device by number, browser and push host. A removed device leaves only a SHA-256 of its endpoint.
- **Devices belong to people.** Bearer tokens, `SITEGARDEN_API_TOKEN` included, get 403 on `/api/push`. A user sees and removes only their own devices, and a login that is no longer allowed is no longer told anything.
- **The VAPID private key** is generated into `sitegarden.db`, or comes from a secret. It is redacted like other secrets. Whoever has a copy of the database can send notifications to its devices: treat backups accordingly (`deploy/update.sh backup` makes them readable by root only).

### Actions

Since 1.7.0. Every request that is not a read counts as an action unless it is on a short list of harmless ones in `server/app.ts`; so a new route is covered from the start.

- **Who:** signed-in people and `SITEGARDEN_API_TOKEN`. Generated API tokens get 403 on `/api/actions` and `/api/audit`, and the deploy details and `/api/deploys` do not tell them who started a deploy here. `/api/activity` leaves out what people did for them, and `/api/server` that notifications do not arrive at some devices. Choosing the deploy workflow needs a person.
- **Generated tokens and the config:** `sg apply` could turn `auth:` off, add a login, point a node at another repo or workflow, or load other plugin code (a token may upload files for the map). So for a generated token the server refuses a config that changes `auth:` or `plugins:`, or the `deploy:` or repo of a node that has one, new nodes included. A changed `plugins:` is refused before anything of it is loaded, also by `/api/plan`. Removing a node is allowed. `SITEGARDEN_API_TOKEN` may do all of it: treat it like the owner's password and do not give it to CI.
- **The config repo** (`deploy/config-repo`, since 1.13.0) reaches the server from GitHub's machines, over the tailnet:
  - Its node is ephemeral and tagged. `tailscale serve` sets no login for tagged devices, and a request with a bearer token is judged by that token alone, never by a login that came along. So it counts as the generated token, not as a person, and without the token it gets 401.
  - The tailnet policy lets `tag:ci` reach port 443 of sitegarden and nothing else. That only holds when no rule has `"src": ["*"]`.
  - No tailnet key is stored: Tailscale accepts GitHub's signed statement that a run belongs to that repo (workload identity federation). The one secret there is the generated token.
  - Pull requests from forks get neither, as the workflow uses `pull_request` and skips forks. Whoever can push a branch to the repo can use the token: its writers are people who may change the map, though not `auth:`, `plugins:` or deploys.
  - `sg --base` never stores over a change that the repo does not know. The server decides last: it takes a config only on top of the rev it was planned on.
  - The actions are pinned by commit. Text from the config or a pull request reaches the shell only through files and variables.
- **From another website:** in `tailscale` mode there is no cookie, so any page open in your browser could send a request. Requests other than reads are refused when the browser marks them as coming from another site (`Sec-Fetch-Site`), and actions take JSON only, which a page of another site cannot send without asking first.
- **What:** the browser sends a node id and, to run again or cancel, a run id. Repo, workflow and branch come from the config and there are no inputs. The browser also sends the ones the question named; the server only compares them and refuses with 409 when the config has changed since. Any other field is an error. A run id must be in the list of runs that the server itself read for that workflow and branch.
- **Once:** one start at a time per repo, workflow and branch, a minute apart, ten an hour; one that waited more than a minute for GitHub is dropped. The intent is stored before the request leaves. No writing request is ever repeated, whatever happened to its answer.
- **Two tokens, two functions.** `GITHUB_DEPLOY` is used in one place, for three POST addresses on `api.github.com`, without following redirects. `GITHUB_READ` never writes. The browser learns only whether they are set.
- **Audit log:** who, when, what, on what and the result, also of refused and failed attempts, in SQLite. Secrets are redacted. It keeps 2000 entries and 500 refused ones apart, so refusals cannot push the rest out; the same refusal again within an hour is counted, not added.
- **`SITEGARDEN_READ_ONLY=1`** refuses every action on the server, updates and config changes included.
- **Demo mode** refuses every action on the server.

What remains: whoever is signed in can deploy, so a phone that is unlocked in someone else's hand can too. Whoever takes over the server has the deploy token: it can start, repeat and cancel any workflow of the repos it was given, on any branch, but not change code. Give it only the repos you deploy from the map, and protect production with GitHub environment rules.

### Plugins

Permissions are declared in the manifest and enforced by the host. Four trust tiers; see [plugins.md](plugins.md#isolation-tiers).

## 5. Container

Non-root user, read-only root filesystem except `/data`, all capabilities dropped, healthcheck endpoint, pinned image digests. The optional Playwright screenshot worker is a separate container with no secrets.

### Updates

The app never gets the Docker socket, which would make it root on the host. Settings only writes a version number to `/data/update/request`. The updater (`deploy/update.sh`, a root systemd timer on the host) treats that as untrusted input: it accepts a plain `x.y.z` that is newer than the running version, and pulls it from one fixed image name. It reads and writes the volume through containers, never through the host path, so a planted symlink cannot reach host files. A taken-over app can therefore at worst ask for a newer official release.

## 6. Hosting risk

Oracle Always Free (A1): 2 OCPU / 12 GB. Oracle reclaims an instance as idle when, over 7 days, **all** of these are true: 95th-percentile CPU < 20%, network < 20%, memory < 20% (A1 only). Sitegarden meets all three, so it is at real risk. Upgrade the account to pay-as-you-go (reclamation targets Always Free tenancies), or use a small paid ARM VPS or a home box.

## Sources

- GitHub: [fine-grained PAT permissions](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens), [workflow dispatch](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event), [workflow runs](https://docs.github.com/en/rest/actions/workflow-runs), [managing PATs](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens), [token expiration header](https://github.blog/changelog/2021-07-26-expiration-options-for-personal-access-tokens/), [App installation tokens](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app), [App manifest flow](https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-from-a-manifest), [validating webhooks](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries), [webhook deliveries](https://docs.github.com/en/rest/repos/webhooks#list-deliveries-for-a-repository-webhook)
- Tailscale: [Serve](https://tailscale.com/kb/1312/serve), [Funnel](https://tailscale.com/kb/1223/funnel), [Docker params](https://tailscale.com/docs/features/containers/docker/docker-params), [serve config schema](https://github.com/tailscale/tailscale/blob/main/ipn/serve.go), [WhoIs](https://pkg.go.dev/tailscale.com/client/local#Client.WhoIs)
- Headscale: [features](https://headscale.net/stable/about/features/), [Serve issue #1921](https://github.com/juanfont/headscale/issues/1921), [Funnel issue #3435](https://github.com/juanfont/headscale/issues/3435)
- Sanity: [HTTP auth](https://www.sanity.io/docs/content-lake/http-auth), [roles](https://www.sanity.io/docs/roles), [projects API](https://www.sanity.io/docs/http-reference/projects), [webhooks API](https://www.sanity.io/docs/http-reference/webhooks), [webhook behaviour](https://www.sanity.io/docs/content-lake/webhooks), [webhook-toolkit](https://github.com/sanity-io/webhook-toolkit)
- [Oracle Always Free resources](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm)
- [OWASP SSRF cheat sheet](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html), [Node net](https://nodejs.org/api/net.html), [Node tls](https://nodejs.org/api/tls.html)
- Docker: [Compose secrets](https://docs.docker.com/compose/how-tos/use-secrets/), [secrets reference](https://docs.docker.com/reference/compose-file/secrets/); [SOPS with age](https://getsops.io/docs/usage/identities/age/)
