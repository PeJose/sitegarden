#!/usr/bin/env bash
# sg on the server itself, with the server's own token (SITEGARDEN_API_TOKEN): for what a generated token may not change, "auth:", "plugins:" and what a node deploys.
#   sudo ./deploy/sg.sh pull my-map.yaml     writes the server's config to a new file
#   sudo ./deploy/sg.sh plan my-map.yaml     what applying it would change
#   sudo ./deploy/sg.sh apply my-map.yaml    the same, asks, then stores it; refused when the server's config changed since the last pull
set -euo pipefail
cmd=${1:-} file=${2:-}
[[ $cmd =~ ^(pull|plan|apply)$ && -n $file && $# == 2 ]] || { echo "usage: $0 pull | plan | apply FILE" >&2; exit 2; }
dir=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)

in_app() { docker compose --project-directory "$dir" exec "$@"; }
sg() {
  local tty=()
  [[ -t 0 ]] || tty=(-T)
  # shellcheck disable=SC2016 # for the shell in the container
  in_app "${tty[@]}" sitegarden sh -c '
    token=${SITEGARDEN_API_TOKEN:-}
    if [ -z "$token" ] && [ -n "${SITEGARDEN_API_TOKEN_FILE:-}" ]; then token=$(cat "$SITEGARDEN_API_TOKEN_FILE"); fi
    if [ -z "$token" ]; then echo "the server has no token of its own yet, see README, The server'\''s own token" >&2; exit 4; fi
    umask 077; mkdir -p /tmp/sg
    SITEGARDEN_TOKEN=$token SITEGARDEN_CONFIG=/tmp/sg/sitegarden.yaml exec node --import tsx server/sg.ts "$@"' sh "$@"
}

if [[ $cmd == pull ]]; then
  [[ ! -e $file ]] || { echo "$file is there already: choose another name, or remove it" >&2; exit 1; }
  sg pull --force </dev/null >&2
  in_app -T sitegarden cat /tmp/sg/sitegarden.yaml </dev/null > "$file"
  echo "wrote $file"
else
  in_app -T sitegarden sh -c 'umask 077; mkdir -p /tmp/sg && cat > /tmp/sg/sitegarden.yaml' < "$file"
  sg "$cmd"
fi
