#!/bin/zsh
# Installs the newest packaged Slub Code and, the first time, moves its data from ~/.t3 to ~/.slub
# and the checkout from ~/projects/t3code to ~/projects/slub-code. Safe to run from inside Slub Code: it
# moves itself to its own session first, so quitting the app (and its terminal) does not stop it.
set -euo pipefail

if [[ "${1:-}" != --detached ]]; then
  LOG=~/.slub/switch-over.log
  mkdir -p ~/.slub
  nohup perl -e 'use POSIX "setsid"; setsid(); exec @ARGV' -- zsh "${0:A}" --detached >"$LOG" 2>&1 </dev/null &!
  echo "Installing the newest Slub Code: it quits, updates and reopens by itself. Log: $LOG"
  exit 0
fi

SLUB_DIR="${0:A:h:h}"
NEW_APP="$(head -n1 "$SLUB_DIR/dist/package-path.txt")"
[[ -d "$NEW_APP" ]] || { echo "No packaged app at $NEW_APP. Run 'bun run package' first."; exit 1; }
REPO="${SLUB_DIR:h:h}"

osascript -e 'quit app "Slub Code"' || true
for _ in {1..30}; do pgrep -xq Slub || break; sleep 1; done
if pgrep -xq Slub; then echo "Slub Code is still running. Quit it, then run this again."; exit 1; fi

if [[ -d ~/.t3 && ! -L ~/.t3 && ! -e ~/.slub ]]; then
  mv ~/.t3 ~/.slub
  ln -s ~/.slub ~/.t3
  echo "Moved ~/.t3 to ~/.slub (~/.t3 now points to it)."
fi

if [[ "$REPO" == ~/projects/t3code && ! -L ~/projects/t3code && ! -e ~/projects/slub-code ]]; then
  mv ~/projects/t3code ~/projects/slub-code
  ln -s ~/projects/slub-code ~/projects/t3code
  NEW_APP="${NEW_APP/#$HOME\/projects\/t3code/$HOME/projects/slub-code}"
  echo "Moved ~/projects/t3code to ~/projects/slub-code (the old path points to it)."
fi

if [[ -d "/Applications/Slub Code.app" ]]; then
  mv "/Applications/Slub Code.app" ~/.Trash/"Slub Code old $(date +%s).app"
fi
cp -R "$NEW_APP" /Applications/
open "/Applications/Slub Code.app"
echo "Slub Code is installed and open."
