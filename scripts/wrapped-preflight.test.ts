/**
 * The flight check must never throw. It is the thing you run when something is
 * already wrong, so it has to survive every half-configured state rather than
 * returning a 500 that tells you nothing.
 *
 *   DATA_DIR=./data-demo npx tsx scripts/wrapped-preflight.test.ts
 */
import assert from 'node:assert';
import { runWrappedPreflight } from '../src/wrapped-preflight.js';

const PUBLIC_DIR = new URL('../public', import.meta.url).pathname;

// A year with no snapshot, while recipients exist, crashed with
// "Cannot read properties of null (reading 'userLookupFailed')": the personal
// cards check dereferenced the snapshot without checking it existed.
const missing = await runWrappedPreflight(2099, { publicDir: PUBLIC_DIR });
assert.equal(missing.ready, false, 'a year with no snapshot cannot be ready');
assert.ok(
  missing.checks.some((c) => c.id === 'snapshot' && c.status === 'fail'),
  'it should say the snapshot is missing'
);
assert.ok(
  !missing.checks.some((c) => c.id === 'matching'),
  'with no snapshot there is nothing to match, so that check must stay quiet ' +
    'rather than blaming the recipient list'
);
assert.equal(missing.counts.viewers, 0);

// Every check must carry text a person can act on.
for (const c of missing.checks) {
  assert.ok(c.label && c.detail, `check ${c.id} is missing its label or detail`);
  assert.ok(['pass', 'warn', 'fail'].includes(c.status), `check ${c.id} has a bogus status`);
}

// Whatever the configuration, ready must mean exactly "nothing failed".
for (const year of [2099, new Date().getFullYear()]) {
  const r = await runWrappedPreflight(year, { publicDir: PUBLIC_DIR });
  assert.equal(
    r.ready,
    !r.checks.some((c) => c.status === 'fail'),
    `ready disagreed with the checks for ${year}`
  );
}

// A junk public dir must be reported, not thrown over.
const noAssets = await runWrappedPreflight(2099, { publicDir: '/nonexistent-path-for-test' });
assert.ok(
  noAssets.checks.some((c) => c.id === 'assets' && c.status === 'fail'),
  'missing site files should fail the check, not crash it'
);

console.log('Passed: missing snapshot, quiet matching check, ready/fail agreement, absent site files.');
