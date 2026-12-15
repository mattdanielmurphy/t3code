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
python3 - "$plist.next" "$label" "$program" <<'PY'
import plistlib,sys
file,label,program=sys.argv[1:]
with open(file,'wb') as output:
    plistlib.dump(dict(Label=label,ProgramArguments=[program],RunAtLoad=True,
        AssociatedBundleIdentifiers=['ca.mattmurphy.slub'],LimitLoadToSessionType='Aqua',
        KeepAlive=dict(SuccessfulExit=False),ThrottleInterval=15),output)
PY
plutil -lint "$plist.next"
mv "$plist.next" "$plist"
launchctl bootout "$domain/$label" 2>/dev/null || true
launchctl bootstrap "$domain" "$plist"
