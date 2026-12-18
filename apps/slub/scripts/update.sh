#!/bin/zsh
# Installs or updates Slub Code from the newest GitHub release (tags slub-code-*), for people
# who don't build it themselves. First time:
#   curl -fsSL https://raw.githubusercontent.com/mattdanielmurphy/t3code/slub/apps/slub/scripts/update.sh | zsh -s -- --setup
# --setup  saves this script as ~/.slub/bin/slub-update, adds an hourly check, then installs.
# (none)   installs the newest release now: quits Slub Code, replaces it, reopens it.
# --check  the hourly check: refreshes this script from GitHub, then installs a new release while
#          Slub Code is closed, or while it is open but idle (no agent running and either 10 minutes
#          without input or another app in front). Otherwise it notifies once per release.
# Matt publishes releases from his Slub Code menu (Send Mac Build to Tyler).
set -euo pipefail

REPO=mattdanielmurphy/t3code
APP="${SLUB_APP:-/Applications/Slub Code.app}" # SLUB_APP: tests install into a sandbox
STATE=~/.slub/installed-release
SELF=~/.slub/bin/slub-update
SRC="https://raw.githubusercontent.com/$REPO/slub/apps/slub/scripts/update.sh"
mkdir -p ~/.slub/bin

if [[ "${1:-}" == --setup ]]; then
  curl -fsSL "$SRC" -o "$SELF" && chmod +x "$SELF"
  PLIST=~/Library/LaunchAgents/cc.slub.update.plist
  cat >"$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>cc.slub.update</string>
  <key>ProgramArguments</key><array><string>/bin/zsh</string><string>$SELF</string><string>--check</string></array>
  <key>StartInterval</key><integer>3600</integer>
  <key>RunAtLoad</key><false/>
  <key>StandardOutPath</key><string>$HOME/.slub/update.log</string>
  <key>StandardErrorPath</key><string>$HOME/.slub/update.log</string>
</dict></plist>
EOF
  launchctl bootout "gui/$(id -u)/cc.slub.update" 2>/dev/null || true
  launchctl bootstrap "gui/$(id -u)" "$PLIST"
  echo "Hourly update check set up. Update any time with: $SELF"
  exec zsh "$SELF"
fi

# The check keeps this script current, so updater fixes reach every Mac without another setup.
if [[ "${1:-}" == --check && -z "${SLUB_UPDATE_REFRESHED:-}" && "${0:A}" == "${SELF:A}" ]]; then
  if curl -fsSL "$SRC" -o "$SELF.next" 2>/dev/null && zsh -n "$SELF.next" && ! cmp -s "$SELF.next" "$SELF"; then
    chmod +x "$SELF.next" && mv "$SELF.next" "$SELF"
    echo "$(date): updated the updater script"
    SLUB_UPDATE_REFRESHED=1 exec zsh "$SELF" --check
  fi
  rm -f "$SELF.next"
fi

# Newest slub-code-* release (prereleases included) and its DMG.
read -r TAG URL < <(curl -fsSL "https://api.github.com/repos/$REPO/releases?per_page=30" |
  /usr/bin/python3 -c '
import json, sys
rs = [r for r in json.load(sys.stdin) if r["tag_name"].startswith("slub-code-") and not r["draft"] and r["published_at"]]
for r in sorted(rs, key=lambda r: r["published_at"], reverse=True):
    dmg = [a["browser_download_url"] for a in r["assets"] if a["name"].endswith(".dmg")]
    if dmg: print(r["tag_name"], dmg[0]); break
') || true
[[ -n "${TAG:-}" ]] || { echo "No Slub Code release found."; exit 1; }
# A manual DMG install can leave the previous tag in installed-release.
RELEASE_VERSION=${TAG#slub-code-}
RELEASE_VERSION=${RELEASE_VERSION%%-*}
if [[ -d "$APP" ]]; then
  INSTALLED=$(plutil -extract CFBundleShortVersionString raw -o - "$APP/Contents/Info.plist" 2>/dev/null || true)
  if [[ "$INSTALLED" == <->.<->.<-> && "$RELEASE_VERSION" == <->.<->.<-> ]]; then
    autoload -Uz is-at-least
    if [[ "$INSTALLED" != "$RELEASE_VERSION" ]] && is-at-least "$RELEASE_VERSION" "$INSTALLED"; then
      echo "Slub Code $INSTALLED is newer than the available release ($TAG). Keeping it."
      exit 0
    fi
    if [[ "$INSTALLED" == "$RELEASE_VERSION" && "$(cat "$STATE" 2>/dev/null)" == "$TAG" ]]; then
      echo "$(date): Slub Code $INSTALLED is up to date ($TAG)."
      exit 0
    fi
  fi
fi

# Safe to restart an open Slub Code: no agent run in progress, and the person is away or using
# another app. Mirrors the owner's self-updater (safe_to_swap).
idle_enough() {
  local busy idle front
  busy=$(sqlite3 -readonly "file:$HOME/.slub/userdata/statev2.sqlite?mode=ro" "select count(*) from orchestration_v2_projection_runs where status in ('queued','preparing','starting','running','waiting')" 2>/dev/null) || return 1
  [[ "$busy" == 0 ]] || return 1
  idle=$(ioreg -c IOHIDSystem | awk '/HIDIdleTime/ {print int($NF/1000000000); exit}')
  [[ "$idle" == <-> ]] && (( idle >= 600 )) && return 0
  front=$(osascript -e 'tell application "System Events" to get bundle identifier of first application process whose frontmost is true' 2>/dev/null) || return 1
  [[ -n "$front" && "$front" != ca.mattmurphy.slub ]]
}
if [[ "${1:-}" == --check ]] && pgrep -xq Slub && ! idle_enough; then
  # One notification per release, not one an hour.
  if [[ "$(cat ~/.slub/update-notified 2>/dev/null)" != "$TAG" ]]; then
    osascript -e "display notification \"It installs by itself once Slub Code is idle, or choose Slub Code › Update Slub Code Now.\" with title \"Slub Code update ready\"" || true
    echo "$TAG" >~/.slub/update-notified
  fi
  echo "$(date): $TAG ready; Slub Code is in use, trying again next hour."
  exit 0
fi

# Run detached so quitting Slub Code (and a terminal inside it) doesn't stop the install.
if [[ "${1:-}" != --detached && "${1:-}" != --check ]]; then
  nohup perl -e 'use POSIX "setsid"; setsid(); exec @ARGV' -- zsh "${0:A}" --detached >~/.slub/update.log 2>&1 </dev/null &!
  echo "Installing Slub Code $TAG: it quits, updates and reopens by itself. Log: ~/.slub/update.log"
  exit 0
fi

# One install at a time (an hourly check and an Update Now press can overlap).
zmodload zsh/system
: >>~/.slub/update.lock
zsystem flock -t 0 -f update_fd ~/.slub/update.lock || { echo "Another Slub Code update is already running."; exit 0; }
WORK=$(mktemp -d ~/.slub/update.XXXXXX)
# Delete the download, never park it in the Trash. rmdir leaves the folder if the DMG is still mounted.
trap 'hdiutil detach -quiet "$WORK/mnt" 2>/dev/null || true; rm -f "$WORK/slub.dmg"; rmdir "$WORK/mnt" "$WORK" 2>/dev/null || true' EXIT
curl -fsSL "$URL" -o "$WORK/slub.dmg"
hdiutil attach -quiet -nobrowse -readonly -mountpoint "$WORK/mnt" "$WORK/slub.dmg"
NEW="$WORK/mnt/Slub Code.app"
[[ -d "$NEW" ]] || { echo "The DMG has no Slub Code.app."; exit 1; }
spctl --assess --type execute "$NEW" || { echo "Gatekeeper rejected the download; not installing."; exit 1; }

WAS_OPEN=0
if pgrep -xq Slub; then
  WAS_OPEN=1
  osascript -e 'quit app "Slub Code"' || true
  for _ in {1..10}; do pgrep -xq Slub || break; sleep 1; done
  # Electron quits cleanly on SIGTERM; it covers a quit that AppleScript could not deliver.
  pgrep -xq Slub && pkill -TERM -x Slub || true
  for _ in {1..30}; do pgrep -xq Slub || break; sleep 1; done
  pgrep -xq Slub && { echo "Slub Code is still running. Quit it, then run ~/.slub/bin/slub-update again."; exit 1; }
fi
# Keep the replaced app as the one rollback copy in ~/.slub/rollback, not in the Trash.
ROLLBACK=~/.slub/rollback
mkdir -p "$ROLLBACK"
BACKUP=""
if [[ -d "$APP" ]]; then BACKUP="$ROLLBACK/Slub Code old $(date +%s).app"; mv "$APP" "$BACKUP"; fi
ditto "$NEW" "$APP"
for old in "$ROLLBACK"/*(N); do [[ "$old" == "$BACKUP" ]] || rm -rf -- "$old"; done
echo "$TAG" >"$STATE"
echo "Installed Slub Code $TAG."
if [[ "${1:-}" == --detached ]]; then
  open "$APP"
elif [[ $WAS_OPEN == 1 ]]; then
  # An idle-time install puts it back in the menu bar without taking focus.
  open -g "$APP" --args --slub-background
fi
exit 0
