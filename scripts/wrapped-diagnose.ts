/**
 * Why does nobody get a personal card?
 *
 * Personalisation matches a recipient's email against the viewer emails stored
 * on the snapshot. Those viewer emails come from Tautulli's get_users at
 * generate time. This prints both sides so the mismatch is visible rather than
 * guessed at.
 *
 *   DATA_DIR=./data npx tsx scripts/wrapped-diagnose.ts
 *   DATA_DIR=./data YEAR=2026 npx tsx scripts/wrapped-diagnose.ts
 */
import { getWrappedSnapshot, listRecipients } from '../src/db.js';

const year = Number(process.env.YEAR || new Date().getFullYear());
const snapshot = getWrappedSnapshot(year);

if (!snapshot) {
  console.log(`No ${year} snapshot exists yet. Generate one first.`);
  process.exit(0);
}

const recipients = listRecipients();
const active = recipients.filter((r) => r.active);
const viewersWithEmail = snapshot.users.filter((u) => u.email);

const norm = (e: string | undefined) => (e || '').trim().toLowerCase();
const snapEmails = new Set(viewersWithEmail.map((u) => norm(u.email)));
const activeEmails = new Set(active.map((r) => norm(r.email)));
const matched = [...activeEmails].filter((e) => snapEmails.has(e));

console.log(`\nSnapshot ${year}  (generated ${snapshot.generatedAt})`);
console.log(`  viewers                      ${snapshot.users.length}`);
console.log(`  ...with an email on file     ${viewersWithEmail.length}`);
if (snapshot.userLookupFailed) {
  console.log(`  NOTE: Tautulli's user lookup FAILED when this snapshot was built.`);
}
console.log(`\nRecipients`);
console.log(`  total                        ${recipients.length}`);
console.log(`  active                       ${active.length}`);
console.log(`\nMatches: ${matched.length}\n`);

if (matched.length === active.length && active.length > 0) {
  console.log('Everyone active matches a viewer. Nothing to fix.');
  process.exit(0);
}

if (active.length === 0) {
  console.log('No active recipients. Activate people on the Recipients page.');
} else if (viewersWithEmail.length === 0) {
  console.log('The snapshot has no viewer emails, so nothing can match.');
  console.log(
    snapshot.userLookupFailed
      ? 'Tautulli could not be reached when it was built. Fix that and regenerate.'
      : 'Tautulli returned users but none had an email. Check Tautulli -> Users.'
  );
} else if (matched.length === 0) {
  console.log('Both sides have emails, but none line up. Compare these:');
  console.log('\n  On the snapshot (from Plex/Tautulli):');
  for (const e of [...snapEmails].sort().slice(0, 15)) console.log(`    ${e}`);
  console.log('\n  Active recipients:');
  for (const e of [...activeEmails].sort().slice(0, 15)) console.log(`    ${e}`);
  console.log('\n"Import from Plex" on the Recipients page adds people using the exact');
  console.log('addresses Tautulli reports, which removes this class of mismatch.');
} else {
  const unmatched = [...activeEmails].filter((e) => !snapEmails.has(e));
  console.log(`${matched.length} match, ${unmatched.length} do not:`);
  for (const e of unmatched.sort().slice(0, 15)) console.log(`    ${e}`);
  console.log('\nThose people get the server recap without a personal card, which is');
  console.log('correct if they have no Plex account — check they are not typos.');
}

const missed = snapshot.users.filter((u) => !u.email || !activeEmails.has(norm(u.email)));
if (missed.length) {
  console.log(`\n${missed.length} viewer(s) would receive nothing at all:`);
  for (const u of missed.slice(0, 15)) {
    console.log(`    ${u.name}${u.email ? ` <${u.email}>` : ' (no email on the snapshot)'}`);
  }
}
