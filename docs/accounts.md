# Accounts

HexSketch for Mac and Windows opens only for somebody with a HexSketch
account. Accounts are free. hexsketch.com, the Claude connector and the
command line need none.

- **Sign-up:** <https://hexsketch.com/signup>, or in the application itself.
  An email address, a six-digit code, a name; institution, role and news by
  email are optional. No passwords. Signing up on the website starts the
  download, and the application then takes the sign-in from the browser
  (`/connect`), with no second code.
- **Database:** Cloudflare D1, `hexsketch-accounts`
  (`apps/web/migrations/0001_accounts.sql`).
- **Server:** `apps/web/accounts.ts`, in the hexsketch.com Worker.
- **The lock:** `apps/desktop/src-tauri/src/account.rs`.

## Putting it in place, once

Needs the Workers Paid plan, for the emails.

```bash
npx wrangler login
```

```bash
npm run accounts:setup
```

That makes the database, makes the signing key (the secret half goes straight
to Cloudflare; the public half into `apps/desktop/src-tauri/account-key.pub`)
and turns on email from hexsketch.com. Commit the two files it changes, then:

```bash
npm run deploy:web
```

Then merge and publish the installers (`docs/releasing.md`). An application
built before the key was made can sign nobody in.

Put the website live before the installers: a new installer without the
website cannot be opened.

## Day to day

```bash
npm run accounts
```

`-- list 20`, `-- export people.csv` (add `--news` for a mailing list: only
those people agreed to one), `-- block`, `-- unblock` and `-- delete` with an
email address. The database is also in the Cloudflare dashboard under Storage &
Databases > D1.

People can see, correct, download and delete their own details at
<https://hexsketch.com/account>. `/privacy` says what is kept; if you keep more, change it
there first.

## How the lock works

Signing in gives the application a *pass*: who it is for and until when (30
days), signed by the server. The application checks the signature with the
public key built into it, on the Rust side, before it answers anything the
window asks for. It fetches a new pass each time it opens and once a day.

| | |
|---|---|
| No account, or not signed in | the sign-in screen, and nothing behind it |
| Account closed or deleted, or "Sign out everywhere" | stops the next time it opens, or within a day |
| No internet | works for 30 days since it last reached hexsketch.com |
| A copied or edited pass, another server, the clock put back | refused |

**What it cannot do.** The source is public, so somebody able to program can
build a copy with the lock taken out, or alter their own copy. No check that
runs on the user's own computer prevents that. It stops everybody else. The
licence lets people change and use HexSketch themselves but not hand it on
as a product; to forbid taking the lock out, that has to be added to
`LICENSE`, with a lawyer.

## If the key gets out

```bash
npm run accounts:setup -- --new-key
```

Everybody then has to install a new build and sign in again.
