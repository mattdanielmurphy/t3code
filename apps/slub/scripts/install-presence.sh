#!/bin/zsh
# Register the signed supervisor without restarting an active desktop or its tasks.
set -euo pipefail
label=cc.slub.presence
domain="gui/$(id -u)"
plist="$HOME/Library/LaunchAgents/$label.plist"
program="$HOME/.slub/bin/SlubPresence"
source_app="${1:-/Applications/Slub Code.app}"
helper="$source_app/Contents/Helpers/SlubPresence"
[[ -x "$helper" ]] || { echo "Missing Slub Code supervisor" >&2; exit 1; }
codesign --verify --strict "$helper"
mkdir -p "${plist:h}" "${program:h}"
cp "$helper" "$program.next"
mv "$program.next" "$program"
plutil -create xml1 "$plist.next"
plutil -insert Label -string "$label" "$plist.next"
plutil -insert ProgramArguments -array "$plist.next"
plutil -insert ProgramArguments.0 -string "$program" "$plist.next"
plutil -insert RunAtLoad -bool true "$plist.next"
plutil -insert AssociatedBundleIdentifiers -json '["ca.mattmurphy.slub"]' "$plist.next"
plutil -insert LimitLoadToSessionType -string Aqua "$plist.next"
plutil -insert KeepAlive -json '{"SuccessfulExit":false}' "$plist.next"
plutil -insert ThrottleInterval -integer 15 "$plist.next"
plutil -lint "$plist.next"
mv "$plist.next" "$plist"
launchctl bootout "$domain/$label" 2>/dev/null || true
launchctl bootstrap "$domain" "$plist"
