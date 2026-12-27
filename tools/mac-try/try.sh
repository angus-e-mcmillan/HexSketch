#!/bin/bash
# Install HexSketch from its .dmg and use it, as somebody would on the first day.
#   try.sh HexSketch.dmg out-dir
dmg=$1; out=$2; mkdir -p "$out"; out=$(cd "$out" && pwd); here=$(cd "$(dirname "$0")" && pwd)
D="$RUNNER_TEMP/drive"; swiftc -O "$here/drive.swift" -o "$D" || exit 1
n=0; # Pictures go into the log as well as the artifact, small: the log can be read from anywhere.
shot() {
  n=$((n+1)); local f="$out/$(printf %02d $n)-$1"
  screencapture -x "$f.png" || { echo "no picture: $1"; return; }
  sips -Z 1280 -s format jpeg -s formatOptions 60 "$f.png" --out "$f.jpg" >/dev/null
  base64 -b 4000 -i "$f.jpg" | sed "s/^/IMG $(basename "$f") /" >> "$out/pictures.txt"
}
bad=0
ok() { local what=$1; shift; if "$@" >/dev/null 2>&1; then echo "ok    $what"; else echo "WRONG $what"; bad=$((bad+1)); fi; }
sees() { "$D" text | grep -qF -- "$1"; }
until_sees() { for _ in $(seq 1 15); do sees "$1" && break; sleep 1; done; sleep 0.5; }
unseen() { ! sees "$1"; }
zoom() { "$D" text | grep -oE '[0-9]+%' | head -1 | tr -d %; }
trap 'cat "$out/pictures.txt"' EXIT
say() { echo; echo "=== $*"; }
sw_vers; uname -m; csrutil status; "$D" trusted
say "the disk image, as it opens"
hdiutil attach "$dmg" -quiet; vol=$(ls -d /Volumes/HexSketch* | head -1); open "$vol"; sleep 4; shot dmg
if [ -f "$vol/.VolumeIcon.icns" ]; then ok "its window has its picture and a way to Applications" bash -c 'ls "$0"/.background/* && test -L "$0/Applications" && test -s "$0/.DS_Store"' "$vol"; fi
osascript -e 'tell application "System Events" to tell appearance preferences to set dark mode to true' 2>/dev/null; sleep 2; shot dmg-dark
osascript -e 'tell application "System Events" to tell appearance preferences to set dark mode to false' 2>/dev/null; osascript -e 'tell application "Finder" to close windows' 2>/dev/null; hdiutil detach "$vol" -quiet
say "installing: a double click on it in the disk window, and nothing else"
APPS=/Applications/HexSketch.app; from() { pgrep -fl 'HexSketch.app/Contents' | sed 's/^/  running: /'; }
installed() { for _ in $(seq 1 60); do pgrep -f "^$APPS/" >/dev/null && ! ls -d /Volumes/HexSketch* >/dev/null 2>&1 && return 0; sleep 0.5; done; return 1; }
again() { hdiutil attach "$1" -quiet -nobrowse; vol=$(ls -d /Volumes/HexSketch* | head -1); open "$vol/HexSketch.app"; }
rm -rf $APPS; t=$SECONDS; again "$dmg"; ok "it puts itself in Applications, opens from there, and puts the disk away" installed; echo "after $((SECONDS-t)) s"; from; sleep 2; shot installed
ok "only one is running" test "$(pgrep -f 'HexSketch.app/Contents' | wc -l)" -eq 1; ls -a /Applications | grep -i hexs
touch $APPS/Contents/an-older-one; again "$dmg"; sleep 4; shot update-open; from; ok "one that is open is not pulled away" test -e $APPS/Contents/an-older-one -a -n "$(pgrep -f "^$APPS/")"
pkill osascript; sleep 1; pkill hexsketch; sleep 1; for v in /Volumes/HexSketch*; do hdiutil detach "$v" -quiet; done
again "$dmg"; ok "and once it is closed, the new one takes its place" installed; ok "all of it" test ! -e $APPS/Contents/an-older-one; pkill hexsketch; sleep 1
# As a download that its owner has allowed: macOS runs it from an address of its own making.
cp "$dmg" "$out/downloaded.dmg"; xattr -w com.apple.quarantine "00c1;$(printf %x "$(date +%s)");Safari;" "$out/downloaded.dmg"; rm -rf $APPS; again "$out/downloaded.dmg"
for _ in $(seq 1 20); do pgrep -fl 'HexSketch.app/Contents' | grep -v ' /Applications/' && break; sleep 0.1; done; /sbin/mount | grep -i hexsketch
ok "a downloaded one does the same" installed; from; shot downloaded; xattr -l $APPS | head -3; ok "and is not asked about twice" bash -c '! xattr /Applications/HexSketch.app | grep -q quarantine'
pkill hexsketch; for v in /Volumes/HexSketch*; do [ -d "$v" ] && hdiutil detach "$v" -force -quiet; done; rm -f "$out/downloaded.dmg"; [ -d $APPS ] || { mnt=$(mktemp -d); hdiutil attach "$dmg" -mountpoint "$mnt" -nobrowse -readonly -quiet; cp -R "$mnt"/HexSketch.app /Applications/; hdiutil detach "$mnt" -quiet; }
codesign --verify --deep --strict --verbose=2 /Applications/HexSketch.app
defaults read com.apple.dock orientation 2>/dev/null
say "an account"
acc=http://127.0.0.1:8124; node --no-warnings "$here/../app-try/accounts.mjs" 8124 "$out/key.txt" > "$out/accounts.log" 2>&1 & sleep 3
code() { curl -s $acc/try/outbox | node -pe 'JSON.parse(require("fs").readFileSync(0)).at(-1).code'; }
sign_in() { "$D" type "$1"; "$D" key return; sleep 2; "$D" type "$(code)"; sleep 2.5; }
launchctl setenv HEXSKETCH_ACCOUNTS $acc
# As it is shipped: somebody else's server signs nobody in.
open /Applications/HexSketch.app; sleep 8; "$D" text >/dev/null; sleep 1; "$D" place 20 40 980 640; sleep 1; shot gate; ok "it asks who you are before anything else" sees "Sign in to HexSketch"
ok "and there is no editor behind it" unseen "Ask AI"
"$D" key escape; sleep 0.5; "$D" key cmd+k; sleep 0.5; ok "with no way round it" sees "Sign in to HexSketch"
"$D" tap "Email address"; sleep 0.4; sign_in pierre@example.org; "$D" type Pierre; "$D" key return; sleep 3; shot stranger; ok "a stranger's server signs nobody in" sees "does not understand"
"$D" key cmd+q; sleep 2; pkill hexsketch; sleep 1
# With the stand-in's key in place of the real one, the stand-in is hexsketch.com.
node "$here/../app-try/key.mjs" "$(ls /Applications/HexSketch.app/Contents/MacOS/*)" "$out/key.txt"; codesign --force --deep -s - /Applications/HexSketch.app
open /Applications/HexSketch.app; sleep 7; "$D" text >/dev/null; sleep 1; "$D" tap "Email address"; sleep 0.4; sign_in marie@example.org; shot gate-name; ok "somebody new is asked their name" sees "One last thing"
"$D" type "Marie Curie"; "$D" key return; sleep 4; shot signed-in; ok "and then it opens" sees "Ask AI"
"$D" key cmd+q; sleep 2; "$D" press "Don’t Save"; sleep 1; pkill hexsketch; sleep 1

say open; open --stderr "$out/stderr.log" --stdout "$out/stdout.log" /Applications/HexSketch.app; sleep 8
"$D" win; shot first; "$D" text | head -60
"$D" place 20 40 980 640; sleep 1
APP=/Applications/HexSketch.app; cd ~/Desktop

say guide and quick add
"$D" press "No, thanks"; sleep 1
"$D" key cmd+k; sleep 1; "$D" type caffeine; sleep 1; shot quickadd
"$D" key return; sleep 1; shot caffeine
ok "caffeine drawn, with its weight" sees 194.19
say menus; "$D" menus | sed -n "/^HexSketch/,\$p"

say cut, paste, undo
"$D" key cmd+x; sleep 1.5; ok "cut empties the sheet" unseen 194.19
osascript -e 'clipboard info'
"$D" key cmd+v; sleep 1.5; ok "paste brings it back" sees 194.19
"$D" key cmd+z; sleep 0.7; ok "undo" unseen 194.19
"$D" key cmd+shift+z; sleep 0.7; ok "redo" sees 194.19
"$D" key cmd+a; "$D" key cmd+c; sleep 1.5; osascript -e 'clipboard info'
"$D" menu Edit Cut; sleep 1.5; ok "Edit > Cut" unseen 194.19
"$D" menu Edit Paste; sleep 1.5; ok "Edit > Paste" sees 194.19; shot pasted

say pinch and zoom
echo "zoom $(zoom)"; "$D" pinch 590 400 2; sleep 1; z=$(zoom); echo "after a pinch out: $z"; ok "pinch out zooms in" test "$z" -gt 200; shot pinched
"$D" pinch 590 400 0.5; sleep 1; echo "after a pinch in: $(zoom)"
"$D" scroll 590 400 -300; sleep 0.7; shot scrolled
"$D" key cmd+/; sleep 0.7; echo "fit: $(zoom)"; "$D" key cmd+-; sleep 0.5; echo "smaller: $(zoom)"; "$D" key cmd+=; sleep 0.5; echo "bigger: $(zoom)"
"$D" menu View "Actual Size"; sleep 0.7; echo "actual size: $(zoom)"

say print
"$D" key cmd+p; sleep 4; shot print; "$D" refuse; sleep 1; "$D" text | grep -vi "statictext \[.*\] [0-9]*$" | head -70; "$D" tap PDF; until_sees "Tags:"; shot print-pdf; "$D" text | grep -i "button\|field" | tail -12
"$D" key cmd+a; "$D" type macprint; sleep 0.5; "$D" key return; sleep 4; shot after-print
p=$(find ~ -name 'macprint*.pdf' -not -path '*/Library/*' 2>/dev/null | head -1); ls -l "$p"; cp "$p" "$out/print.pdf" && sips -g pixelWidth -g pixelHeight "$p" && sips -s format png -Z 900 "$p" --out "$out/00-printed.png" >/dev/null && sips -s format jpeg "$out/00-printed.png" --out "$out/p.jpg" >/dev/null && base64 -b 4000 -i "$out/p.jpg" | sed "s/^/IMG 00-printed /" >> "$out/pictures.txt"
ok "printed on the drawing's own A4" bash -c 'sips -g pixelWidth "$0" | grep -q "59[56]"' "$p"
"$D" text | grep -q "Printer" && "$D" key escape; sleep 1

say dark
"$D" menu View Appearance Dark; sleep 1.5; shot dark; "$D" menus View | grep -A4 Appearance
"$D" key cmd+k; sleep 0.7; "$D" type benz; sleep 0.7; shot dark-quickadd; "$D" key escape; sleep 0.5
"$D" menu View Appearance Light; sleep 1.5; shot light; "$D" menus View | grep -A4 Appearance
"$D" menu View Appearance "Match System"; sleep 1; "$D" menus View | grep -A4 Appearance

say draw by hand
"$D" key cmd+n; sleep 1; shot new; ok "New asks about the drawing first" sees "Save your changes"; "$D" press "Don’t Save"; sleep 1; ok "and gives an empty sheet" unseen 194.19; shot empty
 "$D" move 500 300; "$D" key x; sleep 0.3; "$D" click 500 300; sleep 0.5; shot bond
"$D" move 500 300; "$D" key o; sleep 0.7; "$D" drag 700 300 760 340; sleep 0.7; shot drawn
"$D" click 600 450 right; sleep 0.8; shot context; "$D" key escape

say text in a box is not the drawing
"$D" key cmd+k; sleep 0.7; "$D" type caffeine; sleep 0.5; "$D" key cmd+a; sleep 0.3; "$D" type pyridine; sleep 0.7; shot select-text
ok "Cmd+A in quick add selects the words" sees Pyridine; "$D" key escape; sleep 0.5

say save and open
"$D" key cmd+s; until_sees "Tags:"; shot save; "$D" type wrongname; sleep 0.3; "$D" key cmd+a; sleep 0.3; "$D" type mactry; sleep 0.5; "$D" key return; sleep 2.5; shot saved
find ~ -name 'mactry*' -not -path '*/Library/*' 2>/dev/null; "$D" win
f=$(find ~ -name 'mactry*.cdxml' -not -path '*/Library/*' 2>/dev/null | head -1); ok "a file was saved" test -s "$f"
ok "Cmd+A in the Save window was about the name" bash -c 'basename "$0" | grep -q ^mactry' "$f"
"$D" key cmd+k; sleep 0.7; "$D" type indole; sleep 0.7; "$D" key return; sleep 1; "$D" win
"$D" key cmd+w; sleep 1.5; shot close-asks; "$D" text | grep -i "save\|cancel"; "$D" press Cancel; sleep 1
"$D" key cmd+q; sleep 1.5; shot quit-asks; ok "quitting asks" sees "Save your changes"; pgrep -l hexsketch
"$D" press Cancel; sleep 1; ok "still running" pgrep hexsketch
before=$(wc -c < "$f"); "$D" key cmd+s; sleep 2; shot saved-again
ok "Save does not ask where again" unseen "Tags:"; ok "Save writes the same file" test "$(wc -c < "$f")" -gt "$before"
"$D" win; ok "and there is nothing left to save" bash -c '! "$0" win | grep -q •' "$D"
open -a "$APP" "$f"; sleep 2; "$D" win; shot opened

say "paper that is not the printer's"
# A4 on its side, which neither this Mac nor WebKit would come to by itself.
open -a "$APP" "$here/a4-landscape.cdxml"; sleep 3; "$D" win; shot a4
"$D" key cmd+p; sleep 4; shot a4-print; "$D" tap PDF; until_sees "Tags:"; "$D" key cmd+a; "$D" type maca4; sleep 0.5; "$D" key return; sleep 4
p=$(find ~ -name 'maca4*.pdf' -not -path '*/Library/*' 2>/dev/null | head -1); cp "$p" "$out/a4.pdf"; sips -g pixelWidth -g pixelHeight "$p"
ok "printed on A4, on its side" bash -c 'sips -g pixelWidth "$0" | grep -q "84[12]" && sips -g pixelHeight "$0" | grep -q "59[56]"' "$p"
sips -s format jpeg -Z 900 "$p" --out "$out/p4.jpg" >/dev/null && base64 -b 4000 -i "$out/p4.jpg" | sed "s/^/IMG 00-a4 /" >> "$out/pictures.txt"
"$D" text | grep -q "Printer" && "$D" key escape; sleep 1

say "a molfile, with the window in the Dock"
printf '\n  try\n\n  1  0  0  0  0  0  0  0  0  0999 V2000\n    0.0000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0\nM  END\n' > water.mol
"$D" key cmd+m; sleep 2; open -a "$APP" water.mol; sleep 3; "$D" win; shot molfile; ok "a molfile opens, and the window comes back" sees 18.02

say a crash
"$D" key cmd+k; sleep 0.7; "$D" type aspirin; sleep 0.7; "$D" key return; sleep 5; shot before-crash
drafts() { for f in $(find ~/Library/WebKit -name 'localstorage.sqlite3' 2>/dev/null); do echo "$f"; sqlite3 -readonly "$f" "select key, length(value) from ItemTable"; done; }
drafts; pkill -9 hexsketch; sleep 2; open --stderr "$out/stderr2.log" "$APP"; sleep 6; shot reopened; "$D" text >/dev/null; sleep 1
ok "the drawing is offered back" sees "You left a drawing here"; "$D" win; drafts; "$D" text | tail -8; "$D" press Restore; sleep 1.5; shot restored

say "full screen, resizing, a caption"
frame() { "$D" win | grep -o '(.*' | head -1; }
"$D" key escape; "$D" place 60 60 820 580; sleep 1; was=$(frame); echo "before: $was"
"$D" key ctrl+cmd+f; for _ in $(seq 1 15); do sleep 1; [ "$(frame)" != "$was" ] && break; done; sleep 2; shot fullscreen; echo "in it: $(frame)"
if [ "$(frame)" = "$was" ] && [ "$(uname -m)" = x86_64 ]; then echo "skip  this virtual Mac never went full screen, so there is nothing to come back from"
else
  "$D" key ctrl+cmd+f; sleep 4; echo "after: $(frame)"; shot out-again; ok "the size it had comes back" test "$(frame)" = "$was"
  "$D" move 500 300; sleep 0.3; "$D" key t; sleep 0.5; shot typed-after; ok "and the keyboard still works" sees "Text: click the sheet"
  "$D" key cmd+k; sleep 0.7; ok "quick add too" sees "Natural product"; "$D" key escape; sleep 0.5
fi
"$D" place 40 40 760 500; sleep 1; shot narrow; "$D" place 20 40 980 640; sleep 1
"$D" key escape; "$D" move 900 200; sleep 0.3; "$D" key t; sleep 0.5; shot text-tool; "$D" click 700 250; sleep 0.7; shot caption-open; "$D" type "Yield 85%"; sleep 0.5; shot caption; "$D" key escape; sleep 0.5; shot caption-done
ps -Ao %cpu,rss,comm | grep -i "hexsk\|WebKit" | head
say help, chat, sound
"$D" key shift+/; sleep 1; shot shortcuts; "$D" key escape; sleep 0.5
"$D" menu View "Sound Effects"; sleep 1; "$D" menus View | grep Sound
"$D" press "Ask AI"; sleep 2; shot chat; "$D" text | tail -25
"$D" menu File "Drawing Settings…"; sleep 1; shot settings; "$D" key escape; sleep 0.5
"$D" key cmd+q; sleep 1.5; "$D" press "Don’t Save"; sleep 2

say online
# A made-up key: enough to see it kept, sent, turned down and forgotten. Nothing is ever bought with it.
open "$APP"; sleep 5; "$D" text >/dev/null; "$D" place 20 40 980 640; sleep 1
"$D" key cmd+k; sleep 0.7; "$D" type harmaline; sleep 0.7; "$D" key return; sleep 6; shot looked-up; ok "a name looked up online" sees "C₁₃H₁₄N₂O"
"$D" press "Ask AI"; sleep 1.5; "$D" tap "Or paste an OpenRouter API key"; sleep 1; "$D" tap "OpenRouter API key"; sleep 0.5
"$D" type not-a-real-key; "$D" key return; sleep 4; shot key-kept; ok "a key is taken" sees "Sign out"
"$D" key cmd+q; sleep 1.5; "$D" press "Don’t Save"; sleep 2; open "$APP"; sleep 5; "$D" text >/dev/null; sleep 1; "$D" press "Ask AI"; sleep 5; shot key-remembered
ok "and kept in the Keychain" sees "Sign out"
"$D" tap Message; sleep 0.4; "$D" type "Draw aspirin"; "$D" key return; sleep 8; shot key-refused; ok "OpenRouter turns it down, and the sign-in is back" sees "Sign in with OpenRouter"; "$D" text | tail -14
"$D" tap "Sign in with OpenRouter"; sleep 8; shot sign-in; lsof -nP -iTCP -sTCP:LISTEN | grep -i hexsk
ok "signing in waits for the browser" bash -c 'lsof -nP -iTCP -sTCP:LISTEN | grep -qi hexsk'
osascript -e 'tell application "System Events" to get name of first process whose frontmost is true'
open -a "$APP"; sleep 1.5; shot sign-in-back
"$D" key cmd+q; sleep 1.5; shot quit; "$D" press "Don’t Save"; sleep 2; ok "quit" bash -c '! pgrep hexsketch'
say "a chat, with a pretend OpenRouter on this Mac"
node "$here/../app-try/openrouter.mjs" 8123 > "$out/pretend.log" & pretend=$!
asked() { curl -s --noproxy 127.0.0.1 http://127.0.0.1:8123/seen; }
ask() { "$D" tap Message; sleep 0.4; "$D" type "$1"; "$D" key return; }
sleep 1; open --env HEXSKETCH_OPENROUTER=http://127.0.0.1:8123/api/v1 "$APP"; sleep 5; "$D" text >/dev/null; "$D" place 20 40 980 640; sleep 1
"$D" press "Ask AI"; sleep 2
if ! asked | grep -q "the models"; then echo "WRONG the pretend OpenRouter was not used"; bad=$((bad+1)); else
  "$D" tap "Or paste an OpenRouter API key"; sleep 1; "$D" tap "OpenRouter API key"; sleep 0.5; "$D" type not-a-real-key; "$D" key return; sleep 2
  ask "draw ethanol"; sleep 4; shot chat-drew; ok "the chat draws" sees "46.07"; ok "and its symbols arrive whole" sees "ΔH‡ →"
  ask "slow please"; sleep 3; "$D" press Stop; sleep 1.5; shot chat-stopped; ok "Stop ends it quietly" sees "Stopped"; ok "and OpenRouter is let go" bash -c 'curl -s --noproxy 127.0.0.1 http://127.0.0.1:8123/seen | grep -q "slow please[^}]*cut short"'
  ask "broken"; sleep 3; shot chat-broken; ok "a lost connection is said in words" sees "was lost part way"
  "$D" press "Try again"; sleep 3; shot chat-again; ok "Try again answers" unseen "was lost part way"; ok "without the half reply" unseen "This will stop in the"
  ask "slow again"; sleep 1.5; "$D" type "next question"; "$D" key return; sleep 0.8; ok "Return does not cut an answer short" sees "Still answering"; shot chat-early; "$D" press Stop; sleep 1
  "$D" press "Sign out"; sleep 1; asked; echo
fi
"$D" key cmd+q; sleep 1.5; "$D" press "Don’t Save"; sleep 2; kill $pretend
say "what the app itself complained of"; cat "$out"/std*.log; ls ~/Library/Logs/DiagnosticReports | grep -i hexs
say "signing out, and a closed account"
open "$APP"; sleep 5; "$D" text >/dev/null; "$D" place 20 40 980 640; sleep 1; "$D" menus HexSketch | head -12
"$D" menu HexSketch "Sign Out of HexSketch…"; sleep 2; "$D" press "Don’t Save"; sleep 2; shot signed-out; ok "signing out shuts it" sees "Sign in to HexSketch"
"$D" press "Sign in with your browser"; sleep 6; url=$(osascript -e 'tell application "Safari" to get URL of front document'); echo "Safari was sent to ${url%%&*}"; shot browser
node "$here/../app-try/browser.mjs" "$url" pierre@example.org; sleep 2.5; shot from-browser; ok "signing in with the browser opens it" sees "Ask AI"
echo "in front: $(osascript -e 'tell application "System Events" to get name of first process whose frontmost is true')"
osascript -e 'tell application "Safari" to quit' 2>/dev/null; open "$APP"; sleep 1; "$D" menu HexSketch "Sign Out of HexSketch…"; sleep 2; "$D" press "Don’t Save"; sleep 1.5
"$D" tap "Email address"; sleep 0.4; sign_in marie@example.org; sleep 1; ok "and signing in opens it again, with no name asked" unseen "Email address"; shot back-in
"$D" key cmd+q; sleep 2; "$D" press "Don’t Save"; sleep 1.5; curl -s -X POST "$acc/try/block?email=marie@example.org"; echo
open "$APP"; sleep 7; "$D" text >/dev/null; sleep 1; shot closed-account; ok "a closed account shuts it at the next start" sees "You were signed out"
"$D" key cmd+q; sleep 1.5; curl -s $acc/try/seen; echo

echo; echo "$bad wrong"
