#!/usr/bin/env bash
set -euo pipefail

image=${SITEGARDEN_IMAGE:-ghcr.io/pejose/sitegarden}
dir=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
name=$(basename "$dir")
backups=${SITEGARDEN_BACKUPS:-/var/backups/$name}
unit=sitegarden-update-$name
wait_s=${SITEGARDEN_UPDATE_WAIT:-120}

# Once shielded, docker runs in a session of its own: Ctrl-C or a closed terminal does not reach it.
shielded='' limit=''
docker() {
  local before=
  [[ -z $limit ]] || ! command -v timeout >/dev/null || before="timeout -k 5 $limit"
  [[ -z $shielded ]] || ! command -v setsid >/dev/null || before="setsid -w $before"
  # shellcheck disable=SC2086 # words, or nothing
  command $before docker "$@"
}
to_the_end() { trap '' HUP INT TERM PIPE; shielded=1; }

# The terminal may be closed at any time. Nothing that is said may end this script then, so docker does not write to the terminal itself where it matters.
say() { echo "[update] $*" 2>/dev/null || true; }
relay() { cat 2>/dev/null || cat >/dev/null; }

# In what is called with "if", "||" or "&&", a command that fails does not end the script. Each one there has to be looked at.
compose() { local version=$1; shift; SITEGARDEN_VERSION=$version docker compose --project-directory "$dir" "$@" </dev/null 2>&1 | relay; }
container() { docker compose --project-directory "$dir" ps -aq sitegarden </dev/null; }
status() {
  say "$1 $2"
  docker exec "$(container)" sh -c 'mkdir -p /data/update && echo "$1 $2" > /data/update/status.tmp && mv /data/update/status.tmp /data/update/status' sh "$1" "$2" </dev/null 2>/dev/null || say "could not record the status"
}
# The version, and "map" when it could load the config (from 1.10.0 on)
running_version() {
  limit=20 docker exec "$(container)" node -e "fetch('http://127.0.0.1:8787/api/health').then(r=>r.json()).then(j=>console.log(j.version+(j.map===true?' map':'')),()=>process.exit(1))" </dev/null 2>/dev/null
}
healthy() {
  local version=$1 map=${2:-} answer deadline=$((SECONDS + wait_s))
  while ((SECONDS < deadline)); do
    answer=$(running_version || true)
    [[ $answer == "$version map" || ( $answer == "$version" && -z $map ) ]] && return 0
    sleep 2
  done
  return 1
}
is_version() { [[ $1 =~ ^[0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5}$ ]]; }
newest() { printf '%s\n' "$@" | sort -V | tail -1; }
# From the image, as the app may not run: a backup may be wanted, or put back, just because it does not start.
app_version() { docker run --rm --network none --entrypoint node "$(docker inspect -f '{{.Image}}' "$(container)")" -p "require('/app/package.json').version" </dev/null; }
keep_image() { docker tag "$(docker inspect -f '{{.Image}}' "$(container)")" "$image:$1"; }
volume_tool() { docker run --rm -i --network none --user root --volumes-from "$1" --entrypoint sh "$image:$2" -c "$3"; }
room() {
  local old=$1 need free
  mkdir -p "$backups" && chmod 700 "$backups" || return 1
  need=$(volume_tool "$(container)" "$old" 'du -sk /data | cut -f1' </dev/null)
  free=$(df -Pk "$backups" | awk 'NR==2 {print $4}')
  [[ $need =~ ^[0-9]+$ && $free =~ ^[0-9]+$ ]] || { say "could not tell how much disk space a backup needs"; return 1; }
  ((free > need + 512000)) || { say "not enough disk space for a backup: ${need} KB needed, ${free} KB free"; return 1; }
}
# Nothing may write to the data while it is packed or replaced, so this looks for itself whether the app is really down.
halt() {
  compose "$1" stop sitegarden && [[ $(docker inspect -f '{{.State.Status}}' "$(container)") =~ ^(exited|created)$ ]] || { say "sitegarden could not be stopped"; return 1; }
}
backup() {
  local old=$1 out=$2
  halt "$old" || return 1
  (umask 077; volume_tool "$(container)" "$old" 'tar -C /data -cf - .' </dev/null | gzip -1 > "$out.part") && gzip -t "$out.part" && mv "$out.part" "$out"
}
restore() {
  halt "$1" || return 1
  { gzip -dc < "$2" | volume_tool "$(container)" "$1" 'find /data -mindepth 1 -delete && tar -C /data -xpf - && rm -f /data/update/request'; } 2>&1 | relay
}
# One at a time: a backup by hand and an update both stop the app. The lock ends with this script.
lock() {
  mkdir -p "$backups" && chmod 700 "$backups" && exec 9> "$backups/.lock" || return 1
  ! command -v flock >/dev/null || flock -w 900 9 || { say "an update or a backup is still under way"; return 1; }
}
# For the way out after the app was stopped, also after Ctrl-C. An interrupted "stop" goes on in Docker, so it is waited for: a start before its end would come to nothing.
revive() {
  local version=$1 part=$2
  to_the_end
  rm -f "$part"
  compose "$version" stop sitegarden || true
  compose "$version" start sitegarden || true
  healthy "$version" || say "sitegarden does not answer yet, look at: docker compose logs sitegarden; start it with: docker compose start sitegarden"
}

# By hand. Takes the lock and sets version, for the three below.
begin() {
  lock || return 1
  version=$(app_version) && is_version "$version" && keep_image "$version" || { say "there is no sitegarden here"; return 1; }
}
has_db() { gzip -t < "$1" && tar -tz < "$1" | grep -x './sitegarden.db' >/dev/null; } # not grep -q: it would stop reading, and tar would fail for it
# Never removed by this script. Sets file, and leaves the app stopped: the way out starts it.
save() {
  local empty=${1:-}
  find "$backups" -maxdepth 1 -name '*.tar.gz.part' -delete # of one that was killed
  room "$version" || return 1
  file=$backups/manual-$version-$(date -u +%Y%m%dT%H%M%SZ).tar.gz
  trap "$(printf 'revive %q %q' "$version" "$file.part")" EXIT
  trap 'exit 1' HUP INT TERM PIPE
  backup "$version" "$file" || { say "the backup failed"; return 1; }
  if ! has_db "$file"; then
    rm -f "$file"
    [[ $empty == may-be-empty ]] || { say "the backup has no database in it, so it was removed"; return 1; }
    file=
    say "there is no database here now, so there is nothing to keep"
    return 0
  fi
  say "backup of $version: $file ($(du -h "$file" | cut -f1))"
}
# The version that wrote a backup, from its database, as the file may have any name. "null": too old to say.
made_by() {
  gzip -dc < "$1" | docker run --rm -i --network none --entrypoint sh "$image:$2" -c 'mkdir /tmp/look && tar -C /tmp/look -xf - --wildcards "./sitegarden.db*" && node -e "
    const db = new (require(\"node:sqlite\").DatabaseSync)(\"/tmp/look/sitegarden.db\")
    db.prepare(\"SELECT count(*) FROM config_revs\").get()
    console.log(JSON.parse(db.prepare(\"SELECT value FROM kv WHERE plugin = ? AND key = ?\").get(\"core\", \"version\")?.value ?? \"null\"))"' 2>/dev/null
}
# Puts a backup back. What is there now is backed up first, and comes back when this fails.
put_back() {
  local old=${1:-} was
  [[ -f $old ]] && has_db "$old" || { say "this is no backup of sitegarden: ${old:-(name the file)}"; return 1; }
  begin || return 1
  was=$(made_by "$old" "$version") || { say "the database in it cannot be read: $old"; return 1; }
  if is_version "$was" && [[ $(newest "$was" "$version") != "$version" ]]; then
    say "it is from the newer version $was: update sitegarden first"
    return 1
  fi
  save may-be-empty || return 1
  to_the_end
  if restore "$version" "$old" && compose "$version" start sitegarden && healthy "$version"; then
    trap - EXIT
    say "put back: $old"
    return 0
  fi
  if [[ -z $file ]]; then
    trap - EXIT
    compose "$version" stop sitegarden || true
    say "that failed, and there was nothing before that could come back. sitegarden stays stopped"
    return 1
  fi
  say "that failed, or sitegarden does not answer with it, so what was there before comes back"
  if restore "$version" "$file"; then
    say "it is back, and also in $file"
  else
    trap - EXIT
    say "that failed too. Do not start sitegarden, first run as root: $dir/deploy/update.sh restore $file"
  fi
  return 1
}
# After a change of docker-compose.override.yml. Compose by itself would take the image "latest", which may be another version than the one that runs.
recreate() {
  begin || return 1
  docker tag "$image:$version" "$image:latest" || return 1
  to_the_end
  compose "$version" up -d --no-deps sitegarden && healthy "$version" || { say "sitegarden does not answer, look at: docker compose logs sitegarden"; return 1; }
  say "$version runs"
}
tidy() {
  local old=$1 new=$2 tag
  find "$backups" -maxdepth 1 -name '*.tar.gz.part' -delete
  find "$backups" -maxdepth 1 -name 'before-*.tar.gz' -printf '%T@ %p\n' | sort -rn | tail -n +3 | cut -d' ' -f2- | xargs -r -d '\n' rm -f
  docker images "$image" --format '{{.Tag}}' | while read -r tag; do
    [[ $tag =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && $tag != "$old" && $tag != "$new" ]] && docker rmi "$image:$tag" >/dev/null 2>&1
    true
  done
}

update() {
  local new=$1 old file had
  is_version "$new" || { say "ignored a request that is not a version"; return 1; }
  old=$(app_version) && is_version "$old" || { say "unknown running version"; return 1; }
  [[ $new != "$old" && $(newest "$old" "$new") == "$new" ]] || { say "ignored $new: not newer than $old"; return 1; }
  lock || { status failed "$new"; return 1; }

  had=$(running_version || true) # a config that did not load before is no reason to go back
  had=${had#"$old"}

  trap "$(printf 'to_the_end; status failed %q' "$new")" EXIT
  trap 'exit 1' HUP INT TERM PIPE
  status updating "$new"
  # Room is looked for while the app still runs, and again when the image has taken its part.
  keep_image "$old" && room "$old" || return 1
  compose "$new" pull -q sitegarden || { trap - EXIT; status nopull "$new"; return 1; }
  room "$old" || return 1

  file=$backups/before-$new-$(date -u +%Y%m%dT%H%M%SZ).tar.gz
  trap "$(printf 'revive %q %q; status failed %q' "$old" "$file.part" "$new")" EXIT
  backup "$old" "$file" || { say "the backup failed"; return 1; }
  to_the_end # from here on there is always a version that comes up
  trap - EXIT
  if compose "$new" up -d sitegarden && healthy "$new" "$had"; then
    docker tag "$image:$new" "$image:latest" || true
    status "done" "$new"
    tidy "$old" "$new" || true
    return 0
  fi

  say "$new did not come up, going back to $old"
  docker logs --tail 30 "$(container)" 2>&1 | sed 's/^/  /' | relay || true
  if ! restore "$old" "$file"; then
    say "could not put the data back. Do not start sitegarden; in $dir run as root: SITEGARDEN_VERSION=$old docker compose up --no-start --no-deps sitegarden && ./deploy/update.sh restore $file"
    return 1
  fi
  compose "$old" up -d sitegarden || true
  healthy "$old" || say "$old does not answer either; the data from before the update is in $file"
  status rolledback "$new"
  return 1
}

install() {
  ((EUID == 0)) || { echo "run it as root" >&2; exit 1; }
  cat > "/etc/systemd/system/$unit.service" <<UNIT
[Unit]
Description=Update sitegarden in $dir when its settings page asks for it
After=docker.service
Requires=docker.service

[Service]
Type=oneshot
ExecStart="$dir/deploy/update.sh"
TimeoutStartSec=30min
# A shutdown lets an update go to its end: only this script is told, not the docker commands it waits for.
KillMode=mixed
TimeoutStopSec=10min
UNIT
  cat > "/etc/systemd/system/$unit.timer" <<UNIT
[Unit]
Description=Look for a sitegarden update request every minute

[Timer]
OnBootSec=2min
OnUnitInactiveSec=1min
AccuracySec=15s

[Install]
WantedBy=timers.target
UNIT
  systemctl daemon-reload
  systemctl enable --now "$unit.timer"
  systemctl start "$unit.service"
  echo "installed: $unit.timer; logs: journalctl -u $unit"
}
uninstall() {
  systemctl disable --now "$unit.timer"
  rm -f "/etc/systemd/system/$unit.service" "/etc/systemd/system/$unit.timer"
  systemctl daemon-reload
}
check() {
  local id asked
  id=$(docker compose --project-directory "$dir" ps -q --status running sitegarden </dev/null)
  [[ -n $id ]] || { say "sitegarden is not running"; exit 0; }
  asked=$(docker exec "$id" sh -c 'mkdir -p /data/update && touch /data/update/agent && if [ -f /data/update/request ]; then head -c 64 /data/update/request; rm -f /data/update/request; fi' </dev/null)
  if [[ -n $asked ]]; then update "$asked"; fi
}

main() {
  case ${1:-check} in
    check) check ;;
    backup) begin && save ;;
    restore) put_back "${2:-}" ;;
    recreate) recreate ;;
    install) install ;;
    uninstall) uninstall ;;
    *) echo "usage: $0 [check|backup|restore FILE|recreate|install|uninstall]" >&2; exit 2 ;;
  esac
}
main "$@"
exit
