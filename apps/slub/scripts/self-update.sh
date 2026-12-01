#!/bin/zsh
# Local slub branch only; builds never run in the owner's checkout.
set -euo pipefail
SCRIPT="${0:A}"
SLUB_HOME="$HOME/.slub"
APP="/Applications/Slub Code.app"
ACTION=tick
HEALTH_TIMEOUT=90
while (( $# )); do
  case "$1" in
    --home|--app) (( $# >= 2 )) || exit 2; if [[ "$1" == --home ]]; then SLUB_HOME="${2:A}"; else APP="${2:A}"; fi; shift 2 ;;
    --install|--uninstall|--now|--status|--install-now) ACTION="${1#--}"; shift ;;
    --health-timeout) (( $# >= 2 )) || exit 2; HEALTH_TIMEOUT="$2"; shift 2 ;;
    *) echo "Usage: $0 [--install|--uninstall|--now|--status|--install-now] [--home data-dir] [--app app-path]" >&2; exit 2 ;;
  esac
done
[[ "$HEALTH_TIMEOUT" == <-> ]] && (( HEALTH_TIMEOUT >= 1 && HEALTH_TIMEOUT <= 90 )) || exit 2
export PATH="$HOME/.local/share/vite-plus/fallback-bin:$HOME/.bun/bin:/opt/homebrew/bin:$PATH"
WORK="$SLUB_HOME/self-update"
STATUS="${SLUB_HOME:h}/.local/state/selfupdate/slub-code.json"
PLIST="$HOME/Library/LaunchAgents/cc.slub.self-update.plist"
LABEL="gui/$(id -u)/cc.slub.self-update"
mkdir -p "$WORK" "${STATUS:h}"

write_status() {
  python3 -c 'import json,os,sys,time
f,st,m=sys.argv[1:]; p=f+".next"
with open(p,"w") as out: json.dump(dict(name="Slub Code",id="ca.mattmurphy.slub",state=st,message=m,since=int(time.time())),out)
os.replace(p,f)' "$STATUS" "$1" "$2"
}
put() { print -r -- "$2" > "$WORK/$1.next"; mv "$WORK/$1.next" "$WORK/$1"; }
read_field() { python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))[sys.argv[2]])' "$1" "$2"; }
if [[ "$ACTION" == status ]]; then
  [[ ! -f "$STATUS" ]] || cat "$STATUS"
  exit 0
fi
if [[ "$ACTION" == uninstall ]]; then
  launchctl bootout "$LABEL" 2>/dev/null || true
  if [[ -e "$PLIST" ]]; then mkdir -p "$HOME/.Trash"; mv "$PLIST" "$HOME/.Trash/cc.slub.self-update.$(date +%s).plist"; fi
  exit 0
fi
if [[ "$ACTION" == install ]]; then
  mkdir -p "${PLIST:h}"
  python3 -c 'import plistlib,sys
f,script,home,app,path,log=sys.argv[1:]
with open(f,"wb") as out: plistlib.dump(dict(Label="cc.slub.self-update",ProgramArguments=["/bin/zsh",script,"--home",home,"--app",app],StartInterval=300,RunAtLoad=False,EnvironmentVariables=dict(PATH=path),StandardOutPath=log,StandardErrorPath=log),out)' "$PLIST" "$SCRIPT" "$SLUB_HOME" "$APP" "$PATH" "$SLUB_HOME/self-update.log"
  launchctl bootout "$LABEL" 2>/dev/null || true
  launchctl bootstrap "gui/$(id -u)" "$PLIST"
  exit 0
fi

zmodload zsh/system
# A scheduled tick skips if another holds the lock; a clicked "Restart now" waits briefly
# for a tick in progress so the click isn't silently dropped.
LOCK_WAIT=0
[[ "$ACTION" != install-now ]] || LOCK_WAIT=120
: >> "$SLUB_HOME/self-update.lock"
zsystem flock -t $LOCK_WAIT -f update_fd "$SLUB_HOME/self-update.lock" || exit 0
: >> "$SLUB_HOME/rebuild.lock"
# Hold both locks for the entire tick: a manual rebuild must not race the swap.
zsystem flock -t $LOCK_WAIT -f rebuild_fd "$SLUB_HOME/rebuild.lock" || exit 0
exec >> "$SLUB_HOME/self-update.log" 2>&1
COMMIT=""
TRAPEXIT() {
  local result=$?
  if (( result != 0 )); then
    write_status failed "Slub Code update failed; see $SLUB_HOME/self-update.log"
    [[ -z "$COMMIT" ]] || put last-commit "$COMMIT"
  fi
}

safe_to_swap() {
  local busy idle front
  busy=$(sqlite3 -readonly "file:$SLUB_HOME/userdata/statev2.sqlite?mode=ro" "select count(*) from orchestration_v2_projection_runs where status in ('queued','preparing','starting','running','waiting')") || return 1
  [[ "$busy" == 0 ]] || return 1
  idle=$(ioreg -c IOHIDSystem | awk '/HIDIdleTime/ {print int($NF/1000000000); exit}')
  [[ "$idle" == <-> ]] && (( idle >= 600 )) && return 0
  front=$(osascript -e 'tell application "System Events" to get bundle identifier of first application process whose frontmost is true') || return 1
  [[ -n "$front" && "$front" != ca.mattmurphy.slub ]]
}
healthy() {
  # Runtime metadata is atomic, but can still be from the app we just quit.
  python3 -c 'import json,os,sys,urllib.request
try:
 s=json.load(open(sys.argv[1])); p=s["pid"]; port=s["port"]
 assert isinstance(p,int) and p>0 and isinstance(port,int) and 0<port<65536
 assert s["startedAt"] != sys.argv[2]
 os.kill(p,0)
 with urllib.request.urlopen("http://127.0.0.1:%d/"%port,timeout=2) as r: assert r.status==200
except Exception: sys.exit(1)' "$SLUB_HOME/userdata/server-runtime.json" "$OLD_START"
}
finish_pending() {
  local package backup old_start
  package=$(<"$WORK/pending-package")
  [[ -d "$package" ]] || { echo "Pending package is missing: $package"; return 1; }
  # A receipt means a previous tick stopped during a swap. Recover before doing anything else.
  if [[ ! -s "$WORK/previous-app" ]]; then
    if [[ "$ACTION" != install-now ]] && ! safe_to_swap; then write_status waiting "Slub Code update ready; installs once no threads are running and Slub Code is in the background"; return 0; fi
    OLD_START=$(read_field "$SLUB_HOME/userdata/server-runtime.json" startedAt 2>/dev/null || true)
    put old-start "$OLD_START"
    write_status updating "Installing Slub Code in the background"
    if ! "$TREE/apps/slub/scripts/switch-over.sh" --detached --background --home "$SLUB_HOME" --app "$APP" --package "$package" --previous-file "$WORK/previous-app"; then
      [[ -s "$WORK/previous-app" ]] || return 1
    fi
  fi
  OLD_START=$(<"$WORK/old-start")
  local deadline=$(( SECONDS + HEALTH_TIMEOUT ))
  while (( SECONDS < deadline )); do
    if healthy; then
      put last-commit "$COMMIT"
      mv "$WORK/pending-commit" "$WORK/handled-commit"
      mv "$WORK/previous-app" "$WORK/last-previous-app"
      write_status updated "Slub Code updated"
      return 0
    fi
    sleep 2
  done
  backup=$(<"$WORK/previous-app")
  [[ -d "$backup" ]] || { echo "Rollback app is missing: $backup"; return 1; }
  echo "New server did not answer in 90 seconds; restoring $backup"
  "$TREE/apps/slub/scripts/switch-over.sh" --detached --background --home "$SLUB_HOME" --app "$APP" --package "$backup"
  put last-commit "$COMMIT"
  mv "$WORK/pending-commit" "$WORK/failed-commit"
  mv "$WORK/previous-app" "$WORK/last-previous-app"
  write_status failed "Slub Code update did not start; went back to the previous version"
}

REPO="$HOME/projects/slub-code"
if [[ -f "$SLUB_HOME/owner.json" ]]; then REPO=$(read_field "$SLUB_HOME/owner.json" repo); fi
[[ "$REPO" == /* ]] || { echo "Owner repo must be absolute"; exit 1; }
TREE="${REPO:h}/slub-code-update"
if [[ -f "$WORK/pending-commit" ]]; then
  COMMIT=$(<"$WORK/pending-commit")
  finish_pending
  exit 0
fi
[[ "$ACTION" != install-now ]] || exit 0
COMMIT=$(git -C "$REPO" rev-parse --verify 'refs/heads/slub^{commit}')
[[ ! -f "$WORK/last-commit" || "$(<"$WORK/last-commit")" != "$COMMIT" ]] || exit 0
echo "$(date): updating $COMMIT"
write_status building "Building a Slub Code update"
if [[ ! -e "$TREE" ]]; then git -C "$REPO" worktree add --detach "$TREE" "$COMMIT"; fi
[[ "$(git -C "$TREE" rev-parse --show-toplevel)" == "$TREE" ]] || { echo "Not the updater worktree"; exit 1; }
[[ "$(git -C "$TREE" rev-parse --path-format=absolute --git-common-dir)" == "$(git -C "$REPO" rev-parse --path-format=absolute --git-common-dir)" ]] || { echo "Worktree belongs to another repo"; exit 1; }
git -C "$TREE" checkout --detach "$COMMIT"
# Gitignored build settings live only in the owner's checkout; link, never copy or read.
if [[ -e "$REPO/apps/slub/relay/.env" ]]; then
  mkdir -p "$TREE/apps/slub/relay"
  ln -sfn "$REPO/apps/slub/relay/.env" "$TREE/apps/slub/relay/.env"
fi
LOCK=$(git -C "$TREE" rev-parse HEAD:pnpm-lock.yaml)
if [[ ! -d "$TREE/node_modules" || ! -f "$WORK/lock-blob" || "$(<"$WORK/lock-blob")" != "$LOCK" ]]; then
  (cd "$TREE"; vp i)
  put lock-blob "$LOCK"
fi
cd "$TREE/apps/slub"
KEY=$(bun -e 'import {compatKey} from "./scripts/compatKey.ts"; import m from "./overrides.json"; console.log(compatKey(process.cwd()+"/../..",m.overrides))')
INSTALLED=$(read_field "$APP/Contents/Resources/app/apps/server/dist/client/slub-web.json" key 2>/dev/null || true)
if [[ "$KEY" == "$INSTALLED" ]]; then
  bun run ship-web --home "$SLUB_HOME" --app "$APP"
  put last-commit "$COMMIT"
  write_status updated "Web client updated without restarting"
else
  bun run build
  bun run package
  put pending-package "$(<dist/package-path.txt)"
  put pending-commit "$COMMIT"
  finish_pending
fi
