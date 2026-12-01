#!/bin/zsh
# Installs the newest packaged Slub Code and, the first time, moves its data from ~/.t3 to ~/.slub
# and the checkout from ~/projects/t3code to ~/projects/slub-code. Safe to run from inside Slub Code: it
# moves itself to its own session first, so quitting the app (and its terminal) does not stop it.
set -euo pipefail

if [[ "${1:-}" != --detached ]]; then
  LOG=~/.slub/switch-over.log
  mkdir -p ~/.slub
  nohup perl -e 'use POSIX "setsid"; setsid(); exec @ARGV' -- zsh "${0:A}" --detached "$@" >"$LOG" 2>&1 </dev/null &!
  echo "Installing the newest Slub Code: it quits, updates and reopens by itself. Log: $LOG"
  exit 0
fi
shift
BACKGROUND=false
SLUB_HOME="$HOME/.slub"
APP="/Applications/Slub Code.app"
NEW_APP=""
PREVIOUS_FILE=""
while (( $# )); do
  case "$1" in
    --background) BACKGROUND=true; shift ;;
    --home|--app|--package|--previous-file)
      (( $# >= 2 )) || exit 2
      case "$1" in
        --home) SLUB_HOME="${2:A}" ;;
        --app) APP="${2:A}" ;;
        --package) NEW_APP="${2:A}" ;;
        --previous-file) PREVIOUS_FILE="${2:A}" ;;
      esac
      shift 2 ;;
    *) echo "Unknown switch-over argument: $1" >&2; exit 2 ;;
  esac
done

SLUB_DIR="${0:A:h:h}"
[[ -n "$NEW_APP" ]] || NEW_APP="$(head -n1 "$SLUB_DIR/dist/package-path.txt")"
[[ -d "$NEW_APP" ]] || { echo "No packaged app at $NEW_APP. Run 'bun run package' first."; exit 1; }
REPO="${SLUB_DIR:h:h}"

APP_PID=$(lsappinfo info -only pid "$APP" | awk '/^[[:space:]]*("pid"|pid)[[:space:]]*=/ {sub(/^[^=]*=[[:space:]]*/,""); print $1}')
SERVER_PID=$(python3 -c 'import json,sys
try:
 p=json.load(open(sys.argv[1]))["pid"]
 if isinstance(p,int) and p>0: print(p)
except (OSError,ValueError,KeyError): pass' "$SLUB_HOME/userdata/server-runtime.json")
# Quit by bundle id: "application (POSIX file …)" fails with -1728 and aborted every update.
BUNDLE_ID=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$APP/Contents/Info.plist" 2>/dev/null || true)
if [[ "$APP" == "/Applications/Slub Code.app" && -n "$BUNDLE_ID" ]]; then
  osascript - "$BUNDLE_ID" <<'EOF' || echo "Could not ask Slub Code to quit; stopping it directly."
on run argv
  if application id (item 1 of argv) is running then tell application id (item 1 of argv) to quit
end run
EOF
fi
if [[ "$APP_PID" == <-> ]]; then
  APP_COMM=$(ps -p "$APP_PID" -o comm= 2>/dev/null || true)
  [[ "$APP_COMM" == "$APP/"* ]] || APP_PID=""
fi
# Electron quits cleanly on SIGTERM; it covers a quit that AppleScript could not deliver.
[[ "$APP_PID" == <-> ]] && kill -0 "$APP_PID" 2>/dev/null && { sleep 5; kill -TERM "$APP_PID" 2>/dev/null || true; }
for pid in "$APP_PID" "$SERVER_PID"; do
  [[ "$pid" == <-> ]] || continue
  for _ in {1..30}; do kill -0 "$pid" 2>/dev/null || break; sleep 1; done
  if kill -0 "$pid" 2>/dev/null; then echo "Slub Code PID $pid is still running; refusing to replace it."; exit 1; fi
done

if [[ "$SLUB_HOME" == "$HOME/.slub" && -d ~/.t3 && ! -L ~/.t3 && ! -e ~/.slub ]]; then
  mv ~/.t3 ~/.slub
  ln -s ~/.slub ~/.t3
  echo "Moved ~/.t3 to ~/.slub (~/.t3 now points to it)."
fi

if [[ "$SLUB_HOME" == "$HOME/.slub" && "$REPO" == ~/projects/t3code && ! -L ~/projects/t3code && ! -e ~/projects/slub-code ]]; then
  mv ~/projects/t3code ~/projects/slub-code
  ln -s ~/projects/slub-code ~/projects/t3code
  NEW_APP="${NEW_APP/#$HOME\/projects\/t3code/$HOME/projects/slub-code}"
  echo "Moved ~/projects/t3code to ~/projects/slub-code (the old path points to it)."
fi

TRASH="${SLUB_HOME:h}/.Trash"
mkdir -p "$TRASH"
if [[ -d "$APP" ]]; then
  BACKUP="$TRASH/Slub Code old $(date +%s)-$$.app"
  # Persist the recovery path before the destructive step, including if copying fails.
  if [[ -n "$PREVIOUS_FILE" ]]; then print -r -- "$BACKUP" > "$PREVIOUS_FILE.next"; mv "$PREVIOUS_FILE.next" "$PREVIOUS_FILE"; fi
  mv "$APP" "$BACKUP"
fi
# -c clones on APFS and falls back to a plain copy by itself; a second cp -R would nest the app.
cp -c -R "$NEW_APP" "$APP"
OPEN_ARGS=()
$BACKGROUND && OPEN_ARGS+=(-g -j)
[[ "$SLUB_HOME" == "$HOME/.slub" ]] || OPEN_ARGS+=(--env "T3CODE_HOME=$SLUB_HOME")
open "${OPEN_ARGS[@]}" "$APP"
echo "Slub Code is installed and open."
