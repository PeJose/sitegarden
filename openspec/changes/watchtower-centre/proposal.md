# Proposal

## Why

The watchtower is the server that watches over everything, but it was small and stood squeezed between two estates while there was free space beside them. The map should be drawn around it.

## What Changes

- On a new map the watchtower is the centre, in a clearing of its own, with the estates around it.
- On a map from before it takes the free spot nearest to the middle, and one action arranges the map around it.
- It is almost twice as big and drawn anew. Its state is a flag or a sign.

## Decisions

- **The centre is a place, not a search.** A tower that is looked for on every load moves when the map changes. In the centre there is nothing to look for, and on a dense map there is room by construction.
- **An update moves nothing.** A full drawing takes minutes on one core. What the tiles show depends on the tower only where it is the centre, so an old map keeps every tile. The spot found for the tower is stored; new estates keep off it.
- **New means that no estate has a stored place.** So the own map that replaces the sample one gets the centre by itself, and no switch is needed.
- **Its ground belongs to the tower's own layer**, a knoll on a patch of paper, in both cases. It looks the same on every map and covers a street end on an old one.
- **Golden-angle spiral kept.** It already spreads the first estates over all sides once it starts at the tower instead of at the first estate.
- **Arranging holds the release back until it is complete**, unlike other changes, which show up piece by piece. All estates move, so half of a new map would be of no use. The mark for it is on the disk, so a restart goes on.
- **Only a person or the server's own token.** It costs minutes of the server's one core and changes what everybody sees.
- **Undo draws again** once the new map is complete. Keeping the old tiles would double the storage for good.
- **Three drawings were compared** on screenshots: a timber lookout, a slim lighthouse and a stone tower with a wide lookout. The last one reads best when it is 34 px high and against the streets.

## Not in this change

Moving the tower or an estate by hand (M4). An arrangement that starts by itself after an update.

## Impact

New: `src/gen/tower.ts`, `server/arrange.ts`, `GET` and `POST /api/arrange`, `sg arrange`, `arrange.json` in the data directory. Changed: `src/gen/{layout,hood,world,render,types}.ts`, `src/map/{Tower.tsx,tower.ts,stage.ts,MapView.tsx}`, `src/lib/view.ts`, `server/{app,apply,sg}.ts`, `src/settings/Advanced.tsx`. No migration, no new setting.
