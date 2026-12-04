/**
 * Builds a throwaway demo install so the Wrapped flow can be run end to end.
 *
 * Writes to its own DATA_DIR (./data-demo by default), so the real database is
 * never touched. Mail is pointed at the local catcher on 1025 — with these
 * settings the app cannot reach a real mail server even if asked to send.
 *
 *   npm run demo:seed
 *
 * Re-running is safe: it rebuilds the demo database from scratch.
 */
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { DATA_DIR } from '../src/config.js';
import { db, importRecipient, saveWrappedSnapshot, updateSettings } from '../src/db.js';
import type { WrappedSnapshot } from '../src/types.js';

const SOURCE_DB = process.env.SOURCE_DB || path.resolve('./data/pivo.db');
const YEAR = Number(process.env.DEMO_YEAR || 2026);
const PUBLIC_URL = process.env.DEMO_PUBLIC_URL || 'http://localhost:3000';

function fail(msg: string): never {
  console.error(`\n  ${msg}\n`);
  process.exit(1);
}

if (path.resolve(DATA_DIR) === path.resolve('./data')) {
  fail('Refusing to seed into ./data — the demo must use its own DATA_DIR.\n  Run it through `npm run demo:seed`, which sets DATA_DIR=./data-demo.');
}
if (!fs.existsSync(SOURCE_DB)) {
  fail(`Can't find your real database at ${SOURCE_DB}.\n  Set SOURCE_DB to point at it, or run the app once to create it.`);
}

console.log(`\n  Demo data dir : ${path.resolve(DATA_DIR)}`);
console.log(`  Reading from  : ${SOURCE_DB}  (read-only)\n`);

const source = new Database(SOURCE_DB, { readonly: true, fileMustExist: true });

// --- Brand + connection settings, copied so the demo looks like the real thing
const srcSettings = new Map<string, string>(
  (source.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[]).map((r) => [r.key, r.value])
);
const copy = (k: string, fallback = '') => srcSettings.get(k) ?? fallback;

updateSettings({
  brand_name: copy('brand_name', 'Plex De Ribs'),
  brand_accent: copy('brand_accent', '#00a3d7'),
  brand_logo_path: copy('brand_logo_path'),
  brand_footer_html: copy('brand_footer_html'),

  // Tautulli is copied so "Generate" works against live history if you want it.
  tautulli_url: copy('tautulli_url'),
  tautulli_api_key: copy('tautulli_api_key'),

  // Everything below is demo-only and deliberately local.
  public_url: PUBLIC_URL,
  smtp_host: 'localhost',
  smtp_port: 1025,
  smtp_secure: 0,
  smtp_user: '',
  smtp_pass: '',
  smtp_from_name: `${copy('brand_name', 'Plex De Ribs')} (demo)`,
  smtp_from_email: 'wrapped@demo.local'
});

// --- The year itself, copied rather than recomputed so the demo works offline
const row = source.prepare('SELECT payload FROM wrapped_snapshots WHERE year = ?').get(YEAR) as
  | { payload: string }
  | undefined;

if (!row) {
  fail(
    `Your real database has no ${YEAR} snapshot to copy.\n` +
      `  Generate one first:  curl -X POST http://localhost:3000/api/wrapped/${YEAR}/generate`
  );
}

const snapshot = JSON.parse(row.payload) as WrappedSnapshot;

// Every viewer in the DEMO gets a demo.local address, replacing any real one.
// Two reasons: a snapshot built while Tautulli was unreachable carries no
// emails at all (they come from get_users, not from history), and a demo rig
// should never hold a real person's address — the only mail it can reach is
// Mailpit on localhost anyway.
let synthesised = 0;
const taken = new Set<string>();
for (const u of snapshot.users) {
  const handle = u.name.toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '')
    || `viewer${u.userId}`;
  // Two Plex accounts can share a display name, and a shared address would make
  // them share a personal card. Real emails are unique, so demo ones must be.
  const unique = taken.has(handle) ? `${handle}.${u.userId}` : handle;
  taken.add(unique);
  if (!u.email) synthesised += 1;
  u.email = `${unique}@demo.local`;
}
// --- Sample AI copy.
//
// IMPORTANT: this is hand-written placeholder text, NOT model output. The demo
// has no API key and never calls a model, but the AI verdict card and the
// email's AI headline only appear when a snapshot carries this copy — so
// without it there is nothing to look at. The top few viewers get it; the rest
// deliberately fall back to the computed persona line, which is what everybody
// sees when ai_wrapped_copy is off.
const SAMPLE_AI: Record<number, { headline: string; blurb: string }> = {
  0: { headline: 'Keeper of the Late Shift',
       blurb: 'You and Slow Horses went the distance while everyone else slept. Nobody else on this server kept hours like yours.' },
  1: { headline: 'The Dance Moms Scholar',
       blurb: 'You did not dabble. You enrolled, attended every class, and graduated with honours in competitive dance drama.' },
  2: { headline: 'Quahog Resident',
       blurb: 'You treated Family Guy less like a show and more like a postcode. The commute was short and the hours were long.' }
};
const ranked = [...snapshot.users].sort((a, b) => a.rank - b.rank);
ranked.forEach((u, i) => {
  const sample = SAMPLE_AI[i];
  if (!sample) return;
  u.aiHeadline = sample.headline;
  u.aiBlurb = sample.blurb;
});
snapshot.server.aiLine =
  `${snapshot.users.length} of you turned ${YEAR} into ${snapshot.server.watched} of television, ` +
  `and somebody had to be first.`;

saveWrappedSnapshot(snapshot);
console.log(`  Snapshot      : ${YEAR} — ${snapshot.server.plays.toLocaleString()} plays, ${snapshot.server.watched}, ${snapshot.users.length} viewers`);

// --- Recipients, drawn from the snapshot so personalisation actually matches
db.prepare('DELETE FROM recipients').run();

let seeded = 0;
for (const u of snapshot.users) {
  if (!u.email) continue;
  // Active, because imports land inactive in the real app (you review them
  // first) and a demo with nobody to send to is no demo.
  importRecipient(u.email, u.name, 1);
  seeded += 1;
}

// One recipient who is deliberately NOT a viewer, to show what a person with no
// Plex history receives: the server's year, with no personal card.
importRecipient('no-plex-account@demo.local', 'Someone Without Plex', 1);

console.log(`  Recipients    : ${seeded} matched to a viewer, 1 unmatched control`);
console.log(`  Addresses     : all rewritten to @demo.local${synthesised ? ` (${synthesised} viewer(s) had none on file)` : ''}`);
// A snapshot is a frozen payload: it only carries the fields the engine
// computed on the day it ran. If the engine has gained fields since, the copy
// is stale and those cards simply will not appear. Say so rather than letting
// it look like a rendering bug.
const missing = (['longestStreak', 'funComparison'] as const)
  .filter((k) => !snapshot.users.some((u) => u[k] !== undefined));
if (missing.length) {
  console.log(`\n  NOTE: the ${YEAR} snapshot in your real database predates ${missing.join(' and ')}.`);
  console.log(`        Those cards will be missing here until you regenerate it (Tautulli must be up).`);
}

console.log(`  AI copy       : SAMPLE text on the top ${Object.keys(SAMPLE_AI).length} viewers — hand-written, not model output`);

source.close();

console.log(`
  Ready. Start the demo with:

    npm run demo

  Then open  ${PUBLIC_URL}/demo.html   — the control panel
             http://localhost:8025     — the inbox
`);
