# Proposal

## Why

Updating the server needs a shell and `sg deploy`. The owner asked for updates from Settings, by hand or automatic.

## What Changes

- Settings gets an Updates section: the newest version, an Update button, a switch for automatic updates, and how the last update ended.
- `deploy/update.sh`, installed once as a systemd timer on the host, carries requests out: pull, stop, back up, start, check, and roll back version and data on failure.
- The app only writes the requested version. It has no access to Docker.

## Decisions

- **No Docker socket and no Watchtower**: both make the app, or a container next to it, root on the host. See `docs/security-model.md`.
- **The updater decides what is allowed**, not the app: only a newer `x.y.z` of one image.
- **Data goes back with the version**: a newer version may migrate the database, so rolling back the image alone could leave the old version with a file it cannot read. Results collected between the backup and the rollback are lost (about two minutes).
- **Automatic updates skip major versions** (config may break) and versions that were already rolled back.
- **The release page, not the API**: GitHub's API allows 60 requests an hour per IP address, which servers behind a shared address use up. The image is looked up in the registry, because the release exists before its image is built.

## Impact

- `server/update.ts`, `server/app.ts`, `src/settings/Updates.tsx`, `deploy/update.sh`, README, security model.
