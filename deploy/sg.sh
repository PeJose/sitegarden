#!/usr/bin/env bash
# sg on the server itself, with the server's own token (SITEGARDEN_API_TOKEN): for what a generated token may not change, "auth:", "plugins:" and what a node deploys.
#   sudo ./deploy/sg.sh pull FILE            writes the server's config to a new file, and a copy of it to FILE.before
#   sudo ./deploy/sg.sh plan FILE [BEFORE]   what applying it would change
#   sudo ./deploy/sg.sh apply FILE [BEFORE]  the same, asks, then stores it
# BEFORE is what the file was made from, FILE.before if it is not named. When the server has something else by now, nothing is applied.
set -euo pipefail
cmd=${1:-} file=${2:-}
[[ $cmd =~ ^(pull|plan|apply)$ && -n $file && ( $# == 2 || ( $# == 3 && $cmd != pull ) ) ]] || { echo "usage: $0 pull FILE | plan FILE [BEFORE] | apply FILE [BEFORE]" >&2; exit 2; }
before=${3:-$file.before}
dir=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)

in_app() { docker compose --project-directory "$dir" exec "$@"; }
put() { in_app -T sitegarden sh -c 'umask 077; mkdir -p /tmp/sg && cat > "/tmp/sg/$1"' sh "$1" < "$2"; }
sg() {
  local tty=
  [[ -t 0 ]] || tty=-T
  # shellcheck disable=SC2016,SC2086 # for the shell in the container
  in_app $tty sitegarden sh -c '
    token=${SITEGARDEN_API_TOKEN:-}
    if [ -z "$token" ] && [ -n "${SITEGARDEN_API_TOKEN_FILE:-}" ]; then token=$(cat "$SITEGARDEN_API_TOKEN_FILE"); fi
    if [ -z "$token" ]; then echo "the server has no token of its own yet, see README, The server'\''s own token" >&2; exit 4; fi
    umask 077; mkdir -p /tmp/sg
    SITEGARDEN_TOKEN=$token SITEGARDEN_CONFIG=/tmp/sg/sitegarden.yaml exec node --import tsx server/sg.ts "$@"' sh "$@"
}

version=$(in_app -T sitegarden node -p "require('/app/package.json').version" </dev/null)
[[ $(printf '%s\n' 1.13.0 "$version" | sort -V | head -1) == 1.13.0 ]] || { echo "sitegarden is $version here, and this needs 1.13.0: update the app first" >&2; exit 1; }

if [[ $cmd == pull ]]; then
  [[ ! -e $file ]] || { echo "$file is there already: choose another name, or remove it" >&2; exit 1; }
  sg pull --force </dev/null >&2
  in_app -T sitegarden cat /tmp/sg/sitegarden.yaml </dev/null > "$before"
  cp "$before" "$file"
  echo "wrote $file"
else
  [[ -f $file ]] || { echo "there is no $file" >&2; exit 2; }
  [[ -f $before ]] || { echo "what was $file made from? Name the file that \"pull\" wrote: $0 $cmd $file BEFORE" >&2; exit 2; }
  put sitegarden.yaml "$file"
  put before.yaml "$before"
  if [[ $cmd == plan ]]; then sg plan --base /tmp/sg/before.yaml
  else
    sg apply --no-wait --base /tmp/sg/before.yaml # drawing can take long, and the file is the server's as soon as it is stored
    cp "$file" "$file.before"
  fi
fi
