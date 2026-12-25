# Proposal

## Why

The map says what is happening, but not what went wrong last or where to look, and it needs a finger or a mouse (plan M3 item 4).

## What Changes

- Edge health: a path whose last deploy failed has red dashes until a later one gets through, with a sentence in the details of both ends.
- Heartbeat: a healthy node breathes once when its check comes back; a node that is down is dark and still.
- Focus mode: everything but the estate of the chosen node fades.
- The command bar becomes a command palette.
- Keyboard navigation and a short list of the keys.
- Plugin API 1.7 (`ctx.flows.last`), web SDK 1.3 (`takes`, `useWish`).

## Decisions

- **The server keeps the failed paths**, in its key-value table: no migration, and the same after a reload, a restart or on a second screen. The GitHub plugin tells it from the runs it reads anyway, so a deploy started elsewhere counts too. A cancelled deploy changes nothing. When a run was cancelled as it went again, GitHub is asked once how the attempt before ended. When GitHub cannot be read any more (refused, or a day without an answer) the red is taken back: a path that is red for ever because a token ran out says something untrue. A short outage changes nothing.
- **Webhooks later:** whoever fails something along a path only has to call `flows.last` with its kind.
- **Dashes over the painted path**, one still element for each: no tile is drawn again, and it is not said by colour alone.
- **One breath for each check result, no loop.** Nothing is drawn while nothing happens; that rule is worth more than the effect. A loop would also breathe for a node whose checks stopped an hour ago. The breath starts when the dot from the watchtower arrives, so the map wakes up no more often; each wave takes some two seconds longer (moving 16 % of the time instead of 9 % with 25 checks a minute, see `perf/results.md`).
- **Down is a dark diamond with a red rim**, and its endless ring is gone. Paused and unknown stay light and grey: they differ in shape, brightness and colour.
- **Focus is one veil, not a hundred faded pins.** It is painted once in the layer of the pins, so a pan or a pinch moves it with them. Paths never leave an estate, so the estate holds the node's paths and their far ends.
- **Problems stay above the veil**, also those that come while it is there. The dashes of a failed path are drawn once more above it, with a gap where its name is shown, and the pins at its ends are lit: painted paths run right up to their pins, and a lit pin lies above the dashes.
- **On a phone a tap on a pin does not fade.** The finger knows where it is, the sheet covers half of the map, and each tap would flash the other half. It fades when the map flew somewhere by itself (command bar, list, notification), because then one has to find the place; after that it follows the taps until the sheet is closed.
- **Esc closes one thing at a time:** command bar, list of keys, Settings, list, card, menu, focus. On a desktop the focus therefore outlives the card for one press, and shows the estate without the card over it. The × and a tap on the map end both.
- **One command bar for every view.** On a phone it stays in the menu; no new button.
- **It reads the state for each typed letter, not for each status:** a list that moves under the finger is worse than one that is a moment old.
- **Deploy… only opens the question** in the details. A plugin says what it can ask (`takes`), so nothing is offered that nobody can do.
- **Arrow keys go to the nearest pin within 45 degrees.** Counting a step aside double was tried first and left a node that no arrow led to in 30 of 4000 random maps; plain distance left none.
- **One Tab stop for all pins** (roving tabindex), because 100 stops before the next button are of no use.

## Old and new together

An old page ignores `flow.health` and `failed`. A new page with an older server shows no red paths. No migration.

## Not in this change

Webhook failures (M6), a switch for any of this in Settings (1.11.0), focus mode in the plain view.

## Impact

New: `src/{keys,palette}.ts`, `src/map/{Edges,Focus}.tsx`, `src/map/walk.ts`, `src/ui/{commands,failed,useToast}.ts`, `src/ui/Shortcuts.tsx`. Changed: `server/core/{flows,sdk}.ts`, `/api/status`, the GitHub plugin, `src/App.tsx`, `src/Boring.tsx`, the command bar, map components, styles.
