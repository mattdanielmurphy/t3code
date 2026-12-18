#!/bin/zsh
# Publishes the slub branch's newest commit as a notarized Slub Code release on GitHub, which
# Tyler's hourly updater (scripts/update.sh) installs. Run by the app menu's
# "Send Mac Build to Tyler…"; safe to run by hand too.
# Builds in the self-updater's worktree (never the owner's checkout), holding its locks, and reuses
# a package already built from the same commit.
# Usage: share-mac.sh [--home data-dir]   Log: <data-dir>/share-mac.log
set -euo pipefail
unset ELECTRON_RUN_AS_NODE
SLUB_HOME="${T3CODE_HOME:-$HOME/.slub}"
while (( $# )); do
  case "$1" in
    --home) (( $# >= 2 )) || exit 2; SLUB_HOME="${2:A}"; shift 2 ;;
    *) echo "Usage: $0 [--home data-dir]" >&2; exit 2 ;;
  esac
done
export PATH="$HOME/.local/share/vite-plus/fallback-bin:$HOME/.bun/bin:/opt/homebrew/bin:$PATH"
GH_REPO=mattdanielmurphy/t3code
REPO="${0:A:h:h:h:h}"
TREE="${REPO:h}/slub-code-update"
WORK="$SLUB_HOME/self-update"
LOG="$SLUB_HOME/share-mac.log"
mkdir -p "$SLUB_HOME" "$WORK"
notify() { osascript -e "display notification \"$1\" with title \"Slub Code for Tyler\"" >/dev/null 2>&1 || true; }

zmodload zsh/system
: >>"$SLUB_HOME/share-mac.lock"
zsystem flock -t 0 -f share_fd "$SLUB_HOME/share-mac.lock" || { notify "A Mac build for Tyler is already running."; exit 0; }
# Each run logs a full build; keep this run and the one before it only.
[[ -f "$LOG" ]] && mv -f "$LOG" "$SLUB_HOME/share-mac.previous.log"
exec >>"$LOG" 2>&1
TRAPEXIT() {
  local result=$?
  (( result == 0 )) && return
  echo "Failed (exit $result)."
  notify "The Mac build for Tyler failed. See $LOG"
}

COMMIT=$(git -C "$REPO" rev-parse --verify 'refs/heads/slub^{commit}')
echo "=== $(date '+%Y-%m-%d %H:%M:%S') Mac build for Tyler from slub at ${COMMIT:0:10}"

# Nothing to do when the newest release already carries this commit.
LATEST=$(gh api "repos/$GH_REPO/releases?per_page=30" --jq '[.[] | select(.tag_name | startswith("slub-code-")) | select(.draft | not)] | sort_by(.published_at) | last | "\(.tag_name) \(.target_commitish)"' || true)
if [[ "${LATEST#* }" == "$COMMIT" ]]; then
  echo "Release ${LATEST% *} already has this commit."
  notify "Tyler already has this build (${LATEST% *})."
  exit 0
fi
# The release points at the commit on GitHub, so slub must be pushed (fast-forward only).
if ! gh api "repos/$GH_REPO/commits/$COMMIT" --silent 2>/dev/null; then
  echo "Pushing slub so GitHub has $COMMIT"
  git -C "$REPO" push origin slub
fi

notify "Building the Mac app for Tyler. This takes about 15 minutes."
# The worktree is the self-updater's: wait for any build it is running, then hold it.
: >>"$SLUB_HOME/self-update.lock"
zsystem flock -t 3600 -f update_fd "$SLUB_HOME/self-update.lock"
: >>"$SLUB_HOME/rebuild.lock"
zsystem flock -t 3600 -f rebuild_fd "$SLUB_HOME/rebuild.lock"

package_commit() {
  python3 -c 'import json,sys
try: print(json.load(open(sys.argv[1]+"/Contents/Resources/app/apps/server/dist/client/slub-web.json")).get("commit",""))
except (OSError,ValueError): pass' "$1"
}
if [[ ! -e "$TREE" ]]; then git -C "$REPO" worktree add --detach "$TREE" "$COMMIT"; fi
[[ "$(git -C "$TREE" rev-parse --show-toplevel)" == "$TREE" ]] || { echo "Not the updater worktree"; exit 1; }
git -C "$TREE" checkout --detach "$COMMIT"
cd "$TREE/apps/slub"
PACKAGE=""
[[ -s dist/package-path.txt ]] && PACKAGE=$(<dist/package-path.txt)
if [[ -d "$PACKAGE" && "$(package_commit "$PACKAGE")" == "$COMMIT" ]]; then
  # The self-updater already packaged this commit (perhaps waiting to install it): reuse it, since
  # packaging again would delete that waiting package.
  echo "Reusing the package already built from this commit: $PACKAGE"
else
  # Gitignored build settings live only in the owner's checkout; link, never copy or read.
  if [[ -e "$REPO/apps/slub/relay/.env" ]]; then
    mkdir -p "$TREE/apps/slub/relay"
    ln -sfn "$REPO/apps/slub/relay/.env" "$TREE/apps/slub/relay/.env"
  fi
  LOCKBLOB=$(git -C "$TREE" rev-parse HEAD:pnpm-lock.yaml)
  if [[ ! -d "$TREE/node_modules" || ! -f "$WORK/lock-blob" || "$(<"$WORK/lock-blob")" != "$LOCKBLOB" ]]; then
    (cd "$TREE"; vp i)
    print -r -- "$LOCKBLOB" >"$WORK/lock-blob"
  fi
  bun run build
  bun run package
  PACKAGE=$(<dist/package-path.txt)
fi
bun run release
DMG=$(<dist/release-path.txt)
VERSION=$(python3 -c 'import json; print(json.load(open("package.json"))["version"])')
STAMP=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]+"/Contents/Resources/app/apps/server/dist/client/slub-web.json")).get("stamp",""))' "$PACKAGE")
TAG="slub-code-$VERSION-$(date -u +%Y%m%d%H%M)"
NOTES="$SLUB_HOME/share-mac-notes.md"
{
  print -r -- "Built from \`${COMMIT:0:10}\` on the slub branch."
  PREV="${LATEST#* }"
  if [[ "$PREV" =~ '^[0-9a-f]{40}$' ]] && git -C "$REPO" merge-base --is-ancestor "$PREV" "$COMMIT" 2>/dev/null; then
    print -r -- ""
    print -r -- "Changes since ${LATEST% *}:"
    # --max-count, not `| head`: under pipefail, head closing the pipe killed the whole publish.
    git -C "$REPO" log --no-merges --max-count=40 --format='- %s' "$PREV..$COMMIT"
  fi
} >"$NOTES"
gh release create "$TAG" "$DMG" --repo "$GH_REPO" --target "$COMMIT" --prerelease \
  --title "Slub Code $VERSION for Mac${STAMP:+ ($STAMP)}" --notes-file "$NOTES"
rm -f "$NOTES"
echo "Published $TAG"
notify "Published ${STAMP:-$TAG}. Tyler's Mac installs it within the hour, once Slub Code is idle there."
