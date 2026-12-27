# HexSketch for the desktop

HexSketch as an application for macOS and Windows: the editor you use at
hexsketch.com, in a window, with the things only an application has — the
operating system's own file dialogs, a real menu bar, files that open
HexSketch when you double-click them, and an OpenRouter key kept in your
Keychain rather than in a browser.

## What is the same, and why

The chemistry is not rewritten. The editor, the SMILES and molfile readers,
the IUPAC naming, the layout, the hazard screening and the AI tools are the
same code that runs on the website, running here in the window. There are
about 37,000 lines of it, 18,700 of which are naming rules.

That is a decision and not a shortcut. A structure drawn in the application
and the same structure drawn on the website have to *be* the same structure —
read by the same parser, named by the same rules, written to the same CDXML.
Two editors would answer differently sooner or later, and a chemist cannot
use a program that disagrees with itself about what they drew.

So the Rust is the application, not the chemistry: the process, the window,
the menus, the files, the settings, and the talking to OpenRouter.

## What the application adds

| | Website | Application |
|---|---|---|
| Opening a file | the browser's file picker | the system's dialog, files dropped on the window, `.cdxml` `.mol` `.sdf` opening HexSketch when double-clicked, Open Recent |
| Saving | a download, every time | **Save** writes over the file you opened, in the format that file already is; **Save As…** asks where |
| Menus | drawn in the page | the operating system's own menu bar, with the shortcuts it expects |
| The OpenRouter key | the browser's local storage | the Keychain (macOS) or Credential Manager (Windows) |
| Signing in to OpenRouter | a pop-up that comes back through hexsketch.com | your browser, coming back to a port on your own machine — the code reaches no website |
| An account | not needed | needed, and free |
| The window | a tab | opens where you left it |
| Send Feedback | posts to the website it came from | posts to hexsketch.com, which is told to expect it (`apps/web/worker.ts`) |

Everything else — drawing, shortcuts, names, analysis, copy and paste with
Word and PowerPoint, Ask AI — behaves as it does on the website.

The one thing the website's menus have and these do not is the colour
swatches, which are a panel and not a list, so they cannot be a menu item.
They are on the right-click menu, as they are on the website.

### What Save writes

Save writes the file back as whatever it already is: a `.mol` stays a
molfile, a `.cdxml` stays ChemDraw XML. This matters more than it sounds.
Every reader trusts a file's name before it looks inside, HexSketch's
included, so a `.mol` holding ChemDraw XML is a file nothing can open — not
HexSketch, not ChemDraw. Saving in one format under another file's name does
not convert a file, it breaks it.

A molfile holds a structure and nothing else: no reaction arrows, no
captions, no drawn shapes. If the drawing has any of those and the file you
opened is a molfile, Save says so and offers ChemDraw XML, which keeps all of
it. A drawing that is only a structure saves straight back to its molfile
with nothing to say about it.

Two formats cannot be written back over at all, so Save asks where to put the
drawing instead of touching them: an SD file, because it holds a list of
structures and HexSketch shows only the first, so writing one back would
throw away the rest; and a PNG, because a picture is not the document, even
though HexSketch can read the structure it put in one.

Saving writes the file beside itself and moves it into place, rather than
emptying it and filling it again. A crash, a full disk or a network share
that goes away mid-save therefore leaves the drawing that was there, not half
of each; and a file that was private to its owner stays that way.

### What a dialog calls the file

Save As, Save as MOL and every Export offer the drawing's own name: on
`tosylate-route.mol` they suggest `tosylate-route.cdxml` and
`tosylate-route.png`, not `structure.cdxml` and `drawing.png`. The editor
suggests those stand-ins because on the website there is no file to name it
after; the desktop app has one, so it says so through `files.baseName` and
every dialog picks it up. Before a new drawing has been saved there is still
no file, and the stand-in stands.

### What opening a file does

Dropping a file on the window opens it, and asks about unsaved work first,
just as Open does. HexSketch shows one drawing at a time, so if several files
are dropped at once the first opens and the status bar says the others did
not.

A file HexSketch cannot read does not become the document. The drawing on
screen is left alone, the window keeps its name, and Save still writes to
whatever was open before — so opening a damaged file cannot destroy it by
writing the wrong drawing over it. When the file came from a double-click
rather than from the Open dialog, the reason is a dialog rather than a line
in the status bar: nobody is watching the window when the operating system
starts HexSketch, and an empty sheet with no explanation is the worst
possible answer.

### Names from the disk

A file name is written into the two dialogs as text, never as markup. Names
may hold any character but `/` on macOS and Linux, angle brackets and quotes
among them, and script in this window is not idle mischief: the window reads
and writes files through HexSketch's own commands, so a drawing sent to
someone could otherwise read or overwrite their other files. Everywhere else
a name reaches the screen it goes through the status line, which sets text
and not markup.

### A damaged file is not taken as the document

Opening a file only makes it the document — the name in the title bar, the
entry in Open Recent, the file Save writes over — once the editor says it
read a drawing out of it. A molfile that is damaged throws, and always did.
CDXML does not: it is read leniently, which is what lets HexSketch open the
dialects other programs write, so a damaged file comes back as a drawing
rather than as an error. Two damages are now refused instead:

- **Nothing came out of it.** Contents turned to rubbish still carry the
  `<CDXML>` that says what the file is, and read as an empty drawing —
  indistinguishable from a file saved empty. Neither is taken.
- **The file stops in the middle.** A copy that was cut short leaves a root
  element opened and never closed, and the reader hands back whichever atoms
  survived. That is the worse kind of wrong, because a partial structure
  looks like a drawing.

Either way the drawing on screen stays as it was, the file is not adopted,
and a dialog says why — so the next Save cannot write a blank, or a fragment,
over the bytes a chemist might still recover their route from.

### Large drawings

Laying a structure out, and finding its rings, used to cost time squared in the
size of the molecule or worse. How much it costs now depends on the shape:

| | before | now |
| --- | --- | --- |
| 20,000 atoms in a chain, laid out | 145 s | 0.14 s |
| 1,600 atoms of polystyrene, laid out | 15 s | 0.7 s |
| 800 atoms of peptide, laid out | 18 s | 2 s |
| 1,200 atoms, one repaint | 154 ms | 11 ms |

A plain chain is linear. A molecule whose branches run into each other is not,
because each clash is untangled in turn: 3,200 atoms of peptide take about 18 s
to read.

Naming stops at 300 atoms, and everything up to there is meant to take under a
second. It did not: 290 carbons took 39 s, and polyethylene glycol doubled with
every unit, so that a 36-unit linker would have frozen the window for hours.

### What a saved file can carry

Captions and labels are whatever is typed or pasted into them, and XML — which
is what both CDXML and SVG are — cannot carry most control characters. One in
a caption used to produce a file no XML parser would read: an exported picture
that would not open, and a saved drawing that HexSketch's own lenient reader
took back quite happily while ChemDraw and everything else refused it. They
are taken out when the file is written. Nothing visible is lost, because none
of them show on screen.

### What will not be opened at all

A drawing lives in an ordinary file, and ordinary files end. Anything that is
not one — a device, a pipe, a socket, a directory — is refused before a byte
is read, because reading `/dev/zero` takes every byte of memory there is and
brings the machine down before HexSketch is killed. So is a file over 512 MB,
against the 262 MB SD file that opens today.

### What is kept, and how much of it

Three things grow as the application is used, and each has a limit:

- **Undo**: 500 steps, whether they came from an edit, a drag, opening a file
  or a redo. Each step is a copy of the whole drawing, so this is the
  difference between a session that settles and one that climbs — two thousand
  drags of a 120-atom structure cost 115 MB before the limit covered them, and
  29 MB after.
- **The chat conversation**: 200,000 characters, roughly 50,000 tokens. The
  whole conversation goes to the model with every message, so without a limit
  each message costs more than the last and a long session eventually passes
  what the model can hold. Exchanges are dropped whole from the oldest end,
  and the panel says when it happens.
- **The sign-in callback**: 16 KB of request, against a real one of a couple
  of hundred bytes.

### Where the window opens

The window reopens where it was left, unless that place is on a screen that
is no longer attached. A window remembered while docked to a monitor would
otherwise reopen off to the left of a laptop screen, invisible and impossible
to drag back, and HexSketch would look as though it had not started. Enough
of the title bar has to be on a screen attached now; if it is not, the
system places the window.

Quit is HexSketch's own menu item, not the operating system's. The system's
one is `terminate:`, which on macOS ends the process where it stands — tao
implements no `applicationShouldTerminate:`, so nothing is asked and nothing
can answer. An ordinary item sends ⌘Q to the handler, which closes the
window, and closing the window is what asks about an unsaved drawing.

What that does not reach is the Dock's own Quit, and Force Quit: both go
straight to `terminate:`, and nothing in tao, wry or Tauri implements the
delegate method that would let the drawing be asked about first. Catching
those would mean Objective-C of our own. The menu item and ⌘Q are the ways
people leave an application, and those are covered.

Links out of the window — Help ▸ Star on GitHub, Help ▸ Use with Claude —
go to the browser through the opener permission, which is held to `https://`
addresses in `capabilities/default.json`. The permission grants the command
with no list of its own, so leaving the list out refuses every link rather
than allowing them all; a test checks that every address the editor offers
is one the list allows.

## The account it needs

HexSketch opens only for somebody signed in to a free HexSketch account, made
in the window itself or at hexsketch.com/signup. The lock is in Rust
(`src-tauri/src/account.rs`): before anything the window asks for is done, it
checks a pass signed by hexsketch.com, and the editor is not loaded until
there is one (`src/gate.ts`). It works for 30 days without a connection.
Saving is never refused, so an account closed while somebody works does not
cost them their drawing. The whole of it, and what it cannot do:
`docs/accounts.md`.

The sign-in is kept in `account.json` beside the settings, readable only by
the user, and not in the Keychain: a Mac asks for the login password again
whenever an application without an Apple certificate has been updated and
wants something it stored there.

## Installing it

People get it from <https://hexsketch.com/download>, which says what to click.

- **Mac:** open the `.dmg` and double-click HexSketch in it. Opened from its
  disk image it copies itself to Applications, starts again from there and
  puts the image away (`src-tauri/src/install.rs`). Dragging it across works
  too.
- **Windows:** open the `.exe`. It installs with nothing to click, and
  HexSketch opens (`src-tauri/installer/one-click.nsh`). It is installed for
  the person running it, so it needs no administrator; `/D=C:\Folder` puts it
  somewhere else, and `/S` or `/P` are for scripts. The `.msi` installs for everybody on the computer, for people
  who look after many.

The pictures are drawn by `tools/build/installer-art.mjs`.

### The warnings, and how to be rid of them

Unless there is a certificate, both systems object the first time. On a Mac:
"Apple could not verify HexSketch is free of malware", with only **Done** to
click, and then **System Settings ▸ Privacy & Security ▸ Open Anyway**. On
Windows, SmartScreen: **More info**, then **Run anyway**. If a Mac says
HexSketch is **damaged**, clear the mark the download left on it:

```bash
xattr -dr com.apple.quarantine /Applications/HexSketch.app
```

(The Mac application is signed ad hoc, `signingIdentity: "-"`, so that its
signature holds together; without that "damaged" is what everybody would see.)

**Mac.** Join the Apple Developer Program (99 USD a year), make a *Developer ID
Application* certificate, and add these repository secrets; the Desktop
workflow then signs and notarises. This has not been tried yet, there being no
certificate. Once it works, take "Allow it, once" out of
`apps/web/download.html`, `apps/web/src/download.ts` and the picture.

| Secret | |
|---|---|
| `APPLE_CERTIFICATE` | the certificate and its key, exported as `.p12`, in base64 |
| `APPLE_CERTIFICATE_PASSWORD` | the password it was exported with |
| `APPLE_SIGNING_IDENTITY` | its name: `Developer ID Application: … (TEAMID)` |
| `APPLE_ID`, `APPLE_PASSWORD` | your Apple ID, and an app-specific password for it |
| `APPLE_TEAM_ID` | the ten characters in the name |

**Windows.** Needs a code signing certificate or Azure's signing service, and
a step in the workflow: <https://v2.tauri.app/distribute/sign/windows/>.

## Building it

Node and a Rust toolchain, then from the repository root:

```bash
npm install
```

```bash
npm run dev --workspace @hexsketch/desktop
```

That opens the application with the editor reloading as you change it.

To build an installer for the machine you are on:

```bash
npm run build --workspace @hexsketch/desktop
```

The result is under `src-tauri/target/release/bundle`: a `.dmg` on macOS, a
`.msi` and an `.exe` on Windows.

### macOS and Windows installers

An installer can only be built on the kind of machine it is for, so
`.github/workflows/desktop.yml` builds both: a `.dmg` for Apple silicon on a
macOS runner, and an `.msi` and `.exe` on a Windows runner. Run it from the
Actions tab and the installers are attached to the run.

The Mac build is **Apple silicon only** — it will not run on a Mac with an
Intel chip. The workflow mounts the `.dmg` it just built, reads the
architecture out of the binary inside it, and fails if that is anything but
`arm64`, so a build for the wrong chip cannot reach anyone by mistake.

It is built on an Intel runner, which is less odd than it sounds: a Mac with
an Intel chip builds for Apple silicon perfectly well, being the same
toolchain and the same SDK with only the chip underneath different. An arm64
runner would be the obvious choice, but free ones are heavily oversubscribed
and never got a machine in three attempts, so the build is not left waiting
on one.

Pushing a version tag puts them on hexsketch.com/download as well
(`docs/releasing.md`).

### Linux

The application builds and runs on Linux too, which is how it is tested in
CI. It needs `libwebkit2gtk-4.1-dev`, `libgtk-3-dev`,
`libayatana-appindicator3-dev`, `librsvg2-dev` and `patchelf`. Two things
differ there: there is no password store in a bare container, so the
OpenRouter key is kept in memory for as long as the application runs rather
than written to a file; and `.cdxml` and `.mol` are not registered as
HexSketch's to open, because Tauri writes file associations on macOS and
Windows only. A file given on the command line still opens.

## How it is laid out

```
apps/desktop/
  index.html, src/        the window: the website's editor, plus the bridges
    main.ts                 mounts the editor and wires it to the Rust side
    menu.ts                 turns the editor's menus into the native menu bar
    native.ts               the Rust side, as the window sees it
    openrouter.ts           the chat's backend, going through Rust
  src-tauri/
    src/                    the application: windows, menus, files, commands
    crates/openrouter/      OpenRouter: sign-in, models, streaming chat
    crates/store/           settings, recent files, the key in the password store
```

The two crates under `src-tauri/crates` have no dependency on Tauri or on a
window, which is why they can be tested anywhere:

```bash
npm run test:rust --workspace @hexsketch/desktop
```

42 tests cover the streamed reply (fed to the reader cut at every byte
boundary, because the network splits where it likes), tool calls arriving in
pieces and out of order, each failure a user can meet and which of them means
the key is no longer good, stopping a turn mid-reply, the sign-in exchange
(checked against the worked example in RFC 7636), which models the chat
offers, and the settings file.

The menu bar's crossing from the editor to the operating system is tested
with the rest of the TypeScript, by `npm test`.

## The menu bar

There is one set of menus and the editor owns it. At startup the window walks
the editor's own menu data — the items, their shortcuts, which are ticked,
which are greyed out — and sends it to Rust, which builds a real menu from
it. Each item is named by where it sits (`File/New`,
`Object/Align/Left Edges`); a click comes back with that name and the window
runs the editor's own function.

So the native menu and the editor cannot drift apart, check marks and
greyed-out items follow the drawing as you draw, and an item added to the
editor appears in the menu bar with no change to the application.

## Ask AI

The chat is the website's, with its transport swapped: the model is reached
from Rust rather than from the page, so the key never enters the webview and
the request carries no browser origin.

The chemistry tools the model calls are *not* in Rust — they are the
editor's, and they run where the drawing is. A turn goes: the window sends
the conversation, Rust streams the reply back as the model writes it, the
window runs whatever tool the model asked for, and sends the conversation
again.

Signing in opens your browser at OpenRouter and listens on a port on this
machine for it to come back. A desktop application has no website to return
to, and sending the code through one would be handing it to somebody else.
The exchange is PKCE: a random secret stays on this machine and only its
SHA-256 is sent out, so the code is worth nothing to anyone who intercepts
it. A `state` goes out with it and must come back unchanged, so a knock on
the port carrying somebody else's code is not mistaken for the answer to
this sign-in.

The key OpenRouter makes is labelled **HexSketch**. Left to itself it would
be named after the loopback address, and the port in that address is a fresh
random one each time — so signing in twice would leave two keys called
things like `localhost:49812` and `localhost:51423`, with nothing to say
which was which when you came to revoke one.

You can also paste a key, which goes to the same place.
