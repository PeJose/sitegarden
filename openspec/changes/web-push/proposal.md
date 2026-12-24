# Proposal

## Why

The map only helps while someone looks at it. A site that goes down at night should reach the owner's phone, and so should the news that it is back (plan M2 item 4).

## What Changes

- Settings has a NOTIFICATIONS section: on or off for this device, a test, and the other devices with a remove button.
- The server sends "down" after a second failure in a row, and "back up" only after a "down". Five or more outages within five minutes become one notification.
- Outages are stored, so a restart in the middle of one neither repeats nor forgets a notification.
- The server makes its own VAPID keys on first need. The secrets `SITEGARDEN_VAPID_PUBLIC_KEY` and `SITEGARDEN_VAPID_PRIVATE_KEY` override them.
- The service worker shows the notification, and a tap selects the node, also in an app that is already open.

## Decisions

- **Encryption on `node:crypto`, no package.** RFC 8291 and RFC 8292 are about 50 lines with the ECDH, HKDF and AES-GCM built into Node, and the example of RFC 8291 checks them byte for byte. `web-push` would add its own HTTP client, which goes around the SSRF guard, and more dependencies. The price: a future change of the standard is ours to follow.
- **The confirming check runs 30 s after the first failure**, only for that check, only while somebody gets notifications, and without lengthening its backoff. Waiting for the next regular run would take two intervals, 10 minutes by default.
- **Five within five minutes, not one.** Nodes are checked every 5 minutes at different moments, so a server that loses its network sees them fail over about that long. A group stays open for five minutes after its last member joined.
- **Every group message names all it stands for.** Push services keep only the newest undelivered message per topic, in no promised order. So each group message lists the notifications it replaces, the server drops their retries, and messages are numbered so that the worker does not let an old one hide a newer one.
- **State before sending.** An outage is marked as sent when it is handed to delivery: a crash at that moment can lose a message but never repeats one.
- **Only what changed while watching counts.** An outage opens when a node goes from another known status to down within the last 10 minutes. Old results that come back after a config change, sites that were already down, and new nodes that never worked are not sent.

## Not in this change

- Rules, quiet hours, expiry reminders and other channels (M5).
- Several servers sharing one set of devices.

## Impact

- New: `server/core/webpush.ts`, `server/push.ts`, `server/alerts.ts`, `src/push.ts`, `src/select.ts`, `src/settings/Notifications.tsx`, `public/badge-96.png`. Changed: `public/sw.js`, `server/app.ts`, `server/core/db.ts` (user_version 8, three new tables, nothing existing is touched), one new method on the scheduler.
