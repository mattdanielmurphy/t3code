#!/bin/zsh
# Builds every new commit on the local slub branch (never in the owner's checkout) and keeps the
# newest package ready, so Update and Restart buttons only install. --install-now means "install the
# newest when ready and no turns are active".
set -euo pipefail
# Started from Slub's own server, this inherits ELECTRON_RUN_AS_NODE=1; `open` passes it on and the
# relaunched app then runs as plain Node and exits at once, which looked like a failed update.
unset ELECTRON_RUN_AS_NODE
SCRIPT="${0:A}"
SLUB_HOME="$HOME/.slub"
APP="/Applications/Slub Code.app"
ACTION=tick
HEALTH_TIMEOUT=90
SETTLE=60
while (( $# )); do
  case "$1" in
    --home|--app) (( $# >= 2 )) || exit 2; if [[ "$1" == --home ]]; then SLUB_HOME="${2:A}"; else APP="${2:A}"; fi; shift 2 ;;
    --install|--uninstall|--now|--check|--status|--install-now|--install-if-idle) ACTION="${1#--}"; shift ;;
    --health-timeout) (( $# >= 2 )) || exit 2; HEALTH_TIMEOUT="$2"; shift 2 ;;
    --settle) (( $# >= 2 )) || exit 2; SETTLE="$2"; shift 2 ;;
    *) echo "Usage: $0 [--install|--uninstall|--now|--check|--status|--install-now|--install-if-idle] [--home data-dir] [--app app-path]" >&2; exit 2 ;;
  esac
done
[[ "$HEALTH_TIMEOUT" == <-> ]] && (( HEALTH_TIMEOUT >= 1 && HEALTH_TIMEOUT <= 90 )) || exit 2
[[ "$SETTLE" == <-> ]] || exit 2
export PATH="$HOME/.local/share/vite-plus/fallback-bin:$HOME/.bun/bin:/opt/homebrew/bin:$PATH"
WORK="$SLUB_HOME/self-update"
STATUS="${SLUB_HOME:h}/.local/state/selfupdate/slub-code.json"
PLIST="$HOME/Library/LaunchAgents/cc.slub.self-update.plist"
LABEL="gui/$(id -u)/cc.slub.self-update"

write_status() {
  python3 -c 'import json,os,sys,time
f,st,m,pending,reason=sys.argv[1:]; p=f+".next"
since=int(os.stat(pending).st_mtime if st=="waiting" and os.path.exists(pending) else time.time())
with open(p,"w") as out: json.dump(dict(name="Slub Code",id="ca.mattmurphy.slub",state=st,message=m,since=since,reason=reason),out)
os.replace(p,f)' "$STATUS" "$1" "$2" "$WORK/pending-commit" "${3:-}"
}
put() { print -r -- "$2" > "$WORK/$1.next"; mv "$WORK/$1.next" "$WORK/$1"; }
discard() {
  local file
  for file in "$@"; do
    [[ ! -e "$WORK/$file" ]] || mv "$WORK/$file" "$WORK/discarded-$file"
  done
}
# Notifications run only while an install is queued, so quiet ticks stay quiet.
notify() { if [[ -f "$WORK/install-when-ready" ]]; then osascript -e "display notification \"$1\" with title \"Slub Code\"" || true; fi; }
repo_path() {
  REPO="$HOME/projects/slub-code"
  if [[ -f "$SLUB_HOME/owner.json" ]]; then REPO=$(read_field "$SLUB_HOME/owner.json" repo); fi
  [[ "$REPO" == /* ]] || { echo "Owner repo must be absolute"; return 1; }
}
read_field() { python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))[sys.argv[2]])' "$1" "$2"; }
head_commit() { git -C "$REPO" rev-parse --verify 'refs/heads/slub^{commit}'; }
# The commit a build was made from: the stamp's full hash, else the short hash ending the older stamp.
stamp_commit() {
  python3 -c 'import json,re,sys
try:
 s=json.load(open(sys.argv[1])); c=s.get("commit")
 if not isinstance(c,str) or not re.fullmatch("[0-9a-f]{40}",c):
  m=re.search(r" · ([0-9a-f]{7,40})\+?$",s.get("stamp","")); c=m[1] if m else ""
 print(c)
except (OSError,ValueError): pass' "$1"
}
# True when commit $1 is already part of the build made from commit $2.
contains() { [[ -n "$2" ]] && git -C "$REPO" merge-base --is-ancestor "$1" "$2" 2>/dev/null; }
# Whether build $2 has everything in commit $1 that reaches the app. Markdown never does (package.ts
# ignores it too), so a docs-only commit must not throw away a finished package or start a rebuild
# (2026-12-22: a queued idea discarded a signed update that was waiting for agents to finish).
carries() {
  contains "$1" "$2" && return 0
  [[ -n "$2" ]] || return 1
  local changed
  changed=$(git -C "$REPO" diff --name-only --no-renames "$2...$1" 2>/dev/null) || return 1
  [[ -n "$changed" ]] && ! print -r -- "$changed" | grep -qvE '\.md"?$'
}

# A renderer alone cannot satisfy an outstanding native release. An old link
# left behind by a different app is not evidence that this client is served.
web_only_commit() {
  local web="$SLUB_HOME/web/current" key
  [[ -L "$web" && -f "$web/index.html" ]] || return 0
  key=$(read_field "$APP/Contents/Resources/app/apps/server/dist/client/slub-web.json" key 2>/dev/null || true)
  [[ -n "$key" && "$key" == "$(read_field "$web/slub-web.json" key 2>/dev/null || true)" ]] || return 0
  [[ -z "$(read_field "$web/slub-web.json" targetKey 2>/dev/null || true)" ]] || return 0
  stamp_commit "$web/slub-web.json"
}

# Report the same local branch and package the idle updater considers. This exits
# before creating state, taking locks, building, or entering the swap path.
if [[ "$ACTION" == check ]]; then
  repo_path
  commit=$(head_commit)
  installed=$(stamp_commit "$APP/Contents/Resources/app/apps/server/dist/client/slub-web.json")
  shipped=$(web_only_commit)
  if [[ -s "$WORK/pending-commit" && -s "$WORK/pending-package" &&
        "$(<"$WORK/pending-commit")" == "$commit" ]] && ! contains "$commit" "$installed"; then
    package=$(<"$WORK/pending-package")
    if contains "$commit" "$(stamp_commit "$package/Contents/Resources/app/apps/server/dist/client/slub-web.json")"; then
      print ready
      exit 0
    fi
  fi
  if contains "$commit" "$installed" || contains "$commit" "$shipped"; then
    print current
  elif [[ -s "$WORK/last-commit" && "$(<"$WORK/last-commit")" == "$commit" &&
          "$(read_field "$STATUS" state 2>/dev/null || true)" == failed ]]; then
    print failed
  else
    print available
  fi
  exit 0
fi

mkdir -p "$WORK" "${STATUS:h}"
if [[ "$ACTION" == status ]]; then
  [[ ! -f "$STATUS" ]] || cat "$STATUS"
  exit 0
fi
if [[ "$ACTION" == uninstall ]]; then
  launchctl bootout "$LABEL" 2>/dev/null || true
  # This script wrote the plist and --install writes it again, so it is deleted, not trashed.
  rm -f "$PLIST"
  exit 0
fi
if [[ "$ACTION" == install ]]; then
  repo_path
  WATCH="$(git -C "$REPO" rev-parse --path-format=absolute --git-common-dir)/logs/refs/heads/slub"
  mkdir -p "${PLIST:h}"
  python3 -c 'import plistlib,sys
f,script,home,app,path,log,watch=sys.argv[1:]
with open(f,"wb") as out: plistlib.dump(dict(Label="cc.slub.self-update",ProgramArguments=["/bin/zsh",script,"--home",home,"--app",app],StartInterval=300,WatchPaths=[watch],RunAtLoad=False,EnvironmentVariables=dict(PATH=path),StandardOutPath=log,StandardErrorPath=log),out)' "$PLIST" "$SCRIPT" "$SLUB_HOME" "$APP" "$PATH" "$SLUB_HOME/self-update.log" "$WATCH"
  launchctl bootout "$LABEL" 2>/dev/null || true
  launchctl bootstrap "gui/$(id -u)" "$PLIST"
  exit 0
fi

zmodload zsh/system
INSTALL_NOW=false
if [[ "$ACTION" == install-now ]]; then
  INSTALL_NOW=true
  put install-when-ready yes
fi
: >> "$SLUB_HOME/self-update.lock"
# A quick tick may have checked the flag just before it was set, so an install click waits briefly
# for it to finish; a tick that is building sees the flag afterwards and installs.
LOCK_WAIT=0
if $INSTALL_NOW || [[ "$ACTION" == install-if-idle ]]; then LOCK_WAIT=${SLUB_INSTALL_LOCK_WAIT:-15}; fi
zsystem flock -t $LOCK_WAIT -f update_fd "$SLUB_HOME/self-update.lock" || {
  notify "Slub Code will update after the build and active threads finish"
  exit 0
}
: >> "$SLUB_HOME/rebuild.lock"
zsystem flock -t 0 -f rebuild_fd "$SLUB_HOME/rebuild.lock" || exit 0
source "${SCRIPT:h}/bound-log.sh"
slub_bound_log "$SLUB_HOME/self-update.log" || echo "Could not trim the Slub update log" >&2
exec >> "$SLUB_HOME/self-update.log" 2>&1
COMMIT=""
TRAPEXIT() {
  local result=$?
  if (( result != 0 )); then
    discard install-when-ready
    write_status failed "Slub Code update failed; see $SLUB_HOME/self-update.log"
    [[ -z "$COMMIT" ]] || put last-commit "$COMMIT"
  fi
}

no_active_runs() {
  # Quit Completely lasts until the next manual launch or login, even across new builds.
  WAIT_REASON=quit
  [[ ! -s "$SLUB_HOME/menu-bar-quit" ]] || return 1
  WAIT_REASON=unknown
  local busy
  # A held message survives a restart and needs an explicit resume before it can run.
  busy=$(sqlite3 -readonly "file:$SLUB_HOME/userdata/statev2.sqlite?mode=ro" \
    "select count(*) from orchestration_v2_projection_runs
     where status in ('preparing','starting','running','waiting')
       or (status = 'queued' and json_extract(payload_json, '\$.queueHeld') is not 1)") || return 1
  WAIT_REASON=work
  [[ "$busy" == 0 ]]
}
safe_to_swap() {
  no_active_runs || return 1
  [[ "$ACTION" != install-if-idle && ! -f "$WORK/install-when-ready" ]] || return 0
  WAIT_REASON=foreground
  local idle front
  idle=$(ioreg -c IOHIDSystem | awk '/HIDIdleTime/ {print int($NF/1000000000); exit}')
  [[ "$idle" == <-> ]] && (( idle >= 600 )) && return 0
  front=$(osascript -e 'tell application "System Events" to get bundle identifier of first application process whose frontmost is true') || return 1
  [[ -n "$front" && "$front" != ca.mattmurphy.slub ]]
}
# Quit Completely stops the app and its server, so no agent is running and nothing is in use.
# The update is then installed without reopening Slub Code (Matt, 2026-12-22: install while the app
# is closed, on quit, or idle in the background; never interrupt an app he's using).
app_closed() {
  [[ -s "$SLUB_HOME/menu-bar-quit" ]] || return 1
  local pid
  pgrep -f -- "$APP/Contents/MacOS/" >/dev/null 2>&1 && return 1
  pid=$(read_field "$SLUB_HOME/userdata/server-runtime.json" pid 2>/dev/null || true)
  [[ "$pid" == <-> ]] && kill -0 "$pid" 2>/dev/null && return 1
  return 0
}
install_closed() {
  local package=$1 result=0
  write_status updating "Installing Slub Code while it is closed"
  switch_over --detached --background --closed --home "$SLUB_HOME" --app "$APP" --package "$package" || result=$?
  if (( result == 75 )); then WAIT_REASON=foreground; mark_waiting; return 0; fi
  (( result == 0 )) || return 1
  put last-commit "$COMMIT"
  mv "$WORK/pending-commit" "$WORK/handled-commit"
  discard pending-package install-when-ready
  write_status updated "Slub Code updated while closed. It opens the new version next time."
}
mark_waiting() {
  local message
  case "$WAIT_REASON" in
    work) message="Waiting for active threads to finish" ;;
    quit) message="Waiting for Slub Code to reopen" ;;
    unknown) message="Could not verify that threads are idle" ;;
    *) message="Restart now or leave Slub Code in the background" ;;
  esac
  write_status waiting "Slub Code update ready. $message." "$WAIT_REASON"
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
# The newest committed switch-over script, not whatever an older updater worktree still holds.
switch_over() {
  local script="$WORK/switch-over.sh"
  git -C "$REPO" show 'refs/heads/slub:apps/slub/scripts/switch-over.sh' > "$script.next" 2>/dev/null \
    && mv "$script.next" "$script" || script="$REPO/apps/slub/scripts/switch-over.sh"
  zsh "$script" "$@"
}
# A private build can start being served after the waiting package was made. Installing that package
# would drop it, so the package must be rebuilt combined with it (2026-12-23: a voice build).
misses_served() {
  local served built package
  package=$(cat "$WORK/pending-package" 2>/dev/null) || return 1
  served=$(web_only_commit)
  built=$(stamp_commit "$package/Contents/Resources/app/apps/server/dist/client/slub-web.json")
  [[ -n "$served" && -n "$built" ]] || return 1
  git -C "$REPO" cat-file -e "$served^{commit}" 2>/dev/null || return 1
  ! contains "$served" "$built"
}
finish_pending() {
  local package backup old_start
  package=$(<"$WORK/pending-package")
  [[ -d "$package" ]] || { echo "Pending package is missing: $package"; return 1; }
  # A receipt means a previous tick stopped during a swap. Recover before doing anything else.
  if [[ ! -s "$WORK/previous-app" ]]; then
    if app_closed; then install_closed "$package"; return; fi
    if ! safe_to_swap; then mark_waiting; return 0; fi
    notify "Installing the ready Slub Code update"
    OLD_START=$(read_field "$SLUB_HOME/userdata/server-runtime.json" startedAt 2>/dev/null || true)
    put old-start "$OLD_START"
    write_status updating "Installing Slub Code in the background"
    local result=0
    switch_over --detached --background --home "$SLUB_HOME" --app "$APP" --package "$package" --previous-file "$WORK/previous-app" || result=$?
    if (( result == 75 )); then
      no_active_runs && WAIT_REASON=foreground
      mark_waiting
      return 0
    fi
    [[ -s "$WORK/previous-app" ]] || return 1
  fi
  OLD_START=$(<"$WORK/old-start")
  local deadline=$(( SECONDS + HEALTH_TIMEOUT ))
  while (( SECONDS < deadline )); do
    if healthy; then
      put last-commit "$COMMIT"
      mv "$WORK/pending-commit" "$WORK/handled-commit"
      mv "$WORK/previous-app" "$WORK/last-previous-app"
      discard pending-package install-when-ready
      write_status updated "Slub Code updated"
      return 0
    fi
    sleep 2
  done
  backup=$(<"$WORK/previous-app")
  [[ -d "$backup" ]] || { echo "Rollback app is missing: $backup"; return 1; }
  echo "New server did not answer in 90 seconds; restoring $backup"
  switch_over --detached --background --home "$SLUB_HOME" --app "$APP" --package "$backup"
  put last-commit "$COMMIT"
  mv "$WORK/pending-commit" "$WORK/failed-commit"
  mv "$WORK/previous-app" "$WORK/last-previous-app"
  discard pending-package install-when-ready
  write_status failed "Slub Code update did not start; went back to the previous version"
}

repo_path
TREE="${REPO:h}/slub-code-update"
up_to_date() {
  write_status updated "Slub Code is up to date"
  notify "Slub Code is up to date"
  discard install-when-ready
}
# Wait until slub has been still for SETTLE seconds; returns early if someone asks to install now.
settle() {
  $INSTALL_NOW || [[ "$ACTION" == now ]] || (( SETTLE == 0 )) || [[ -f "$WORK/install-when-ready" ]] && return 0
  local ref_log ref_time remain
  ref_log="$(git -C "$REPO" rev-parse --path-format=absolute --git-common-dir)/logs/refs/heads/slub"
  ref_time=$(python3 -c 'import os,sys; print(int(os.stat(sys.argv[1]).st_mtime))' "$ref_log" 2>/dev/null || git -C "$REPO" show -s --format=%ct "$COMMIT")
  remain=$(( SETTLE - $(date +%s) + ref_time ))
  (( remain > SETTLE )) && remain=$SETTLE
  while (( remain > 0 )) && [[ ! -f "$WORK/install-when-ready" ]]; do
    sleep $(( remain < 5 ? remain : 5 ))
    remain=$(( remain - 5 ))
  done
}

# Disk guard (2026-12-17): builds once parked every old package, app and stage in the Trash, which
# reached 311 GB within days. After each build this keeps one package and one rollback app, clears
# the updater's own rebuildable stages if its output passes the cap, and logs the total. It also
# names build output that still reaches the Trash (from an older checkout, say), but never touches it.
DISK_CAP_MB=${SLUB_DISK_CAP_MB:-4096}
disk_guard() {
  local keep="" restoring="" running dir mb
  local -a newest leftovers
  [[ ! -s "$WORK/pending-package" ]] || keep=$(<"$WORK/pending-package")
  [[ ! -s "$WORK/previous-app" ]] || restoring=$(<"$WORK/previous-app")
  running=$(ps -axo comm= 2>/dev/null || true)
  newest=( "$TREE/apps/slub/release"/<->(N/On[1]) )
  for dir in "$TREE/apps/slub/release"/<->(N/); do
    [[ "$dir" == "${newest[1]:-}" || "$keep" == "$dir/"* || "$running" == *"$dir/"* ]] && continue
    echo "Disk guard: deleting older package ${dir:t}"
    rm -rf -- "$dir"
  done
  newest=( "$SLUB_HOME/rollback"/*(N/On[1]) )
  for dir in "$SLUB_HOME/rollback"/*(N/); do
    [[ "$dir" == "${newest[1]:-}" || "$dir" == "$restoring" || "$running" == *"$dir/"* ]] && continue
    echo "Disk guard: deleting older rollback copy ${dir:t}"
    rm -rf -- "$dir"
  done
  output_mb() { { du -sk "$TREE/apps/slub/release" "$TREE/apps/slub/dist" "$TREE/apps/slub/tmp" "$SLUB_HOME/rollback" 2>/dev/null || true; } | awk '{s+=$1} END {print int(s/1024)}'; }
  mb=$(output_mb)
  if (( mb > DISK_CAP_MB )) && [[ -d "$TREE/apps/slub/tmp" ]]; then
    # Only this worktree's build stages: each build recreates what it needs there.
    echo "Disk guard: updater output is $mb MB, over the $DISK_CAP_MB MB cap; clearing its build stages"
    rm -rf -- "$TREE/apps/slub/tmp"
    mb=$(output_mb)
  fi
  echo "Disk guard: updater output is $mb MB (release, dist, tmp, rollback; cap $DISK_CAP_MB MB)"
  (( mb <= DISK_CAP_MB )) || echo "Disk guard: WARNING still over the cap; look in $TREE/apps/slub and $SLUB_HOME/rollback"
  local trash="${SLUB_HOME:h}/.Trash" # trash-guard: read-only
  # Without Full Disk Access (launchd's usual case) macOS hides the Trash's contents; say so.
  if [[ -d "$trash" ]] && ! ls "$trash" >/dev/null 2>&1; then
    echo "Disk guard: macOS does not let the updater read the Trash, so build leftovers there go unchecked"
    return 0
  fi
  # Change time, not modification time: moving a folder into the Trash keeps its old mtime.
  leftovers=( "$trash"/(slub-*|Slub\ Code\ old*)(Nch-24) )
  (( ${#leftovers} == 0 )) || echo "Disk guard: WARNING ${#leftovers} Slub build leftovers reached the Trash in the last day (e.g. ${leftovers[1]:t}); a build script, maybe in an older worktree, still moves output there"
}

# Finish interrupted swaps before considering a different package or branch tip.
if [[ -s "$WORK/previous-app" && -f "$WORK/pending-commit" ]]; then
  COMMIT=$(<"$WORK/pending-commit")
  finish_pending
  exit 0
fi
for round in {1..3}; do
  COMMIT=$(head_commit)
  INSTALLED_COMMIT=$(stamp_commit "$APP/Contents/Resources/app/apps/server/dist/client/slub-web.json")
  if [[ -s "$WORK/pending-commit" && "$(<"$WORK/pending-commit")" != "$COMMIT" ]] &&
    carries "$COMMIT" "$(<"$WORK/pending-commit")"; then
    put pending-commit "$COMMIT" # Only documents changed: the finished package is still the latest.
  fi
  if [[ "$ACTION" == install-if-idle ]] && {
    [[ ! -s "$WORK/pending-commit" ]] || [[ "$(<"$WORK/pending-commit")" != "$COMMIT" ]] ||
      carries "$COMMIT" "$INSTALLED_COMMIT" || misses_served
  }; then exit 0; fi
  if [[ -f "$WORK/pending-commit" ]]; then
    PENDING=$(<"$WORK/pending-commit")
    if contains "$PENDING" "$INSTALLED_COMMIT" || [[ "$PENDING" != "$COMMIT" ]] || misses_served; then
      # Already installed (never downgrade), superseded by a newer slub commit, or missing a
      # build that has been served since.
      # Withdraw the restart offer before discarding the package. The new
      # branch tip may take a minute to settle before the build starts.
      write_status building "Preparing the latest Slub Code update"
      discard pending-commit pending-package
    else
      finish_pending
      exit 0
    fi
  fi
  SHIPPED_COMMIT=$(web_only_commit)
  if carries "$COMMIT" "$INSTALLED_COMMIT" || carries "$COMMIT" "$SHIPPED_COMMIT"; then
    put last-commit "$COMMIT"
    up_to_date
    exit 0
  fi
  if [[ -f "$WORK/last-commit" && "$(<"$WORK/last-commit")" == "$COMMIT" ]]; then
    # A commit that already failed is retried only when someone explicitly asks to install it.
    if [[ "$(read_field "$STATUS" state 2>/dev/null || true)" == failed ]]; then
      $INSTALL_NOW || { discard install-when-ready; exit 0; }
    fi
  fi
  settle
  [[ "$(head_commit)" == "$COMMIT" ]] || continue
  echo "$(date): updating $COMMIT"
  notify "Building the newest Slub Code update. It waits for active threads."
  write_status building "Building a Slub Code update"
  if [[ ! -e "$TREE" ]]; then git -C "$REPO" worktree add --detach "$TREE" "$COMMIT"; fi
  [[ "$(git -C "$TREE" rev-parse --show-toplevel)" == "$TREE" ]] || { echo "Not the updater worktree"; exit 1; }
  [[ "$(git -C "$TREE" rev-parse --path-format=absolute --git-common-dir)" == "$(git -C "$REPO" rev-parse --path-format=absolute --git-common-dir)" ]] || { echo "Worktree belongs to another repo"; exit 1; }
  git -C "$TREE" checkout --detach "$COMMIT"
  # What the owner is using now can come from a branch slub doesn't have yet: a renderer shipped
  # straight to the web lane from a private build, or an app built from an earlier combination.
  # Shipping slub alone would silently take those changes away, so build slub merged with them.
  # The merge stays on a private ref, never on slub or GitHub; a conflict waits with a visible
  # status instead of dropping either side.
  local_served=()
  for served in "$SHIPPED_COMMIT" "$INSTALLED_COMMIT"; do
    [[ "$served" =~ ^[0-9a-f]{7,40}$ ]] || continue
    git -C "$REPO" cat-file -e "$served^{commit}" 2>/dev/null || continue
    contains "$served" "$(git -C "$TREE" rev-parse HEAD)" && continue
    (( ${local_served[(Ie)$served]} )) || local_served+=("$served")
  done
  for served in "${local_served[@]}"; do
    if [[ -s "$WORK/served-merge-conflict" && "$(<"$WORK/served-merge-conflict")" == "$COMMIT $served" ]]; then
      write_status waiting "Slub Code update waits: the build you're using has changes that conflict with slub. Merge them into slub." served
      exit 0
    fi
    if ! GIT_AUTHOR_NAME="Slub updater" GIT_AUTHOR_EMAIL="updater@slub.invalid" \
         GIT_COMMITTER_NAME="Slub updater" GIT_COMMITTER_EMAIL="updater@slub.invalid" \
         git -C "$TREE" merge --no-edit --no-ff -q -m "Combine slub ${COMMIT:0:10} with the served build ${served:0:10}" "$served"; then
      git -C "$TREE" merge --abort 2>/dev/null || git -C "$TREE" reset -q --hard "$COMMIT"
      put served-merge-conflict "$COMMIT $served"
      echo "$(date): slub $COMMIT conflicts with the served build $served; waiting for them to be merged"
      write_status waiting "Slub Code update waits: the build you're using has changes that conflict with slub. Merge them into slub." served
      exit 0
    fi
    echo "$(date): building slub $COMMIT combined with the served build $served"
  done
  (( ${#local_served} == 0 )) || git -C "$REPO" update-ref refs/slub-updater/served "$(git -C "$TREE" rev-parse HEAD)"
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
    # Publish the already-built client if this server can speak its protocol.
    # Its own key stays distinct so the native package still builds and waits.
    if [[ -n "$INSTALLED" ]] && carries "$(head_commit)" "$COMMIT"; then
      bun run ship-web --from-build --home "$SLUB_HOME" --app "$APP"
    fi
    bun run package
    put pending-package "$(<dist/package-path.txt)"
    put pending-commit "$COMMIT"
    echo "$(date): ready $COMMIT"
  fi
  cd "$REPO"
  disk_guard || echo "Disk guard failed"
  # slub moved while building: build the newer commit instead (the last round settles for this one).
  if ! carries "$(head_commit)" "$COMMIT" && (( round < 3 )); then continue; fi
  if [[ -f "$WORK/pending-commit" ]]; then finish_pending; else discard install-when-ready; fi
  exit 0
done
