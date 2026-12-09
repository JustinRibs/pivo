import fs from 'node:fs';
import path from 'node:path';
import { getSettings, getWrappedSnapshot, listActiveRecipients } from './db.js';
import { mintWrappedToken, verifyWrappedToken, buildWrappedUrl } from './wrapped-links.js';
import { verifySmtp } from './email/send.js';

/**
 * Pre-send checks for a year's Wrapped.
 *
 * The point is to catch the failures that are silent at send time. The worst of
 * them is an empty public_url: the mail goes out looking perfect, every link is
 * blank, and you only find out when someone tells you. That one is fatal here.
 */

export type CheckStatus = 'pass' | 'warn' | 'fail';

export interface PreflightCheck {
  id: string;
  label: string;
  status: CheckStatus;
  detail: string;
  /** What to do about it, when there is something to do. */
  fix?: string;
}

export interface PreflightReport {
  year: number;
  /** ready only when nothing failed. Warnings do not block a send. */
  ready: boolean;
  checks: PreflightCheck[];
  counts: { recipients: number; viewers: number; personalized: number; unmatched: number };
}

/** Fields the current engine produces. A snapshot without them predates the code. */
const EXPECTED_FIELDS = ['longestStreak', 'funComparison', 'discoveries', 'badges'] as const;


/**
 * What a recipient's browser actually gets. Everything else in this file reads
 * local state, which cannot see a gateway sitting in front of the app: with
 * Cloudflare Access or similar, the app is healthy and the links are correct
 * and every viewer still lands on a login page.
 *
 * A pass is weaker evidence than a failure. This runs from the server, which
 * may reach its own hostname by internal DNS and never traverse the gateway at
 * all, so reaching the page here does not prove an outside viewer can.
 */
async function probePublic(url: string): Promise<{
  ok: boolean;
  status?: number;
  gated?: string;
  error?: string;
}> {
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(6000),
      headers: { accept: 'application/json, text/html' }
    });
    // An access gateway answers 200 with its own login page, so status alone
    // proves nothing — where the request ended up is what tells you.
    const landed = new URL(res.url || url).hostname;
    const expected = new URL(url).hostname;
    if (landed !== expected) {
      return { ok: false, status: res.status, gated: landed };
    }
    if (!res.ok) return { ok: false, status: res.status };
    const body = await res.text();
    try {
      const json = JSON.parse(body);
      if (json && (json.viewer || json.server)) return { ok: true, status: res.status };
    } catch {
      /* not JSON — fall through to the marker check below */
    }
    if (/cloudflareaccess|cf-access|Sign in with|authenticate/i.test(body)) {
      return { ok: false, status: res.status, gated: 'a sign-in page' };
    }
    return { ok: false, status: res.status, error: 'The response was not the Wrapped data.' };
  } catch (err: any) {
    return { ok: false, error: err?.name === 'TimeoutError' ? 'timed out after 6s' : err?.message || 'request failed' };
  }
}

export async function runWrappedPreflight(
  year: number,
  opts: { publicDir: string; checkSmtp?: boolean } = { publicDir: '' }
): Promise<PreflightReport> {
  const s = getSettings();
  const checks: PreflightCheck[] = [];
  const add = (c: PreflightCheck) => checks.push(c);

  const snapshot = getWrappedSnapshot(year);
  const recipients = listActiveRecipients();

  // --- The snapshot itself ---------------------------------------------------
  if (!snapshot) {
    add({
      id: 'snapshot',
      label: 'Snapshot',
      status: 'fail',
      detail: `No ${year} snapshot has been generated yet.`,
      fix: `Press Generate on this page. Tautulli must be reachable.`
    });
  } else {
    const age = Date.now() - Date.parse(snapshot.generatedAt);
    const days = Math.floor(age / 86_400_000);
    add({
      id: 'snapshot',
      label: 'Snapshot',
      status: 'pass',
      detail: `${snapshot.users.length} viewers, ${snapshot.server.watched}, generated ${
        days === 0 ? 'today' : `${days} day${days === 1 ? '' : 's'} ago`
      }.`
    });

    if (snapshot.partial) {
      add({
        id: 'coverage',
        label: 'Year coverage',
        status: 'warn',
        detail: `Covers ${snapshot.rangeStart} to ${snapshot.rangeEnd}, not the whole year.`,
        fix: 'Regenerate once the year is over for a complete edition.'
      });
    }

    // A snapshot is frozen, so one built by older code is missing whole cards.
    const missing = EXPECTED_FIELDS.filter((f) => !snapshot.users.some((u) => (u as any)[f] !== undefined));
    add(
      missing.length
        ? {
            id: 'fields',
            label: 'Snapshot freshness',
            status: 'warn',
            detail: `Built before ${missing.join(', ')} existed, so those cards will be missing.`,
            fix: 'Regenerate to pick up every card the current code produces.'
          }
        : { id: 'fields', label: 'Snapshot freshness', status: 'pass', detail: 'Carries every field the current code produces.' }
    );
  }

  // --- The link that makes the whole thing work ------------------------------
  const publicUrl = (s.public_url || '').trim();
  if (!publicUrl) {
    add({
      id: 'public_url',
      label: 'Public URL',
      status: 'fail',
      detail: 'Not set, so every "See your full Wrapped" button would be sent with an empty link.',
      fix: 'Set it on the Email (SMTP) page to the address your viewers can reach, e.g. https://wrapped.example.com'
    });
  } else if (!/^https?:\/\//i.test(publicUrl)) {
    add({
      id: 'public_url',
      label: 'Public URL',
      status: 'fail',
      detail: `"${publicUrl}" has no http:// or https:// scheme, so links will not resolve.`,
      fix: 'Include the scheme.'
    });
  } else {
    const localish = /^https?:\/\/(localhost|127\.|0\.0\.0\.0|\[::1\])/i.test(publicUrl);
    add({
      id: 'public_url',
      label: 'Public URL',
      status: localish ? 'warn' : 'pass',
      detail: localish
        ? `${publicUrl} only works on this machine — outside recipients would get a dead link.`
        : publicUrl,
      fix: localish ? 'Point it at a hostname your viewers can reach before sending.' : undefined
    });
  }

  // --- Signed links round-trip ----------------------------------------------
  if (snapshot?.users.length) {
    const sample = snapshot.users[0];
    const token = mintWrappedToken(year, sample.userId);
    const back = verifyWrappedToken(year, token);
    const url = buildWrappedUrl(publicUrl, year, sample.userId);
    add(
      back === sample.userId && (!publicUrl || !!url)
        ? { id: 'links', label: 'Signed links', status: 'pass', detail: 'Tokens mint and verify correctly.' }
        : {
            id: 'links',
            label: 'Signed links',
            status: 'fail',
            detail: 'A freshly minted token did not verify.',
            fix: 'The link-signing secret may have been cleared. Regenerate and retest.'
          }
    );
  }

  // --- Can an outside viewer actually load it? -------------------------------
  // Only worth asking once the URL is real; a localhost URL has already failed
  // above for a different reason.
  const probeable =
    !!publicUrl &&
    /^https?:\/\//i.test(publicUrl) &&
    !/^https?:\/\/(localhost|127\.|0\.0\.0\.0|\[::1\])/i.test(publicUrl);
  if (probeable && snapshot?.users.length) {
    const sample = snapshot.users[0];
    const token = mintWrappedToken(year, sample.userId);
    const base = publicUrl.replace(/\/+$/, '');
    const dataUrl = `${base}/api/public/wrapped/${year}?t=${encodeURIComponent(token)}`;
    const r = await probePublic(dataUrl);
    add({
      id: 'reachable',
      label: 'Public access',
      status: r.ok ? 'pass' : 'fail',
      detail: r.ok
        ? 'A signed link loaded its data from outside the admin login.'
        : r.gated
          ? `The request ended at ${r.gated} instead of your site, so something in front of the app is intercepting it. Every viewer would meet that page rather than their Wrapped.`
          : r.error
            ? `Could not load a signed link: ${r.error}.`
            : `A signed link returned ${r.status} instead of the Wrapped data.`,
      fix: r.ok
        ? undefined
        : 'If you run Cloudflare Access or a similar gateway, add a bypass for /wrapped, /api/public and /unsubscribe — the same way /unsubscribe already has one.'
    });
  }

  // --- Who actually gets it --------------------------------------------------
  const viewerEmails = new Set(
    (snapshot?.users || []).map((u) => (u.email || '').trim().toLowerCase()).filter(Boolean)
  );
  const personalized = recipients.filter((r) => viewerEmails.has((r.email || '').trim().toLowerCase())).length;
  const unmatched = recipients.length - personalized;

  if (recipients.length === 0) {
    add({
      id: 'recipients',
      label: 'Recipients',
      status: 'fail',
      detail: 'No active recipients, so a send would reach nobody.',
      fix: 'Activate people on the Recipients page. Imports deliberately start inactive.'
    });
  } else {
    add({
      id: 'recipients',
      label: 'Recipients',
      status: 'pass',
      detail: `${recipients.length} active.`
    });
    // With no snapshot there is nothing to match against, and the snapshot
    // check above already says so. Reporting "nobody matches" here as well
    // would point at the recipient list, which is not the problem.
    if (snapshot) {
      // Two very different faults both end in "nothing matched", and they need
      // opposite fixes, so say which one this is. If the snapshot carries no
      // emails at all, the Tautulli get_users call failed when it was
      // generated (it is caught and only warned about, so the snapshot saved
      // looking fine) — and regenerating will not help until Tautulli answers.
      const snapshotHasEmails = viewerEmails.size > 0;
      add({
        id: 'matching',
        label: 'Personal cards',
        status: personalized === 0 ? 'fail' : unmatched > 0 ? 'warn' : 'pass',
        detail:
          personalized === 0
            ? snapshotHasEmails
              ? `None of your ${recipients.length} active recipients matches any of the ${viewerEmails.size} viewer emails in the snapshot, so nobody gets a personal card.`
              : snapshot.userLookupFailed
                ? `Tautulli's user lookup failed while this snapshot was built, so it carries no viewer emails (0 of ${snapshot.users.length}) and nothing can be matched.`
                : `The snapshot carries no viewer emails at all (0 of ${snapshot.users.length}), so there is nothing to match recipients against.`
            : `${personalized} of ${recipients.length} match a viewer${
                unmatched ? `; ${unmatched} would get the server recap only` : ''
              }.`,
        fix:
          personalized === 0
            ? snapshotHasEmails
              ? 'The addresses differ between your recipient list and Plex. Compare the two — "Import from Plex" on the Recipients page adds people using the exact addresses Tautulli reports.'
              : snapshot.userLookupFailed
                ? 'Confirm Tautulli is reachable and its API key is valid, then regenerate. The numbers in this snapshot are fine — only the email mapping is missing.'
                : 'Check that your Tautulli users have emails on file (Tautulli → Users), then regenerate.'
            : unmatched > 0
              ? 'That is fine for people without a Plex account — just check it is not a typo.'
              : undefined
      });
    }
  }

  // Viewers with no active recipient never receive their own Wrapped.
  if (snapshot?.users.length) {
    const active = new Set(recipients.map((r) => (r.email || '').trim().toLowerCase()));
    const noEmail = snapshot.users.filter((u) => !u.email).length;
    const notSubscribed = snapshot.users.filter(
      (u) => u.email && !active.has(u.email.trim().toLowerCase())
    ).length;
    if (noEmail || notSubscribed) {
      add({
        id: 'missed-viewers',
        label: 'Viewers who would miss out',
        status: 'warn',
        detail: `${noEmail + notSubscribed} viewer${noEmail + notSubscribed === 1 ? '' : 's'} would not receive one${
          noEmail ? ` (${noEmail} with no email on file)` : ''
        }.`,
        fix: 'Add or activate them on the Recipients page.'
      });
    }
  }

  // --- Delivery --------------------------------------------------------------
  if (!s.smtp_host) {
    add({ id: 'smtp', label: 'SMTP', status: 'fail', detail: 'No SMTP host configured.', fix: 'Set it on the Email (SMTP) page.' });
  } else if (opts.checkSmtp) {
    try {
      const r = await verifySmtp(s);
      add(
        r.ok
          ? { id: 'smtp', label: 'SMTP', status: 'pass', detail: `${s.smtp_host} accepted the connection.` }
          : { id: 'smtp', label: 'SMTP', status: 'fail', detail: r.message || 'SMTP verification failed.', fix: 'Check the credentials on the Email (SMTP) page.' }
      );
    } catch (err: any) {
      add({ id: 'smtp', label: 'SMTP', status: 'fail', detail: err?.message || 'SMTP verification threw.', fix: 'Check the credentials on the Email (SMTP) page.' });
    }
  } else {
    add({ id: 'smtp', label: 'SMTP', status: 'pass', detail: `${s.smtp_host} configured (not contacted).` });
  }

  // Shown even when it is fine. The address recipients see, and the domain that
  // has to be the one your provider signs for, are worth a glance before twenty
  // emails go out — a silent pass tells you nothing you can check.
  const fromAddr = (s.smtp_from_email || s.smtp_user || '').trim();
  if (!fromAddr) {
    add({ id: 'from', label: 'From address', status: 'fail', detail: 'No sender address set.', fix: 'Set it on the Email (SMTP) page.' });
  } else {
    const named = s.smtp_from_name ? `${s.smtp_from_name} <${fromAddr}>` : fromAddr;
    const domain = fromAddr.split('@')[1] || '';
    add({
      id: 'from',
      label: 'From address',
      status: 'pass',
      detail: `Sending as ${named}.`,
      fix: domain
        ? `Recipients' spam filters check that ${domain} authorises your provider to send for it. Mail one to yourself and confirm SPF, DKIM and DMARC all pass before the real send.`
        : undefined
    });
  }

  // --- The page's own assets -------------------------------------------------
  if (opts.publicDir) {
    const required = ['wrapped.html', 'wrapped.css', 'wrapped.js'];
    const absent = required.filter((f) => !fs.existsSync(path.join(opts.publicDir, f)));
    add(
      absent.length
        ? { id: 'assets', label: 'Site files', status: 'fail', detail: `Missing from public/: ${absent.join(', ')}.`, fix: 'Redeploy — the web edition cannot render without these.' }
        : { id: 'assets', label: 'Site files', status: 'pass', detail: 'The web edition’s files are all present.' }
    );
  }

  // --- AI, only if it was asked for -----------------------------------------
  if (s.ai_wrapped_copy) {
    const ready = !!s.ai_model && (!!s.ai_api_key || s.ai_provider === 'ollama');
    add({
      id: 'ai',
      label: 'AI copy',
      status: ready ? 'pass' : 'warn',
      detail: ready
        ? `On, using ${s.ai_model}. Written once when the snapshot is generated.`
        : 'Switched on but no model or API key is configured, so viewers fall back to the computed persona line.',
      fix: ready ? undefined : 'Set a model and key on the AI copy page, then regenerate.'
    });
  }

  return {
    year,
    ready: !checks.some((c) => c.status === 'fail'),
    checks,
    counts: { recipients: recipients.length, viewers: snapshot?.users.length ?? 0, personalized, unmatched }
  };
}
