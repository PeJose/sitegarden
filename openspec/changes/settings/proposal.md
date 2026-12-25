# Proposal

## Why

Settings had grown into one page of eight sections. On a phone, where it is mostly used, everything below the second one had to be searched for by scrolling.

## What Changes

- Five categories, each with an address: General, Notifications, Integrations, Security, Advanced.
- On a phone a list with one line about the state of each, then the category; on wider screens and sideways a menu beside the category.
- A switch for less motion, the theme, who is signed in, which repos have a deploy workflow, and the state of the server.
- The command bar finds categories and settings. A problem is marked where it belongs.

## Decisions

- **One entry in the history for each level** (map, list, category), also when the app is opened with the address of a category: the missing ones are put in. So the back gesture of the installed app goes up and leaves the app only from the map. Closing goes back instead of adding an entry. Going back takes a moment in a browser, so whatever is asked for meanwhile waits (`src/settings/route.ts`).
- **Beside a menu the categories replace each other** in the history: back leads to the map, as Esc does. Turning the phone upright puts the list in between.
- **`/settings` with a menu shows General**; a menu beside an empty page helps nobody.
- **What the lines of the list need is loaded when Settings opens**, each part by itself, and shared with the category, so both say the same. It asks for nothing more than the one page did; the list of actions and the state of the server wait for their category.
- **Who did what stands in Security**, with the tokens, because that is the question it answers. Secrets stand under the plugin that uses them. Config revision and versions other than the app's are in Advanced: they matter when something is being looked into.
- **An update marks its category, not the gear.** The gear is marked only for a problem of sitegarden itself that does not pass by itself, so not for late checks. It uses what the server tells every page anyway; nothing is asked for from the map.
- **Less motion is a choice between "By device" and "Always"**, kept in the browser. "Never less" is not offered: a device that asks for calm is right.
- **Light and dark are what the app has.** Following the device or the clock would be new and is not in this change.
- **Dev tools only in demo mode.** On a real map they planted made-up projects and removed the last real one with one tap.
- **A new token stays on the screen until Settings is closed**, also after a look into another category: it is shown only once.
- **Settings does not wait for the map**: it is where a server that cannot draw one is looked after.

## Old and new together

`/api/settings` has three new fields: `readOnly`, `signIn` (about whoever asks, nobody else) and `deploys`. A new page with an older server leaves out what they say. No migration, no new setting on the server.

## Not in this change

Biometrics (M7), settings forms for plugins (M7), a theme by device or clock, a button to sign out.

## Impact

New: `src/settings/{route,summary}.ts`, `src/settings/{General,Integrations,Security,Advanced,bits}.tsx`, `src/ui/Gear.tsx`. Changed: `src/settings/*`, `src/App.tsx`, `src/motion.ts`, `src/prefs.ts`, the command bar, `public/sw.js` (a tapped notification finds the app in a category too), `GET /api/settings`.
