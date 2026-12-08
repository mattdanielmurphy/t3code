#!/bin/zsh
set -euo pipefail

SCRIPT="${0:A}"
if [[ "${1:-}" != --worker ]]; then
  if [[ "${1:-}" == --dry-run ]]; then
    exec /bin/zsh -l "$SCRIPT" --worker "$@"
  fi
  if [[ "${1:-}" == --foreground ]]; then
    exec /bin/zsh -l "$SCRIPT" --worker --foreground
  fi
  if (( $# )); then
    echo "Usage: $0 [--foreground | --dry-run [--fail-build|--fail-package]]" >&2
    exit 2
  fi
  mkdir -p "$HOME/.slub"
  nohup /usr/bin/perl -e 'use POSIX "setsid"; setsid() >= 0 or die "setsid: $!"; exec @ARGV or die "exec: $!"' -- /bin/zsh -l "$SCRIPT" --worker >/dev/null 2>&1 </dev/null &!
  echo "Rebuilding Slub Code in the background. Log: ~/.slub/rebuild.log"
  exit 0
fi
shift

DRY_RUN=false
FOREGROUND=false
FAIL_STEP=""
if [[ "${1:-}" == --foreground ]]; then
  FOREGROUND=true
  shift
fi
if [[ "${1:-}" == --dry-run ]]; then
  DRY_RUN=true
  shift
  case "${1:-}" in
    --fail-build) FAIL_STEP=build; shift ;;
    --fail-package) FAIL_STEP=package; shift ;;
  esac
fi
(( $# == 0 )) || { echo "Unknown rebuild argument" >&2; exit 2; }

# Login startup restores CLI tools; pin the working Node ahead of every login PATH entry.
export PATH="$HOME/.local/share/vite-plus/fallback-bin:$PATH"
mkdir -p "$HOME/.slub"
zmodload zsh/system
: >> "$HOME/.slub/rebuild.lock"
if ! zsystem flock -t 0 -f lock_fd "$HOME/.slub/rebuild.lock"; then
  echo "A Slub Code rebuild is already running. See ~/.slub/rebuild.log"
  exit 0
fi

if ! $DRY_RUN; then
  source "${SCRIPT:h}/bound-log.sh"
  LOG="$HOME/.slub/rebuild.log"
  slub_bound_log "$LOG" || echo "Could not trim the Slub rebuild log" >&2
  if $FOREGROUND; then
    exec > >(/usr/bin/tee -a "$LOG") 2>&1
  else
    exec >> "$LOG" 2>&1
  fi
fi

notify() {
  if $DRY_RUN; then
    echo "Notification: $1"
  else
    /usr/bin/osascript -e "display notification \"$1\" with title \"Slub Code\"" || true
  fi
}
TRAPEXIT() {
  local result=$?
  if (( result != 0 )); then
    notify "Rebuild failed, see ~/.slub/rebuild.log"
  fi
}

cd "${SCRIPT:h:h}"
echo "Rebuild started: $(date). Checkout: $PWD"
notify "Updating Slub Code (1 of 3): building, about 2 minutes"
if $DRY_RUN; then
  echo "PATH=$PATH"
  echo "bun: $(command -v bun); vp: $(command -v vp); node: $(command -v node)"
fi
for step in build package; do
  [[ "$step" == package ]] && notify "Updating Slub Code (2 of 3): packaging"
  if $DRY_RUN; then
    echo "Would run: bun run $step"
    [[ "$FAIL_STEP" != "$step" ]] || { echo "Simulated $step failure"; exit 1; }
  else
    bun run "$step"
  fi
done
notify "Updating Slub Code (3 of 3): restarting into the new version"
if $DRY_RUN; then
  echo "Would run: scripts/switch-over.sh"
else
  scripts/switch-over.sh
fi
