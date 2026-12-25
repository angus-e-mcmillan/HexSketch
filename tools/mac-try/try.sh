#!/bin/bash
# Install HexSketch from its .dmg and use it, as somebody would on the first day.
#   try.sh HexSketch.dmg out-dir
dmg=$1; out=$2; mkdir -p "$out"; here=$(cd "$(dirname "$0")" && pwd)
D="$RUNNER_TEMP/drive"; swiftc -O "$here/drive.swift" -o "$D" || exit 1
n=0; shot() { n=$((n+1)); screencapture -x "$out/$(printf %02d $n)-$1.png" || echo "no picture: $1"; }
say() { echo; echo "=== $*"; }
sw_vers; uname -m; csrutil status; "$D" trusted
say install; mnt=$(mktemp -d); hdiutil attach "$dmg" -mountpoint "$mnt" -nobrowse -readonly -quiet
rm -rf /Applications/HexSketch.app; cp -R "$mnt"/HexSketch.app /Applications/; hdiutil detach "$mnt" -quiet
codesign --verify --deep --strict --verbose=2 /Applications/HexSketch.app
defaults read com.apple.dock orientation 2>/dev/null
say open; open --stderr "$out/stderr.log" --stdout "$out/stdout.log" /Applications/HexSketch.app; sleep 8
"$D" win; shot first; "$D" text | head -60
"$D" place 40 40 1180 720; "$D" win
