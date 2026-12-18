#!/bin/zsh
# Builds the checkout's Slub Code iPhone app and uploads it to TestFlight, where the Internal
# group (you and Tyler) gets every build once Apple finishes processing it.
# Run by the app menu's "Send iPhone Build to TestFlight"; safe to run by hand too.
# Usage: testflight.sh [--home data-dir]   Log: <data-dir>/testflight.log
set -u
SLUB_HOME="${T3CODE_HOME:-$HOME/.slub}"
while (( $# )); do
  case "$1" in
    --home) (( $# >= 2 )) || exit 2; SLUB_HOME="$2"; shift 2 ;;
    *) echo "Usage: $0 [--home data-dir]" >&2; exit 2 ;;
  esac
done
export PATH="$HOME/.local/share/vite-plus/fallback-bin:$HOME/.bun/bin:/opt/homebrew/bin:$PATH"
REPO="${0:A:h:h:h:h}"
LOG="$SLUB_HOME/testflight.log"
LOCK="$SLUB_HOME/testflight.lock"
mkdir -p "$SLUB_HOME"
notify() { osascript -e "display notification \"$1\" with title \"Slub Code TestFlight\"" >/dev/null 2>&1 || true; }

# One upload at a time: a second press while one runs only says so.
if ! mkdir "$LOCK" 2>/dev/null; then
  if [[ -f "$LOCK/pid" ]] && kill -0 "$(<"$LOCK/pid")" 2>/dev/null; then
    notify "A TestFlight upload is already running."
    exit 0
  fi
  # The previous run died without cleaning up; its lock folder is ours to replace.
  rm -rf "$LOCK"
  mkdir "$LOCK" || exit 1
fi
print -r -- $$ > "$LOCK/pid"
trap 'rm -rf "$LOCK"' EXIT

# Each run logs ~100k lines of Xcode output; keep this run and the one before it only.
[[ -f "$LOG" ]] && mv -f "$LOG" "$SLUB_HOME/testflight.previous.log"
{
  print -r -- "=== $(date '+%Y-%m-%d %H:%M:%S') TestFlight upload from $REPO at $(git -C "$REPO" rev-parse --short HEAD)"
} >> "$LOG"
notify "Building the iPhone app for TestFlight. This takes about 15 minutes."
cd "$REPO" || exit 1
if bun apps/slub/scripts/mobile.ts testflight >> "$LOG" 2>&1; then
  build=$(grep -o 'TestFlight build number [0-9]*' "$LOG" | tail -1 | awk '{print $4}')
  notify "Uploaded build $build. Tyler gets it in TestFlight once Apple finishes processing (usually 5–30 minutes)."
  exit 0
fi
notify "TestFlight upload failed. See $LOG"
exit 1
