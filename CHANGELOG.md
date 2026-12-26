# Changelog

All notable changes to this project are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [1.13.0] - 2026-12-26

### Added
- The config can live in a private repo of your own: `deploy/config-repo` has the workflows and the steps. A pull request gets a comment with what would change on the server, merging applies it, and what was changed in the app comes back as one pull request. GitHub reaches the server through the tailnet with a generated API token, without SSH and without a stored tailnet key.
- `sg plan` and `sg apply` take `--base FILE`, the config as it was before the change, for a checkout that has no state of its own. When the server has something else, they stop with exit code 3 and change nothing.
- `deploy/starter.yaml`: a first map of your own, without the `mock` plugin.
- `deploy/sg.sh`: `sg` on the server with the server's own token, for what a generated token may not change.
- `deploy/update.sh backup`: a backup by hand. The app is stopped for about half a minute and started again, also when it fails or is interrupted. `deploy/update.sh restore FILE` puts one back, after a backup of what is there, which comes back when the app does not answer with the old data. The README says how to look at the copy on another machine.
- `deploy/update.sh recreate`: restarts the app after a change of `docker-compose.override.yml` and keeps its version. `docker compose up -d` without a version could start an older image called `latest`.
- `sg plan` warns when a config changes who may sign in, and says it when that turns the sign-in off.

### Changed
- `sg plan` with a generated token says "applying this will be refused" also for a change of `plugins:`, instead of a bare error 403.
- An update and a backup by hand wait for each other.
- `sg apply` asks before every change of the text, also one that shows nowhere on the map, such as `auth:`. Without a terminal and without `--yes` it says that nobody answered.
- An update that is interrupted while it makes its backup starts the app again; after that it goes to its end, also when the terminal is closed or the server shuts down.
- The data is never touched while the app still runs: an update or a backup is given up when the app cannot be stopped.
- `sg deploy` calls the version it started `latest` on the server.

### Upgrade notes
- Nothing changes in the database, and no part of the map is drawn again.
- The scripts in `deploy/` do not come with an update of the app. In the sitegarden folder on the server, once:

  ```sh
  sudo git fetch origin
  sudo git checkout origin/main -- deploy/update.sh deploy/sg.sh deploy/starter.yaml
  sudo ./deploy/update.sh install   # only if you use the updater from Settings: its systemd unit changed
  ```

## [1.12.0] - 2026-12-25

### Added
- The watchtower is the centre of a new map. It stands in a clearing of its own, streets end there and lanes lead to it, and the estates are placed around it on all sides. It stays there however the map grows. A new map is one where no estate has a stored place yet, so also the one that replaces the sample map with your own projects.
- "Arrange the map around the watchtower" in Settings, Advanced, for a map from before. It says what will happen and asks first. The present map stays until the new one is complete, and "Go back to the earlier map" takes it back, also halfway. The same from a terminal: `sg arrange` and `sg arrange --undo`. It is refused in read-only mode and for generated API tokens, and "Who did what" has it.

### Changed
- The watchtower is almost twice as big and drawn anew: a stone tower on a knoll, with a wide lookout that is lit at night. Its flag flies while sitegarden itself is well. When something needs a look, the flag is down and a sign with an exclamation mark hangs there.
- On a map from before, the watchtower moves once, to the free spot nearest to the middle of the estates. It stays there when projects come and go: a new estate keeps clear of it. It only looks for another spot when an estate that grew reaches it.
- Far away the watchtower stays at least 34 pixels high, and its sign 13.

### Fixed
- A small new estate could be planted inside a big one.
- When the file with the places of the estates is lost or damaged, they are taken from the published map, instead of laying everything out anew.
- A Reload that was pressed did nothing when the page was touched or scrolled while the new version was on its way.
- After an update that was refused or never began, a later new version could load by itself over what you were doing.
- The memory of an ordinary server with much of it and a small data disk was never shown, also with the two mounts of the new `docker-compose.yml`. With them it is now.

### Upgrade notes
- The update moves no estate and draws no part of the map again. Nothing changes in the database.
- Arranging the map moves every estate and draws the whole map again. The sample map (6 estates, 23 nodes) took 3 to 4 minutes on one core and up to 380 MB of memory; expect longer on a small server. Until it is done both maps are on the disk, some 80 MB each. Without room for the second one it is refused, and it says how much is needed. Going back afterwards draws the earlier map again and takes as long.
- An update that is taken back to 1.11 keeps the places of the estates. A map that was arranged then loses its clearing, so the pieces around the watchtower are drawn again.

## [1.11.0] - 2026-12-25

### Added
- Settings has five categories: General, Notifications, Integrations, Security and Advanced. On a phone it opens as a list where each says how it is, such as "On for this phone", "1.12.0 is available" or "2 tokens". On a wider screen the list stays beside the category.
- Each category has its own address, such as `/settings/security`. The back gesture, the back button and Esc go up one level: on a phone held upright from the category to the list, then to the map; beside the menu straight to the map.
- "Reduce motion" in General: as the device asks, or always. It works at once and is kept in this browser, like the look and the theme.
- The theme can also be set in Settings. The button on the map stays.
- Security shows how you are signed in, as whom, and whether read-only mode is on. Integrations shows which repos have a deploy workflow and leads to them on the map. Advanced shows the server's checks, disk, memory and storage.
- The command bar finds what is in Settings, for example "notifications", "tokens", "updates" or "reduce motion".
- An open page finds out that the server has a new version. When you come back to the app, or while nobody looks at it, it loads that by itself, at the same place. Otherwise a line says "A new version is ready" with a Reload button. It never does it over typed text, a new token, an open question or an update under way, and stops when you start to do something.
- Settings can be refreshed: with a button, and on a touch screen by pulling down from the top. It also reads itself again when you come back to the app, when the connection returns and when the config changes.
- A problem shows in the category it belongs to. The Settings button gets a small mark when one waits for you, but not for an update.

### Changed
- "Dev tools" are only there in demo mode. So "remove last estate" is gone from a real map; take a project out of the config with `sg` instead. "Plant a project" stays in the menu.
- What cannot be done in read-only mode is not offered in Settings, and the reason stands there.
- Nobody waits long for a slow line. After four seconds Settings says that it takes long and how old what you see is, and the answer still comes in when it can. A refresh that fails says so too.
- "Check for updates" and "Send a test" answer within three seconds, also when GitHub or the push service does not. A check for updates goes on in the background and its result shows up when it is there.
- When nothing answers, for example because the VPN is off, the saved map shows after about two seconds instead of six, opened or reloaded.
- "Generate" says that it is at work. When the server does not answer in ten seconds, Settings says to look in the list whether the token was made.
- An update that the updater on the server never picks up is taken back after ten minutes, and Settings says so.
- Settings says what an API token is for, and what it cannot do.
- Closing Settings goes back in the browser's history instead of adding to it, so the back gesture on the map does not open Settings again.

### Fixed
- The installed app could stay on an old version for days, and a reload on a slow line showed the old one again.
- What was on the screen in Settings stayed as it was when Settings was opened.
- A look or theme chosen in the app was undone by a reload when the address said another one (`?style=boring`).
- Pressing Enter twice while a token is made makes one token, not two of which one is never shown.
- Settings opens by its address, such as `/settings`, even when there is no map yet or the server cannot draw one.
- Free memory was that of the whole physical machine on small rented servers (LXC), such as 101 GB on a server with 1 GB, so the warning about little memory never came. It is now that of the server, once the new `docker-compose.yml` is there; until then only what sitegarden itself uses is shown.
- Esc while a "Revoke?" or "Remove?" is open answers no, instead of closing Settings, and the keyboard focus is no longer lost there.

### Upgrade notes
- Once, by hand: an app that is still on 1.10.0 cannot find out about new versions, so it has to load 1.11.0 first. After updating the server, close the installed app completely (swipe it away in the list of recent apps) and open it again on a good connection. If Settings still looks the old way, one long page without categories, close and open it once more. From then on it takes care of itself.
- Optional, for a small rented server (LXC) where Docker shows the memory of the whole physical machine: take the new `docker-compose.yml` once, so sitegarden knows how much memory is free. If you changed that file yourself, `git diff docker-compose.yml` shows it; add the two new lines under `volumes` by hand then.

  ```sh
  cd /opt/sitegarden
  sudo git fetch origin
  sudo git checkout origin/main -- docker-compose.yml
  sudo SITEGARDEN_VERSION=1.11.0 docker compose up -d --no-deps sitegarden
  ```
- Nothing changes in the database.

## [1.10.0] - 2026-12-25

### Added
- Deploys: a list of the deploys of all repos, newest first: from which repo to which site, branch, commit title, who, when, how long, how it ended, and a link to the run. Running ones are on top and go on in place. The server keeps the last 50 of each workflow and asks GitHub for nothing more than before.
- Activity: one time line of what happened: nodes that went down, slow or came back, deploys, what people did, config revisions and updates of the app. Filter it by kind, estate or node. A node that keeps going down and up is one line that opens. What people did is only there for whoever could see it before: not for generated API tokens.
- What happens while a list is open waits behind a button beside the title, "3 new", so nothing moves under your finger.
- Every list has a text filter. All services and Checks can also be sorted, for example with problems first. All lists are in the command bar and in the plain view too.
- The watchtower tells when sitegarden itself needs a look: checks that run late, little disk space or memory, GitHub that cannot be reached or refuses the token, a plugin that did not load, notifications that do not arrive. It then has a small sign and its details say why; they also show the disk, the memory, the size of the database, the last backup of the updater and an update that waits. It does not count as one of your nodes.
- A notification when the checks have stopped or the disk is nearly full, at most once a day for each, on the devices that have notifications on.
- Plugin API 1.8: `deploys` on a check and `ctx.registerSource`. Web SDK 1.4: `ListSheet`. See `docs/plugins.md`.

### Changed
- "Who did what" in Settings shows the last three and leads to the Activity list, which has all of them.
- Details that are taller than the window scroll instead of leaving it.

### Fixed
- A failure while old rows are moved to the archive is logged and no longer stops the server.
- A full disk no longer stops the server. The map goes on showing what the checks find, outages are still told, and everything is stored again once there is room.
- An automatic update that failed was tried again every ten minutes, and each time the app was stopped and started. It now waits a day.
- The server keeps idle connections for 65 seconds instead of 5, so a request is not lost when it is sent just as the connection closes.

### Upgrade notes
- The database gets four indexes at the first start: under a second for a year of data, and about 7 % more space. Going back to 1.9.0 works with the same database.
- Deploys starts with what GitHub's answers hold: the latest runs of each workflow. Activity starts with what the database already has.
- The updater also goes back when a new version cannot load the config that the old one could. It also looks for the disk space a backup needs before it stops the app. Both need the new `deploy/update.sh` on the server, and going back works for updates from 1.10.0 on. This is optional, updates work without it. Run these one at a time, and not `git pull`, as your `sitegarden.yaml` may be edited:

  ```sh
  cd /opt/sitegarden
  sudo git fetch origin
  sudo git checkout origin/main -- deploy/update.sh
  ```
- A list you do not want can be turned off: `extensions: { "tab:essentials:deploys": { disabled: true } }`, the other one is `tab:essentials:activity`.

## [1.9.0] - 2026-12-25

### Added
- A path whose last deploy failed is dashed red until a later one gets through, wherever it was started and also after a restart. The details of both ends say when it failed. A cancelled deploy changes nothing. While GitHub refuses to answer, or has been out of reach for a day, no path is red, because nobody knows.
- Focus: choose a node and everything but its estate fades. Whatever is down or slow elsewhere, and a path whose last deploy failed, stays as bright as before. Tap an empty spot, close the card, or press Esc once more to leave. On a phone a tap on a pin does not fade anything; the map does it when it takes you to a node from the command bar, a list or a notification.
- The command bar finds things while you type: nodes, estates, links and actions such as "check everything", Settings, the theme or a deploy, which only opens the question. Accents, word order and half words do not matter, and what you used last comes first. Ctrl+K, ⌘K or / opens it; on a phone it is in the menu as before. The plain view has it too.
- The map by keyboard: arrows go from node to node, Enter opens the details, Esc closes one thing at a time, ? lists the keys. The map follows, and all pins together are one stop of the Tab key.
- Plugin API 1.7: `ctx.flows.last`. Web SDK 1.3: `takes` and `useWish`. See `docs/plugins.md`.

### Changed
- A healthy node takes one slow breath when its check has come back, instead of a ring that never stopped. At rest nothing on the map moves or is drawn.
- A node that is down is dark with a red rim and keeps still, so it cannot be taken for a paused or an unknown one.

### Fixed
- A click on Settings could be lost, and the keyboard focus could jump from Settings to Refresh, at the moment the first problem appeared in the status strip.
- Enter on a node did nothing; only the watchtower opened.
- The focus could jump to another button in the details of a node when its first results arrived.

### Upgrade notes
- Nothing to do: no database change and no part of the map is drawn again. A deploy that failed before the update shows on its path once GitHub has been asked again.

## [1.8.0] - 2026-12-25

### Added
- Lanterns: while a deploy runs, a lantern travels the path from the repo to the site, at the same place on every screen, also when you open the map in the middle of it. It arrives in green, stops in red when the deploy failed, and just fades when it was cancelled or nobody can say how it ended.
- The watchtower: sitegarden itself stands on the map. Tap it to see the version, how long it has been running and when the last check ran. It is not one of your nodes: it is not counted, not in the config, and never moves a plot. It may move itself when you add a project where it stood.
- When a check has run, a small dot flies from the watchtower to the node and back. At most eight fly together and then they rest for 20 seconds, so a big map stays calm. A check you ask for on a node flies at once.
- A webhook flashes along its path. Only the demo sends them so far; the receivers come later.
- Plugin API 1.6: `ctx.flows.pulse`. See `docs/plugins.md`.

### Changed
- With "reduce motion" set on your device nothing travels: a path with a deploy glows steadily instead. Changing the setting takes effect at once.
- On the map the path of a deploy glows instead of having marching dashes, and the demo's deploys use the same lantern as real ones. Like real ones, they no longer hide a slow site behind "Deploying".
- The plain view has the marching dashes for real deploys too, not only for the demo's. It no longer shows the demo's webhooks.
- Nothing on the map moves while Settings covers it, in a hidden tab, or outside the visible part of the map.

### Upgrade notes
- Nothing to do: no database change and no part of the map is drawn again. A page that was open during the update has lanterns after its next reload.

## [1.7.0] - 2026-12-24

### Added
- Deploy from the map: the details of a repo, and of the site it deploys to, start the repo's deploy workflow, run the failed jobs of the last deploy again, cancel a running one and follow that exact run to its end. Each asks first, naming the repo, the workflow and the branch. It needs a second GitHub token and a choice of workflow, see "Deploy from the map" in the README; until then nothing can be started and the details say why.
- "Who did what" in Settings: the latest actions with who, when, on what and how it ended, refused and failed ones too. The server keeps at most 2500.
- `SITEGARDEN_READ_ONLY=1` makes the server refuse everything that changes something, see "Read-only mode" in the README.
- `deploy:` on a repo node: the workflow and branch that the Deploy button starts.
- Plugin API 1.5 and web SDK 1.2: actions, flows, checks that ask to run again soon and checks that share one place in the queue. See `docs/plugins.md`.

### Changed
- A repo and its site show "Deploying" while a deploy runs, wherever it was started, but never over a problem. A failed deploy is "Deploy failed" on the repo and no longer counts as "CI failing" as well.
- A site that stops answering during its deploy is not announced as down until it still fails after the deploy, or 15 minutes after it stopped answering.
- API tokens generated in Settings can no longer apply a config that changes `auth:`, `plugins:`, or what a node deploys. `sg plan` warns of it. Make such changes in the app, or apply them with `SITEGARDEN_API_TOKEN`.
- `sg plan` exits with 1 when the apply would be refused, so a check of a pull request fails before the merge.
- A link in the config that would run script (`javascript:`, `data:`) is an error.
- The server refuses requests that a browser marks as sent by another website, and `POST /api/apply` and `POST /api/estates` need `Content-Type: application/json` (the app and the `sg` command send it).

### Fixed
- A run that left the list of recent runs while it was in progress is no longer shown as running for ever.
- With many old failures the map asked GitHub more often than its share of the request limit allows; the requests are counted now.

### Security
- In earlier versions a program with an API token generated in Settings could make the server load code that it had uploaded. Such a token can no longer do that. Update, and revoke tokens you do not use.

### Upgrade notes
- To go back to 1.6.0 after choosing a deploy workflow, first press "Change" and "No deploys from here" on each repo that has one: 1.6.0 does not know `deploy:` in the config, starts, and shows no statuses until it is gone. The database needs nothing.

## [1.6.0] - 2026-12-24

### Added
- GitHub status: a repo on the map shows whether CI passes on its default branch, and its details list the recent runs, the open pull requests ("Waiting to ship") and the latest commits, each with a link. It only reads. It is off until you turn it on under Plugins in Settings; private repos need a token, see "GitHub status" in the README.
- Settings shows plugins that come with the app with a switch, and whether their tokens are set (never the tokens).
- Plugin API 1.4 and web SDK 1.1: checks that attach themselves to nodes, have their own words for a status, report "nothing new", and give details to a section in the node details. See `docs/plugins.md`.

### Changed
- A plugin's check can run for one node at a time, so waiting for a slow service never delays the checks of your sites.
- When something is down and something else only slow, the menu names what is down first.
- The published image contains the web part of every plugin that comes with the app, so turning one on needs no build.

## [1.5.2] - 2026-12-24

### Added
- A Settings button beside Refresh, on the map and in the plain view, where Settings could not be opened before.

### Changed
- The fun / boring switch moved from the theme button to Settings. "Settings" is no longer in the menu.

### Removed
- The sound button of the dark theme, which never played anything.

### Fixed
- "Check for updates" was light text on a light button in the dark theme.

## [1.5.1] - 2026-12-24

### Added
- Settings has a "Check for updates" button, which asks at most once in 30 seconds, and shows when the server last checked.

### Changed
- The server looks for a new version every 30 minutes instead of every 6 hours.

### Fixed
- Settings no longer says "This is the newest version" when the last check failed.

## [1.5.0] - 2026-12-24

### Added
- A phone held sideways gets the phone layout too: the menu, the node details and the lists stand at the left and the map stays free beside them, clear of the notch. Turning the phone keeps the place on the map, the open node and the menu.
- On touch screens a double tap zooms in around the finger, a double tap held and dragged up or down zooms smoothly, and a tap with two fingers zooms out.

### Changed
- On phones node details are a sheet with a handle and a close button. Swipe it down or tap the map to close it; tall details scroll inside it. The map moves when the sheet would cover the pin you picked.
- A tap picks the nearest pin within a finger's width, so pins no longer have to be hit exactly. Everything else you can tap on a phone is at least 44 pixels in size.
- Lists and Settings fit narrow phones without cut text, and typing a token name no longer zooms the page on an iPhone.
- With "reduce motion" turned on in the system, zoom steps and flights over the map happen at once.
- What lies behind Settings, or behind the open menu on a phone, can no longer be reached with the Tab key. Closing Settings, or the node details with Esc, puts the keyboard focus back where it was.

### Fixed
- Putting a second finger on the map after dragging it against its edge no longer makes the zoom jump.
- The on-screen keyboard of a tablet or a wide phone no longer switches the layout while you type, which would lose the text.
- The close button of Settings no longer covers text on phones.

## [1.4.0] - 2026-12-24

### Added
- Notifications on your phone: Settings has a switch per device that tells it when something goes down and when it is back up. "Down" is sent after a second failure in a row, and five or more outages within five minutes are one notification. A tap opens the map at that node. See "Notifications" in the README; an iPhone needs the app on the home screen first.
- Settings lists the devices that get notifications, can remove one, and sends a test.
- The server makes the keys it needs by itself. The secrets `SITEGARDEN_VAPID_PUBLIC_KEY` and `SITEGARDEN_VAPID_PRIVATE_KEY` override them.

### Changed
- While a device gets notifications, a check that fails runs once more after 30 seconds.
- Settings says at once that you need to sign in when the session has ended, instead of trying again first.
- Checks and plugins can no longer reach a private address written in IPv6 form (NAT64 `64:ff9b::/96`, 6to4, IPv4-compatible), nor the reserved ranges 192.0.0.0/24, 198.18.0.0/15, 240.0.0.0/4 and fec0::/10.

## [1.3.0] - 2026-12-24

### Added
- sitegarden can be added to the home screen of a phone and opens like an app, without browser bars. See "On your phone" in the README.
- With no network the app opens the last map at any of its addresses, with the last known statuses dimmed and a line saying "Offline, last seen ... ago". When the connection returns the statuses are read again and stay live, without a reload.
- An open page says when it lost the server or when you are no longer signed in, instead of showing old statuses as current. It also reconnects after the server restarts behind a proxy, after a phone kept it frozen in the background, and when nothing answers at all, such as a phone that wakes with its VPN off.

### Changed
- The copy saved in the browser holds one map and the app version that goes with it; older files are deleted. It used to grow forever. A new map or version replaces the saved one only when its files are saved too.
- The web app manifest and the app icons can be read without signing in.

### Fixed
- The sign-in page is no longer saved in the browser's offline copy.
- A font server that does not answer no longer keeps the page blank.
- An open page gets live events again after the server's database was reset or restored from a backup.

## [1.2.3] - 2026-12-24

### Fixed
- "Down for" and "up for" times are right again. The server worked them out from the last 500 results, so a site checked every minute never seemed to have been down or up for more than about 8 hours. It now stores when each check changed status, and a restart no longer resets the time. The first start after the update reads the stored history once, archive included, to fill in the past.
- A page opened while the server is starting no longer stays grey: it asks for the statuses again until it has them.
- Settings no longer stays on "Loading…" when a request fails or hangs. It gives up on a request after 10 seconds, tries twice more, and then shows a message with a "Try again" button. The same goes for the list of tokens and the update status.

## [1.2.2] - 2026-12-24

### Fixed
- The map loads quickly after a page refresh again. Every refresh replayed up to 30 days of stored events, and each old release in them fetched the map's manifest again, so it got slower the longer the server ran. A fresh page now gets the current release and the last minute of events, and loads the map once.

## [1.2.1] - 2026-12-23

### Fixed
- Settings could not find new versions on servers that share their IP address: GitHub's API allows 60 requests an hour per address. The check now reads the public release page, and offers a version once its image is published.

## [1.2.0] - 2026-12-23

### Added
- Updates from Settings: the page shows when a newer version is out and updates the server with one click, or by itself when "Update automatically" is on (off by default, never to a new major version). It needs a small updater installed once on the server: `sudo ./deploy/update.sh install`. The updater backs up the data first and brings back the previous version and data when the new one does not start.
- The server asks GitHub for the newest release at most every six hours, only while Settings is opened or automatic updates are on. `SITEGARDEN_UPDATES=off` turns this off.

## [1.1.0] - 2026-12-23

### Changed
- On phones the map fills the screen and the menu is a sheet at the bottom: closed it shows the headline, a tap or a swipe opens it. The command bar moved into the menu. Desktop is unchanged.

### Fixed
- On touch screens, tapping the status dots opens the list of problems; it used to close again at once.

## [1.0.2] - 2026-12-23

### Changed
- Panning and zooming no longer render or lay out anything on the page: estate and road names, pins and chips scale with the map while the zoom moves and take their exact size once, 200 ms after it rests. The visible tiles are tracked outside the components. On an emulated phone renders during a pinch go from about 40 to 0 and its main-thread time drops by about a fifth. A new map release from the server, such as tiles still being rendered after an update, does still render the map when it arrives.

## [1.0.1] - 2026-12-23

### Added
- `pnpm phone`: measures pan, pinch and button zoom on a real Android phone over adb (frame time p95, frames with blank tiles, component renders per gesture) and fails when over budget. See `perf/README.md`. No change to the app itself.

## [1.0.0] - 2026-11-29

M1 "Seed" is complete: the first release meant to run for real.

### Added
- Nothing new since 0.12.1; this release marks the milestone. What M1 brings: the config graph with plugins and checks (`essentials`: node types, shorthands, `http` checks), secrets and an SSRF-guarded HTTP client for plugins, the server-rendered map with live statuses over SSE, `tailscale` and `password` auth with generated API tokens, the settings page, web plugins (plugin API v1 and web SDK 1.0.0 frozen), the canvas/WebGL map engine for phones, the Docker image with a Tailscale sidecar, and `sg plan` / `apply` / `pull` / `deploy`.

## [0.12.1] - 2026-11-29

### Fixed
- The server gives memory back after a full render: in the Docker image glibc now keeps at most two malloc arenas (`MALLOC_ARENA_MAX=2`; sharp's threads fragmented one arena each and freed memory never returned to the OS), and the raw texture quadrants are dropped when a render ends instead of at the start of the next one. Full first render in a 1 GB container with one render worker: peak 561 to 333 MB, held afterwards 367 to 249 MB.

## [0.12.0] - 2026-11-26

### Added
- Every release publishes a multi-arch (amd64, arm64) image to `ghcr.io/pejose/sitegarden` (`<version>` and `latest`); `docker-compose.yml` names it, so `docker compose pull` needs no build.
- `sg deploy`: updates a server over SSH with the image built in CI (default), on your machine (`--build local`) or on the server (`--build server`), then waits for `/api/health` and prints the running version. `--dry-run` prints the commands.

## [0.11.3] - 2026-11-26

### Fixed
- Mobile map: pins, chips, labels and the live layer no longer drift from the map while panning or zooming: one frame owner (`src/engine/frame.ts`) applies the viewport, so the canvas draws and the DOM layers move with the same view in the same frame (before, the DOM moved at once and the canvas a frame later).
- Mobile map: the tile canvas now uses WebGL2 (each tile is uploaded once as a mipmapped texture, a frame is one draw call per tile) instead of 2D `drawImage` scaling; on a 4x throttled phone profile a 1 s pan costs about 250 ms of main thread instead of about 4500 ms, a pinch about 270 ms instead of about 6000 ms. The 2D canvas stays as the fallback when WebGL2 is unavailable or a lost context does not come back.
- The canvas is redrawn in the same task as a resize, so it is never painted blank.

### Changed
- Roadmap: the mobile milestone Pocket moves up to M2, right after Seed (the later milestones shift by one); it now also covers the remaining zoom stutter on phones.

## [0.11.2] - 2026-11-26

### Fixed
- Mobile map: tiles, the whole-map preview and the paper texture are now drawn into one canvas (new `src/engine`, a small 2D map engine) from bitmaps decoded once and kept within a 32 Mpx budget, instead of an `<img>` per tile in one CSS-scaled layer that Android Chrome re-rasterized (flashing) on every pinch and pan. A cell never falls back to a blurrier tile while a sharper one is decoded; labels, pins, chips and the live layer are unchanged. Tiles now appear without a fade.

## [0.11.1] - 2026-11-25

### Fixed
- Mobile map: the tile level now changes only after the zoom has rested for 200 ms (pinch and wheel no longer mount and fetch every level they pass, nor swap the paper texture mid-gesture); zooming out keeps the sharper tiles already loaded (budget 96, off-screen ones evicted first); screen density counts up to 2, so phones (3) ask for the same, lighter tiles as 2x screens.
- Mobile map: the paper texture now lives in the world layer (world units) instead of being repainted on every pan and zoom frame (raster tasks per 2 s pan on a throttled phone profile 826 to 92, per pinch 716-917 to 365-465); the tile images keep a stable DOM order, so a level change no longer removes and re-inserts dozens of them (36 per zoom-out before, 0 now).
- Mobile map: while the zoom moves, the estate and road labels and the pin and chip size variables follow it in 8% steps (stepped, old-map feel) and snap to the exact size once the zoom has rested for 200 ms; on a throttled phone profile this halves a pinch's main-thread time (about 580 to 330 ms) and its layout and style work.

## [0.11.0] - 2026-11-25

### Added
- Settings page at `/settings` (hero menu, Esc or × to close): app, plugin API, web SDK and renderer versions, config revision with time and source, demo mode, and every plugin as loaded or failed to load (the failure reason stays in the server log). `GET /api/settings`.
- Generated API tokens: `GET/POST/DELETE /api/tokens`, shown once, stored as a SHA-256 hash with created and last-used times, revoked in one click; `SITEGARDEN_API_TOKEN` stays as the bootstrap token. Only a signed-in user or the env token manages them; a generated token gets 403. Database schema v6.

### Changed
- The map's `mock +` debug tab is gone; deploy now, webhook now, plant an estate and remove last estate live under Dev tools in Settings (deploy and webhook only in demo mode).

## [0.10.0] - 2026-11-25

### Added
- Web plugins: the manifest's `web` entry is compiled into the web build for every plugin in the config's `plugins:` (`vite/sitegarden-plugins.ts`), against the host's Preact. A plugin registers only when `/api/config` (now with `plugins`) reports it as loaded; one that throws is isolated. Web SDK `@sitegarden/web-sdk` (`defineWebPlugin`, `useNodes`, `useStatuses`) at 1.0.0.
- `essentials` ships a Checks tab (every node's checks: status, detail, response time, when).
- Plugin API v1 is frozen; the stable surface is listed in `docs/plugins.md`.

### Changed
- The hero menu lists every side-panel tab by its title instead of two fixed buttons; `?panel=` takes a tab name.
- `/api/status` checks and `check.result` events feed the live store, which keeps each node's checks.

## [0.9.1] - 2026-11-25

### Fixed
- A group with no nodes hung the server (and the map) at 100 % CPU on config load. It is now a small empty plot of land, and the street generator refuses a non-finite map area instead of looping forever.

## [0.9.0] - 2026-11-25

### Added
- The server serves the built web app next to the API (`SITEGARDEN_WEB`), with long-lived caching for hashed assets, and `GET /api/health`.
- Auth (`auth: { enabled, mode, users }`): `tailscale` mode trusts the `Tailscale-User-Login` header from `tailscale serve` with an allowlist; `password` mode has a login page, scrypt hashes (`pnpm sg hash-password`), 30-day sessions stored hashed in SQLite and a login rate limit. Both accept `Authorization: Bearer` with `SITEGARDEN_API_TOKEN`; `sg` sends `SITEGARDEN_TOKEN`.
- `Dockerfile` and `docker-compose.yml` with a Tailscale sidecar; the map is reachable over HTTPS on the tailnet only.
- Playwright e2e tests (`pnpm e2e`) and e2e and Docker build jobs in PR CI.

### Changed
- The server listens on `HOST` (default `127.0.0.1`) and refuses a non-loopback address with auth off or in tailscale mode, unless `SITEGARDEN_INSECURE=1`.
- `auth.enabled: true` is accepted now that auth exists.

### Fixed
- A node without a `mock:` block (any real node) crashed its details popover.

## [0.8.0] - 2026-11-25

### Added
- `GET /api/status`: every node's status, last check, response time, up to 48 history points and its checks' latest results, plus the last event ID.
- Check results can carry `ms` (response time); the `http` check reports it and `check.result` events include it. Plugin API 1.3.0 (additive).
- `plugins/mock`: a `mock` check type that drives the sample map from the server. `SITEGARDEN_DEMO=1` loads it for any config.

### Changed
- The web app shows the server's statuses (snapshot, then SSE events) instead of a fake client-side engine. "Check now" and "Check everything" run the server's checks.
- Demo deploy and webhook flows play only while the mock plugin is loaded; otherwise deploy buttons are disabled until the GitHub plugin. The debug menu loses "break a site" and "fix all".
- A check with no stored result runs within 5 seconds of start, so a fresh map is not grey for a whole interval.
- A check removed from the config no longer counts toward its node's status.
- Events and check history older than 30 days move to `archive_events` / `archive_history` at start and then daily, kept for the future time scrubber (before, old events were deleted, and only at start). `check.result` events are not archived; the same results are in the archived history. Check history and events are indexed for the per-node and pruning reads.

## [0.7.0] - 2026-11-24

### Changed
- The web app runs on Preact 10 (through `preact/compat`) instead of React 19. The map, panels, command bar and status strip look and behave the same. The main chunk drops from 99 KB to 40 KB gzip.
- Web plugins are compiled into the web build and share the host's Preact; the import-map loader in the plan is dropped. The supported React API is listed in `docs/plugins.md`.

## [0.6.0] - 2026-11-24

### Added
- A plugin that throws while rendering shows a small "plugin X failed" card in its place; every other plugin and the map keep working.

### Changed
- The map's pan, zoom, pinch and animated moves are our own code and React Flow is gone, with the same wheel step, easing and pan extent, so the map looks and feels the same. The main chunk drops from 181 KB to 99 KB gzip.

## [0.5.0] - 2026-11-24

### Added
- Shorthand fields: a plugin registers a field on a node type that expands into links when the config loads (`ctx.registerShorthand`); explicit `links:` with the same label win. `essentials` provides `repo: owner/name`, `sanity: <projectId>` with `studio: <name>`, and `url:` on `site` nodes.
- Config-driven checks: nodes take `checks:` entries whose `type` a plugin registered with its own schema (`ctx.registerCheckType`), each run on its own `every`. `essentials` provides the `http` check (`url`, `expect_status`, `expect_text`, `timeout`, `alert_after`, `allow_private`); results are `ok`, `degraded` until `alert_after` failures in a row, then `down`.
- A plan, apply or GUI edit rejected as invalid emits a `config.invalid` event.
- Plugin API 1.2.0 (additive).

### Changed
- The sample config uses `repo:` and `url:` where they expand to the same links; the rendered map is unchanged.

## [0.4.0] - 2026-11-24

### Added
- `secrets:` in the config declares secret names (optional `expires`); values come from the env var `NAME` or the file in `NAME_FILE`. `${secret:NAME}` references to undeclared names are config errors with their line; declared secrets without a value are warned about in `sg plan` (`warnings` in `POST /api/plan`) and the server log.
- Plugin API 1.1.0: `ctx.http(url, init)`, the only outbound client. It enforces the manifest's `permissions.network` and `permissions.secrets`, substitutes `${secret:NAME}` in the URL and headers, refuses loopback, private, link-local, CGNAT, ULA and metadata addresses on the connection itself (`allowPrivate: true` opts in per request), follows at most 5 re-checked redirects, and applies a timeout (10 s) and a body cap (5 MB).
- Secret values are redacted to `[secret:NAME]` in events, check details, logs and config issues.

### Changed
- Server logging goes through `server/core/log.ts`.

## [0.3.0] - 2026-11-24

### Added
- Config revisions: the server stores every applied config as a numbered revision (source `cli`, `gui` or `bootstrap`) and runs on the latest one.
- `POST /api/plan` (validation errors with lines, graph diff, render estimate), `POST /api/apply`, `GET /api/state`, and `config.applied` and `apply.progress` events.
- `sg plan`, `sg apply` and `sg pull` work against a server (`--server`, `SITEGARDEN_SERVER`), with a drift guard on plan and apply (exit code 3), confirmation (`--yes`) and `--no-wait`; local state in `.sitegarden/state.json`.
- `sg apply --local-render` renders the missing tiles on the local machine and uploads them (`POST /api/artifacts/missing`, `PUT /a/:name`).
- `auth.enabled` in the config: rejected (422) until real auth exists, so a config cannot lock itself out; with a provider, it requires an authorized user for apply, GUI edits and uploads.

### Changed
- **BREAKING:** the server no longer watches `sitegarden.yaml`. It imports the file once as rev 1 on first start with an empty store and ignores it afterwards; change the config with `pnpm sg apply`.
- **BREAKING:** `pnpm sg plan` and `pnpm sg apply` need a running server instead of working on the data directory directly.
- Planting and removing an estate in the GUI make revisions with source `gui`.

## [0.2.0] - 2026-11-24

### Added
- Plugin host with manifests, API version checks and `essentials`, the first-party plugin with the five node types.
- Zod config schema with line-numbered errors, a merged JSON Schema at `/schema.json` and `pnpm sg schema`.
- SQLite store (`node:sqlite`) for events, check snapshots, cache and plugin data.
- Typed event stream on `/api/events` with `Last-Event-ID` catch-up.
- Check scheduler with jitter, concurrency limit and backoff, and `POST /api/refresh`.
- Web extension tree: map layers and side-panel tabs are extensions that can be replaced, wrapped, disabled or configured under `extensions:`; served on `GET /api/config`.
- `PORT` environment variable for the server.

### Changed
- **BREAKING:** `sitegarden.yaml` is now `world`, `plugins`, `groups`, `nodes`, `edges` and `extensions`. The old `estates:` shape is refused with a message; move each estate to a group and its nodes and edges to the top level (mock-only fields go under `mock:`).
- Node and edge fields are validated strictly, and an edge must connect two nodes of the same group.
- An invalid config on reload keeps the last good graph and emits `config.invalid`.
- Requires Node.js 22.13 or newer.

## [0.1.4] - 2026-11-24

### Added
- This changelog.
- GitHub releases: a tagged release with these notes is created when a new version lands on main.
- The PR check now fails when `CHANGELOG.md` has no entry for the new version.

## [0.1.3] - 2026-11-24

### Changed
- Archived the client-perf-pass OpenSpec change and added the map-performance spec.
- Logged the decisions for the two perf experiments that were tried and reverted (zoom-stepped labels, lazy chunks).

## [0.1.2] - 2026-11-24

### Changed
- Moved the app from `web/` to the repository root and fixed paths.
- Removed the design board copies from the repo.
- Ignore local `.claude` tooling.

### Removed
- The `web/` version fallback in CI.

## [0.1.1] - 2026-11-24

### Added
- Project README and a security policy.

### Changed
- Moved planning docs and design boards under `docs/`.

## [0.1.0] - 2026-11-24

### Added
- `pnpm perf`: a repeatable measurement script with scenarios, screenshot diffs and a recorded baseline in `perf/`.

### Changed
- Map client performance pass (client-perf-pass): idle GPU use dropped from about 22% to about 8-10%.
- Animations run on their own compositor layers, and the marching dashes, down pulse and lantern are stepped at 12-15 frames per second.
- Pan and zoom move the map imperatively, with no React render per frame.
- Tiles decode asynchronously and the first fly-to is smooth.
- The paper texture is viewport-sized and served as WebP.
- Animations pause in hidden tabs and stay off with reduced motion.

### Removed
- Star twinkle and campfire animations.

## [0.0.1] - 2026-11-24

### Added
- Initial import: docs, design boards and the visual map proof of concept.
- OpenSpec setup and the client-perf-pass proposal.
- Pull request checks: lint, tests, build and a required version bump.
