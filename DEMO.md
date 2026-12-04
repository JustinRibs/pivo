# Wrapped — local demo

Runs the whole year-end flow on your real numbers without touching your real
install or sending a real email.

## Safety

- **Separate database.** Everything lives in `./data-demo`. The seed script
  refuses to run if `DATA_DIR` points at `./data`, and reads your real database
  read-only.
- **Mail goes nowhere.** SMTP is pinned to `localhost:1025`, a catcher running
  in Docker. The control panel shows a red banner if that ever changes.
- **Separate link secret.** The demo mints its own, so demo links don't work
  against your real install and vice versa.

`data-demo/` is gitignored. Delete it whenever you like.

## Start

```bash
npm run demo:mail    # mail catcher (Docker), once
npm run demo:seed    # build ./data-demo from your real data
npm run demo         # run the app against the demo database
```

Then open:

| | |
|---|---|
| http://localhost:3000/demo.html | Control panel — the whole workflow |
| http://localhost:8025 | Inbox — every email that gets "sent" |

## The workflow

1. **Build the year.** Reads play history from Tautulli and freezes it as a
   snapshot. The seed copies your existing 2026 one, so this is only needed if
   you want to rebuild.
2. **See the email.** The preview is exactly what lands in an inbox.
3. **Send it.** Goes to all seeded recipients through the catcher. The result
   says how many got a personal card.
4. **Open someone's Wrapped.** The same per-viewer links the email carries.

## What's seeded

Recipients come from the snapshot itself, so personalisation genuinely matches:
every viewer with an email on their Plex account, marked active. Viewers with no
email are skipped — they can't receive anything.

One extra recipient, `no-plex-account@demo.local`, is deliberately **not** a
viewer. It shows what someone with no watch history receives: the server's year,
no personal card, no link.

## Stop / reset

```bash
npm run demo:stop    # stop the mail catcher
npm run demo:reset   # wipe ./data-demo and seed it again
```

## Before this goes near real recipients

The demo sets two things your real install still needs:

- `public_url` — without it the Wrapped button renders nowhere.
- Active recipients — imports land inactive on purpose, so you review them first.
