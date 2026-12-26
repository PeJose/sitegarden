#!/usr/bin/env bash
set -euo pipefail

image=${SITEGARDEN_IMAGE:-ghcr.io/pejose/sitegarden}
dir=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
name=$(basename "$dir")
backups=${SITEGARDEN_BACKUPS:-/var/backups/$name}
unit=sitegarden-update-$name
wait_s=${SITEGARDEN_UPDATE_WAIT:-120}

# Once shielded, docker runs in a session of its own: Ctrl-C or a closed terminal does not reach it.
shielded=
docker() { if [[ -n $shielded ]] && command -v setsid >/dev/null; then setsid -w docker "$@"; else command docker "$@"; fi; }
to_the_end() { trap '' HUP INT TERM; shielded=1; }
compose() { local version=$1; shift; SITEGARDEN_VERSION=$version docker compose --project-directory "$dir" "$@" </dev/null; }
container() { docker compose --project-directory "$dir" ps -aq sitegarden </dev/null; }
say() { echo "[update] $*"; }
status() {
  say "$1 $2"
  docker exec "$(container)" sh -c 'mkdir -p /data/update && echo "$1 $2" > /data/update/status.tmp && mv /data/update/status.tmp /data/update/status' sh "$1" "$2" </dev/null || say "could not record the status"
}
# The version, and "map" when it could load the config (from 1.10.0 on)
running_version() {
  docker exec "$(container)" node -e "fetch('http://127.0.0.1:8787/api/health').then(r=>r.json()).then(j=>console.log(j.version+(j.map===true?' map':'')),()=>process.exit(1))" </dev/null 2>/dev/null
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
volume_tool() { docker run --rm -i --network none --user root --volumes-from "$1" --entrypoint sh "$image:$2" -c "$3"; }
room() {
  local old=$1 need free
  mkdir -p "$backups" && chmod 700 "$backups" || return 1
  need=$(volume_tool "$(container)" "$old" 'du -sk /data | cut -f1' </dev/null)
  free=$(df -Pk "$backups" | awk 'NR==2 {print $4}')
  [[ $need =~ ^[0-9]+$ && $free =~ ^[0-9]+$ ]] || { say "could not tell how much disk space a backup needs"; return 1; }
  ((free > need + 512000)) || { say "not enough disk space for a backup: ${need} KB needed, ${free} KB free"; return 1; }
}
backup() {
  local old=$1 out=$2
  (umask 077; volume_tool "$(container)" "$old" 'tar -C /data -cf - . | gzip -1' </dev/null > "$out.part") && gzip -t "$out.part" && mv "$out.part" "$out"
}
restore() {
  volume_tool "$(container)" "$1" 'find /data -mindepth 1 -delete && gzip -d | tar -C /data -xpf - && rm -f /data/update/request' < "$2"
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
  { echo; } 2>/dev/null || exec >/dev/null 2>&1 # the terminal is gone
  rm -f "$part"
  compose "$version" stop sitegarden || true
  compose "$version" start sitegarden || true
  healthy "$version" || say "sitegarden does not answer yet, look at: docker compose logs sitegarden; start it with: docker compose start sitegarden"
}
has_db() { gzip -t "$1" && tar -tzf "$1" | grep -x './sitegarden.db' >/dev/null; } # not grep -q: it would stop reading, and tar would fail for it
app_version() { docker exec "$(container)" node -p "require('/app/package.json').version" </dev/null; }
# Also of one that does not run: a backup may be wanted, or put back, just because it does not start.
image_version() { docker run --rm --network none --entrypoint node "$(docker inspect -f '{{.Image}}' "$(container)")" -p "require('/app/package.json').version" </dev/null; }
# By hand, and never removed by this script. Leaves the app stopped; the way out starts it. Sets version and file, which put_back needs too.
save() {
  lock || return 1
  find "$backups" -maxdepth 1 -name '*.tar.gz.part' -delete # of one that was killed
  version=$(app_version 2>/dev/null || image_version) || true
  [[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { say "there is no sitegarden here"; return 1; }
  docker tag "$(docker inspect -f '{{.Image}}' "$(container)")" "$image:$version"
  room "$version" || return 1
  file=$backups/manual-$version-$(date -u +%Y%m%dT%H%M%SZ).tar.gz
  trap "$(printf 'revive %q %q' "$version" "$file.part")" EXIT
  trap 'exit 1' HUP INT TERM
  compose "$version" stop sitegarden
  backup "$version" "$file" || { say "the backup failed"; return 1; }
  has_db "$file" || { rm -f "$file"; say "the backup has no database in it, so it was removed"; return 1; }
  say "backup of $version: $file ($(du -h "$file" | cut -f1))"
}
# Puts a backup back. What is there now is backed up first, and comes back when this fails.
put_back() {
  local old=${1:-} version file
  [[ -f $old ]] && has_db "$old" || { say "this is no backup of sitegarden: ${old:-(name the file)}"; return 1; }
  version=$(app_version 2>/dev/null || image_version) || { say "there is no sitegarden here"; return 1; }
  if [[ $(basename "$old") =~ ^manual-([0-9.]+)- && $(printf '%s\n' "$version" "${BASH_REMATCH[1]}" | sort -V | tail -1) != "$version" ]]; then
    say "it is from the newer version ${BASH_REMATCH[1]}: update sitegarden first"
    return 1
  fi
  save || return 1
  to_the_end
  if restore "$version" "$old"; then say "put back: $old"; return 0; fi
  say "that failed, so what was there before comes back"
  restore "$version" "$file" || { trap - EXIT; say "that failed too, sitegarden stays stopped; its data is in $file"; }
  return 1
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
  [[ $new =~ ^[0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5}$ ]] || { say "ignored a request that is not a version"; return 1; }
  old=$(app_version)
  [[ $old =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { say "unknown running version"; return 1; }
  [[ $new != "$old" && $(printf '%s\n' "$old" "$new" | sort -V | tail -1) == "$new" ]] || { say "ignored $new: not newer than $old"; return 1; }
  lock || { status failed "$new"; return 1; }

  had=$(running_version || true) # a config that did not load before is no reason to go back
  had=${had#"$old"}

  status updating "$new"
  docker tag "$(docker inspect -f '{{.Image}}' "$(container)")" "$image:$old"
  # While the app still runs, and again when the image has taken its part.
  room "$old" || { status failed "$new"; return 1; }
  compose "$new" pull -q sitegarden || { status nopull "$new"; return 1; }
  room "$old" || { status failed "$new"; return 1; }

  file=$backups/before-$new-$(date -u +%Y%m%dT%H%M%SZ).tar.gz
  trap "$(printf 'revive %q %q; status failed %q' "$old" "$file.part" "$new")" EXIT
  trap 'exit 1' HUP INT TERM
  compose "$old" stop sitegarden
  if ! backup "$old" "$file"; then
    to_the_end
    trap - EXIT
    compose "$old" up -d sitegarden
    status failed "$new"
    return 1
  fi
  to_the_end # from here on there is always a version that comes up
  trap - EXIT
  if compose "$new" up -d sitegarden && healthy "$new" "$had"; then
    docker tag "$image:$new" "$image:latest"
    status "done" "$new"
    tidy "$old" "$new"
    return 0
  fi

  say "$new did not come up, going back to $old"
  docker logs --tail 30 "$(container)" 2>&1 | sed 's/^/  /' || true
  compose "$old" stop sitegarden || true
  restore "$old" "$file" || { say "could not restore the data, sitegarden stays stopped; the backup is $file"; return 1; }
  compose "$old" up -d sitegarden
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
    backup) save ;;
    restore) put_back "${2:-}" ;;
    install) install ;;
    uninstall) uninstall ;;
    *) echo "usage: $0 [check|backup|restore FILE|install|uninstall]" >&2; exit 2 ;;
  esac
}
main "$@"
exit
