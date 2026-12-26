#!/usr/bin/env bash
# sg plan | apply | pull for the workflows of this repo, from the published image of sitegarden. sg-version is the version of the server; "Bring home" keeps it up.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

version=$(tr -d '[:space:]' < sg-version)
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "sg-version must hold a version such as 1.13.0" >&2; exit 2; }
[[ ${SITEGARDEN_SERVER:-} == http*://* && -n ${SITEGARDEN_TOKEN:-} ]] || { echo "set the variable SITEGARDEN_SERVER (https://...) and the secret SITEGARDEN_TOKEN in the settings of this repo" >&2; exit 2; }

mkdir -p .sitegarden
case ${1:-} in
  # What the server got last from this repo: the tag "applied". Without it (the first run) only a server that already has this very config will do.
  plan) args=(plan --base /config/.sitegarden/base.yaml) ;;
  apply) args=(apply --yes --no-wait --base /config/.sitegarden/base.yaml) ;;
  pull) args=(pull --force) ;;
  *) echo "usage: sg.sh plan | apply | pull" >&2; exit 2 ;;
esac
git show refs/tags/applied:sitegarden.yaml > .sitegarden/base.yaml 2>/dev/null || : > .sitegarden/base.yaml

# A node that has just joined the tailnet is not known everywhere at once.
curl -fsS -o /dev/null --max-time 10 --retry 12 --retry-delay 5 --retry-all-errors "$SITEGARDEN_SERVER/api/health" || { echo "the server does not answer at SITEGARDEN_SERVER: is it on, and may tag:ci reach its port 443?" >&2; exit 4; }

image=ghcr.io/pejose/sitegarden:$version
docker image inspect "$image" > /dev/null 2>&1 || docker pull -q "$image" > /dev/null
exec docker run --rm --network host --user "$(id -u):$(id -g)" -v "$PWD:/config" \
  -e SITEGARDEN_TOKEN -e SITEGARDEN_SERVER -e SITEGARDEN_CONFIG=/config/sitegarden.yaml \
  "$image" node --import tsx server/sg.ts "${args[@]}"
