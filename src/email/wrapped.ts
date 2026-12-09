import fs from 'node:fs';
import path from 'node:path';
import mjml2html from 'mjml';
import { UPLOADS_DIR } from '../config.js';
import { buildPublicId, cloudinaryConfigFromSettings, uploadImageBuffer } from '../cloudinary.js';
import type { ComposedNewsletter, Settings, WrappedSnapshot, WrappedUserStats } from '../types.js';
import { PERSONAL_MARKER, PERSONAL_TEXT_MARKER, UNSUBSCRIBE_PLACEHOLDER } from './template.js';
import { buildWrappedUrl } from '../wrapped-links.js';
import { initialsFor } from '../monogram.js';

/**
 * The year-end Wrapped email.
 *
 * Renders entirely from a stored `WrappedSnapshot` — no Tautulli call at send
 * time — so the email always agrees with the web page and with itself if it is
 * resent. Each recipient's own year is pre-rendered as finished HTML and
 * swapped into the compiled shell by `personalize()`, which is far cheaper than
 * compiling MJML once per person.
 *
 * Email can't do the swipeable card format, so this is deliberately the short
 * version: the viewer's headline numbers, their top few titles, and a button
 * through to the full thing.
 */

// Mirrors template.ts's palette. Kept local rather than exported from there so
// the Wrapped edition can drift (it's a different, louder piece) without
// touching the weekly newsletter's look.
const COLORS = {
  bg: '#0b0b0e',
  surface: '#141418',
  border: '#24242b',
  text: '#f5f5f7',
  textSoft: '#d4d4d8',
  muted: '#a1a1aa'
};
const SERIF = `Fraunces, Georgia, 'Times New Roman', serif`;
const SANS = `Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif`;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export interface WrappedEmailOptions {
  /** Overrides the default "Your {year} on {brand}" subject. */
  subject?: string;
  /** Deep link to the web edition. Falls back to settings.public_url. */
  siteUrl?: string;
}

export async function composeWrappedEmail(
  settings: Settings,
  snapshot: WrappedSnapshot,
  opts: WrappedEmailOptions = {}
): Promise<ComposedNewsletter> {
  const accent = settings.brand_accent || '#e5a00d';
  const attachments: ComposedNewsletter['attachments'] = [];
  const logoSrc = await resolveLogo(settings, attachments);

  // Each viewer's button carries their own signed token, so the link lives in
  // the per-recipient card rather than the shared shell — a shell button would
  // have no token and land everyone on the "missing key" screen.
  const publicBase = (opts.siteUrl || settings.public_url || '').replace(/\/+$/, '');

  const mjml = buildWrappedMjml({ settings, snapshot, accent, logoSrc });
  const result = mjml2html(mjml, { validationLevel: 'soft' }) as unknown as {
    html: string;
    errors?: { formattedMessage: string }[];
  };
  for (const e of result.errors || []) console.warn('Wrapped MJML warning:', e.formattedMessage);

  // Pre-render one card per viewer who has an email on their Plex account.
  const byEmail: Record<string, { html: string; text: string }> = {};
  for (const u of snapshot.users) {
    const key = (u.email || '').trim().toLowerCase();
    if (!key) continue;
    const url = buildWrappedUrl(publicBase, snapshot.year, u.userId);
    byEmail[key] = { html: renderPersonalCard(u, snapshot, accent, url), text: renderPersonalText(u, snapshot, url) };
  }
  // The admin preview needs something in the slot; the top viewer stands in.
  const top = snapshot.users[0];
  const sample = top
    ? {
        html: renderPersonalCard(top, snapshot, accent, buildWrappedUrl(publicBase, snapshot.year, top.userId)),
        text: renderPersonalText(top, snapshot, buildWrappedUrl(publicBase, snapshot.year, top.userId))
      }
    : undefined;

  return {
    subject: opts.subject || defaultWrappedSubject(settings, snapshot.year),
    html: result.html,
    text: buildWrappedText(settings, snapshot),
    attachments,
    personal: { byEmail, sample }
  };
}

/**
 * Named after the server rather than the feature: recipients recognise
 * "Plex De Ribs", not "Wrapped". Deliberately plain — no capitals, punctuation
 * or urgency, which is what filters weigh when sorting mail into Promotions.
 */
export function defaultWrappedSubject(settings: Settings, year: number): string {
  const brand = (settings.brand_name || '').trim();
  return brand ? `Your ${year} on ${brand}` : `Your ${year} in review`;
}

// --- Shell -------------------------------------------------------------------

function buildWrappedMjml(o: {
  settings: Settings;
  snapshot: WrappedSnapshot;
  accent: string;
  logoSrc?: string;
}): string {
  const { settings, snapshot, accent, logoSrc } = o;
  const { bg, surface, border, text, muted } = COLORS;
  const sv = snapshot.server;
  const brandName = esc(settings.brand_name || 'Pivo');
  const includeUnsubscribe = !!settings.public_url;

  const logoBlock = logoSrc
    ? `<mj-image src="${esc(logoSrc)}" alt="${brandName}" width="128px" align="center" padding="0" />`
    : `<mj-text align="center" font-size="20px" font-weight="700" color="${text}" padding="0">${brandName}</mj-text>`;

  const partialNote = snapshot.partial
    ? `<mj-text align="center" color="${muted}" font-size="12px" padding="10px 0 0 0">Covering ${esc(snapshot.rangeStart)} to ${esc(snapshot.rangeEnd)} — history doesn't reach back to January.</mj-text>`
    : '';

  return `<mjml>
  <mj-head>
    <mj-title>${brandName} — ${snapshot.year} Wrapped</mj-title>
    <mj-preview>${esc(`${sv.watched} watched, ${sv.plays.toLocaleString()} plays, ${sv.activeViewers} people. Here's your year.`)}</mj-preview>
    <mj-font name="Inter" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" />
    <mj-font name="Fraunces" href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,600;9..144,700&display=swap" />
    <mj-attributes>
      <mj-all font-family="${SANS}" />
      <mj-text color="${text}" font-size="14px" line-height="1.6" />
      <mj-section background-color="${bg}" />
    </mj-attributes>
    <mj-style>
      a, a:visited { color: ${accent}; text-decoration: none; }
      .num { font-variant-numeric: tabular-nums; }
      body, table, td, div, p, a, span { -webkit-font-smoothing: antialiased; }
    </mj-style>
  </mj-head>
  <mj-body background-color="${bg}" width="640px">

    <!-- Masthead -->
    <mj-section background-color="${bg}" padding="44px 32px 0 32px">
      <mj-column>${logoBlock}</mj-column>
    </mj-section>

    <!-- Hero -->
    <mj-section background-color="${bg}" padding="40px 32px 0 32px">
      <mj-column>
        <mj-text align="center" color="${accent}" font-size="11px" font-weight="700" letter-spacing="3px" text-transform="uppercase" padding="0 0 12px 0">Server Wrapped</mj-text>
        <mj-text align="center" font-family="${SERIF}" color="${text}" font-size="64px" font-weight="700" line-height="1" letter-spacing="-0.03em" padding="0">${snapshot.year}</mj-text>
        <mj-text align="center" color="${COLORS.textSoft}" font-size="15px" line-height="1.65" padding="18px 8px 0 8px">A whole year on ${brandName} — what everyone watched, and what you did.</mj-text>
        ${partialNote}
      </mj-column>
    </mj-section>

    <!-- The viewer's own year, swapped in per recipient -->
    <mj-raw>${PERSONAL_MARKER}</mj-raw>

    <!-- Server-wide -->
    <mj-section background-color="${bg}" padding="52px 32px 14px 32px">
      <mj-column>
        <mj-raw><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
          <tr><td style="padding:0 0 6px 0; font-family:${SANS}; color:${accent}; font-size:11px; font-weight:700; letter-spacing:2.2px; text-transform:uppercase;">Everyone together</td></tr>
          <tr><td style="font-family:${SERIF}; color:${text}; font-size:25px; font-weight:600; letter-spacing:-0.01em;">The server's year</td></tr>
        </table></mj-raw>
      </mj-column>
    </mj-section>

    <mj-section background-color="${bg}" padding="0 32px">
      <mj-column>
        <mj-raw>${tileRow(
          [
            { value: sv.watched, label: 'watched' },
            { value: sv.plays.toLocaleString(), label: 'plays' },
            { value: String(sv.activeViewers), label: 'viewers' }
          ],
          accent
        )}</mj-raw>
      </mj-column>
    </mj-section>

    ${
      sv.busiestDay
        ? `<mj-section background-color="${bg}" padding="16px 32px 0 32px">
             <mj-column>
               <mj-text align="center" color="${muted}" font-size="13px" line-height="1.6">Busiest day was <span style="color:${text}; font-weight:600;">${esc(longDate(sv.busiestDay.date))}</span> — ${sv.busiestDay.plays} plays, ${esc(sv.busiestDay.watched)}.</mj-text>
             </mj-column>
           </mj-section>`
        : ''
    }

    ${listSection('Most-watched shows', sv.topShows.slice(0, 5).map((x) => ({ title: x.title, right: `${x.plays} eps` })), accent)}
    ${listSection('Most-watched movies', sv.topMovies.slice(0, 5).map((x) => ({ title: x.title, right: x.watched })), accent)}

    <!-- Footer -->
    <mj-section background-color="${bg}" padding="52px 32px 36px 32px">
      <mj-column>
        <mj-divider border-color="${border}" border-width="1px" padding="0 0 22px 0" />
        ${settings.brand_footer_html ? `<mj-text align="center" color="${muted}" font-size="12px" line-height="1.7">${settings.brand_footer_html}</mj-text>` : ''}
        <mj-text align="center" color="${muted}" font-size="11px" padding="12px 0 0 0">${brandName} · ${snapshot.year} Wrapped${
          snapshot.grouping === 'ungrouped' ? ' · plays counted ungrouped' : ''
        }</mj-text>
        ${
          includeUnsubscribe
            ? `<mj-text align="center" color="${muted}" font-size="11px" padding="6px 0 0 0"><a href="${UNSUBSCRIBE_PLACEHOLDER}" style="color:${muted}; text-decoration:underline;">Unsubscribe</a></mj-text>`
            : ''
        }
      </mj-column>
    </mj-section>

  </mj-body>
</mjml>`;
}

// --- The personal card -------------------------------------------------------

/**
 * One viewer's year as finished HTML, mirroring what MJML emits for a 640px
 * section so it drops cleanly into the compiled shell.
 */
function renderPersonalCard(u: WrappedUserStats, snap: WrappedSnapshot, accent: string, url: string): string {
  const { bg, surface, border, text, textSoft, muted } = COLORS;
  const firstName = (u.name || '').trim().split(/\s+/)[0] || u.name;

  const rows: string[] = [];

  // The viewer's monogram. A nested table, not a styled div, because Outlook's
  // Word engine drops width/height on a div; it also ignores border-radius, so
  // this degrades from a circle to a square tile rather than to nothing.
  rows.push(`<tr><td style="padding:0 0 16px 0;">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="54" style="border-collapse:collapse;">
        <tr><td align="center" valign="middle" width="54" height="54" style="width:54px; height:54px; background-color:${accent}; border-radius:27px; font-family:${SANS}; color:${onAccent(accent)}; font-size:22px; font-weight:700; line-height:54px; mso-line-height-rule:exactly;">${esc(initialsFor(u.name))}</td></tr>
      </table>
    </td></tr>`);

  rows.push(`<tr><td style="padding:0 0 4px 0; font-family:${SANS}; color:${accent}; font-size:11px; font-weight:700; letter-spacing:2.2px; text-transform:uppercase;">Your year, ${esc(firstName)}</td></tr>`);

  rows.push(`<tr><td style="padding:10px 0 0 0;">
      <div style="font-family:${SERIF}; color:${text}; font-size:52px; font-weight:700; line-height:1; letter-spacing:-0.03em;" class="num">${esc(u.watched)}</div>
      <div style="font-family:${SANS}; color:${muted}; font-size:13px; padding-top:8px;">of watch time across ${u.plays.toLocaleString()} plays</div>
    </td></tr>`);

  rows.push(`<tr><td style="padding:22px 0 0 0;">${tileRow(
    [
      { value: `#${u.rank}`, label: `of ${u.activeViewers}` },
      { value: `${u.daysActive}`, label: 'active days' },
      { value: `${u.sharePct}%`, label: 'of the server' }
    ],
    accent
  )}</td></tr>`);

  // AI copy when it exists, the code-written persona line otherwise — the email
  // never shows both, and never looks empty if the model was off or failed.
  if (u.aiBlurb) {
    rows.push(`<tr><td style="padding:18px 0 0 0; font-family:${SANS}; color:${textSoft}; font-size:14.5px; line-height:1.62;">
      ${u.aiHeadline ? `<span style="color:${accent}; font-weight:700;">${esc(u.aiHeadline)}.</span> ` : ''}${esc(u.aiBlurb)}
    </td></tr>`);
  } else if (u.persona && u.peakHour) {
    rows.push(`<tr><td style="padding:18px 0 0 0; font-family:${SANS}; color:${textSoft}; font-size:14px; line-height:1.6;">
      You're a <span style="color:${accent}; font-weight:700;">${esc(u.persona)}</span> — more of your plays started at ${hourLabel(u.peakHour.hour)} than any other hour.
    </td></tr>`);
  }

  if (u.byMonth.some((n) => n > 0)) {
    rows.push(`<tr><td style="padding:24px 0 0 0;">${monthBars(u.byMonth, accent)}</td></tr>`);
  }

  if (u.topShows.length) {
    rows.push(`<tr><td style="padding:26px 0 0 0;">${miniList(
      'Your top shows',
      u.topShows.slice(0, 3).map((x) => ({ title: x.title, right: `${x.plays} eps` })),
      accent
    )}</td></tr>`);
  }
  if (u.topMovies.length) {
    rows.push(`<tr><td style="padding:18px 0 0 0;">${miniList(
      'Your top movies',
      u.topMovies.slice(0, 3).map((x) => ({ title: x.title, right: x.watched })),
      accent
    )}</td></tr>`);
  }

  const notes: string[] = [];
  if (u.biggestBinge) {
    notes.push(`Your biggest sitting: <span style="color:${text}; font-weight:600;">${u.biggestBinge.episodes} episodes of ${esc(u.biggestBinge.title)}</span> on ${esc(longDate(u.biggestBinge.date))}.`);
  }
  if (u.longestDay) {
    notes.push(`Your longest day was ${esc(longDate(u.longestDay.date))} — <span style="color:${text}; font-weight:600;">${esc(u.longestDay.watched)}</span>.`);
  }
  if (u.longestStreak) {
    notes.push(`Your longest run: <span style="color:${text}; font-weight:600;">${u.longestStreak.days} days straight</span> with something playing.`);
  }
  if (u.funComparison) {
    notes.push(`That is <span style="color:${text}; font-weight:600;">${esc(u.funComparison)}</span>.`);
  }
  if (u.distinctShows || u.distinctMovies) {
    notes.push(`You touched <span style="color:${text}; font-weight:600;">${u.distinctShows} shows</span> and <span style="color:${text}; font-weight:600;">${u.distinctMovies} movies</span>.`);
  }
  if (u.firstPlay) {
    notes.push(`You opened the year with <span style="color:${text}; font-weight:600;">${esc(u.firstPlay.title)}</span>.`);
  }
  if (u.discoveries?.length) notes.push('Your discoveries are waiting in your full Wrapped.');
  if (notes.length) {
    rows.push(`<tr><td style="padding:22px 0 0 0; font-family:${SANS}; color:${muted}; font-size:13px; line-height:1.85;">${notes.join('<br />')}</td></tr>`);
  }

  if (url) {
    rows.push(`<tr><td style="padding:26px 0 2px 0;">
      <a href="${esc(url)}" style="display:inline-block; background-color:${accent}; color:${onAccent(accent)}; font-family:${SANS}; font-size:14px; font-weight:700; text-decoration:none; padding:14px 30px; border-radius:999px;">See your full ${snap.year} Wrapped</a>
    </td></tr>`);
  }

  return `<div style="background-color:${bg};">
    <!--[if mso]><table role="presentation" align="center" width="640" cellpadding="0" cellspacing="0" border="0"><tr><td style="padding:40px 32px 0 32px;"><![endif]-->
    <div style="max-width:640px; margin:0 auto; padding:40px 32px 0 32px; box-sizing:border-box;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"
             style="border-collapse:separate; background-color:${surface}; border:1px solid ${border}; border-radius:14px;">
        <tr><td style="padding:26px 24px 28px 24px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
            ${rows.join('\n')}
          </table>
        </td></tr>
      </table>
    </div>
    <!--[if mso]></td></tr></table><![endif]-->
  </div>`;
}

function renderPersonalText(u: WrappedUserStats, snap: WrappedSnapshot, url: string): string {
  const lines: string[] = [];
  lines.push(`YOUR ${snap.year}, ${(u.name || '').toUpperCase()}`);
  lines.push(`${u.watched} of watch time across ${u.plays} plays`);
  lines.push(`#${u.rank} of ${u.activeViewers} · ${u.daysActive} active days · ${u.sharePct}% of the server`);
  if (u.aiBlurb) lines.push(`${u.aiHeadline ? `${u.aiHeadline}. ` : ''}${u.aiBlurb}`);
  else if (u.persona && u.peakHour) lines.push(`You're a ${u.persona} — peak hour ${hourLabel(u.peakHour.hour)}.`);
  if (u.topShows.length) {
    lines.push('');
    lines.push('Your top shows:');
    for (const x of u.topShows.slice(0, 3)) lines.push(`  ${x.title} — ${x.plays} eps`);
  }
  if (u.topMovies.length) {
    lines.push('');
    lines.push('Your top movies:');
    for (const x of u.topMovies.slice(0, 3)) lines.push(`  ${x.title} — ${x.watched}`);
  }
  if (u.biggestBinge) lines.push(`\nBiggest sitting: ${u.biggestBinge.episodes} episodes of ${u.biggestBinge.title} on ${longDate(u.biggestBinge.date)}.`);
  if (u.longestDay) lines.push(`Longest day: ${longDate(u.longestDay.date)} — ${u.longestDay.watched}.`);
  if (u.firstPlay) lines.push(`You opened the year with ${u.firstPlay.title}.`);
  if (url) {
    lines.push('');
    lines.push(`See your full Wrapped: ${url}`);
  }
  return lines.join('\n');
}

function buildWrappedText(settings: Settings, snap: WrappedSnapshot): string {
  const sv = snap.server;
  const lines: string[] = [];
  lines.push(`${(settings.brand_name || 'Pivo').toUpperCase()} — ${snap.year} WRAPPED`);
  lines.push('');
  if (snap.partial) lines.push(`Covering ${snap.rangeStart} to ${snap.rangeEnd}.`);
  lines.push(PERSONAL_TEXT_MARKER);
  lines.push('THE SERVER THIS YEAR');
  lines.push(`${sv.watched} watched · ${sv.plays} plays · ${sv.activeViewers} viewers`);
  if (sv.busiestDay) lines.push(`Busiest day: ${longDate(sv.busiestDay.date)} — ${sv.busiestDay.plays} plays, ${sv.busiestDay.watched}.`);
  if (sv.topShows.length) {
    lines.push('');
    lines.push('Most-watched shows:');
    for (const x of sv.topShows.slice(0, 5)) lines.push(`  ${x.title} — ${x.plays} eps`);
  }
  if (sv.topMovies.length) {
    lines.push('');
    lines.push('Most-watched movies:');
    for (const x of sv.topMovies.slice(0, 5)) lines.push(`  ${x.title} — ${x.watched}`);
  }
  if (settings.public_url) {
    lines.push('');
    lines.push('---');
    lines.push(`To unsubscribe: ${UNSUBSCRIBE_PLACEHOLDER}`);
  }
  return lines.join('\n');
}

// --- Small renderers ---------------------------------------------------------

/** Three stat tiles across, as a table so Outlook keeps them on one row. */
function tileRow(cells: { value: string; label: string }[], accent: string): string {
  const { surface, border, text, muted } = COLORS;
  const w = Math.floor(100 / cells.length);
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate; border-spacing:8px 0;">
    <tr>${cells
      .map(
        (c) => `<td width="${w}%" align="center" style="background-color:${surface}; border:1px solid ${border}; border-radius:12px; padding:16px 6px;">
          <div class="num" style="font-family:${SERIF}; color:${text}; font-size:25px; font-weight:700; line-height:1.1; letter-spacing:-0.02em;">${esc(c.value)}</div>
          <div style="font-family:${SANS}; color:${muted}; font-size:11px; letter-spacing:0.6px; text-transform:uppercase; padding-top:6px;">${esc(c.label)}</div>
        </td>`
      )
      .join('')}</tr>
  </table>`;
}

/** A 12-bar year shape. Pure table cells — no images, no SVG, no clipping. */
function monthBars(byMonth: number[], accent: string): string {
  const { muted, border } = COLORS;
  const max = Math.max(...byMonth, 1);
  const H = 54;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate; border-spacing:3px 0;">
    <tr>${byMonth
      .map((n) => {
        const h = n > 0 ? Math.max(3, Math.round((n / max) * H)) : 2;
        const color = n > 0 ? accent : border;
        return `<td width="8.33%" align="center" valign="bottom" style="height:${H}px; vertical-align:bottom;">
          <div style="height:${H - h}px; line-height:${H - h}px; font-size:0;">&nbsp;</div>
          <div style="height:${h}px; background-color:${color}; border-radius:3px; font-size:0; line-height:${h}px;">&nbsp;</div>
        </td>`;
      })
      .join('')}</tr>
    <tr>${MONTHS.map(
      (m) =>
        `<td align="center" style="font-family:${SANS}; color:${muted}; font-size:9px; letter-spacing:0.3px; padding-top:6px;">${m[0]}</td>`
    ).join('')}</tr>
  </table>`;
}

function miniList(title: string, items: { title: string; right: string }[], accent: string): string {
  const { text, muted, border } = COLORS;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
    <tr><td colspan="3" style="font-family:${SANS}; color:${muted}; font-size:11px; font-weight:700; letter-spacing:1.6px; text-transform:uppercase; padding:0 0 10px 0;">${esc(title)}</td></tr>
    ${items
      .map(
        (x, i) => `<tr>
          <td width="20" valign="top" class="num" style="font-family:${SANS}; color:${accent}; font-size:13px; font-weight:700; padding:5px 0;">${i + 1}</td>
          <td valign="top" style="font-family:${SANS}; color:${text}; font-size:14px; font-weight:500; line-height:1.45; padding:5px 8px 5px 0;">${esc(x.title)}</td>
          <td align="right" valign="top" class="num" style="font-family:${SANS}; color:${muted}; font-size:12px; white-space:nowrap; padding:6px 0 5px 0;">${esc(x.right)}</td>
        </tr>`
      )
      .join('')}
  </table>`;
}

function listSection(title: string, items: { title: string; right: string }[], accent: string): string {
  if (!items.length) return '';
  return `<mj-section background-color="${COLORS.bg}" padding="30px 32px 0 32px">
    <mj-column>
      <mj-raw>${miniList(title, items, accent)}</mj-raw>
    </mj-column>
  </mj-section>`;
}

// --- Utilities ---------------------------------------------------------------

async function resolveLogo(settings: Settings, attachments: ComposedNewsletter['attachments']): Promise<string | undefined> {
  if (!settings.brand_logo_path) return undefined;
  const full = path.join(UPLOADS_DIR, path.basename(settings.brand_logo_path));
  if (!fs.existsSync(full)) return undefined;
  try {
    const bytes = fs.readFileSync(full);
    const contentType = guessContentType(full);
    const cloudinary = cloudinaryConfigFromSettings(settings);
    if (cloudinary) {
      try {
        const mtime = fs.statSync(full).mtimeMs;
        const publicId = buildPublicId(cloudinary.folder, `logo-${path.basename(full)}`, `${full}@${mtime}`);
        return await uploadImageBuffer(cloudinary, bytes, publicId, contentType);
      } catch (err) {
        console.warn('Cloudinary logo upload failed, falling back to CID:', err);
      }
    }
    const cid = 'logo@pivo';
    attachments.push({ filename: path.basename(full), cid, content: bytes, contentType });
    return `cid:${cid}`;
  } catch (err) {
    console.warn('Failed to attach Wrapped logo:', err);
    return undefined;
  }
}

function guessContentType(p: string): string {
  const ext = path.extname(p).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.gif') return 'image/gif';
  if (ext === '.svg') return 'image/svg+xml';
  if (ext === '.webp') return 'image/webp';
  return 'application/octet-stream';
}

/** Dark or light text on a filled accent button, by relative luminance. */
function onAccent(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return '#0a0a0c';
  const int = parseInt(m[1], 16);
  const lum = [(int >> 16) & 255, (int >> 8) & 255, int & 255]
    .map((v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    })
    .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  return lum > 0.32 ? '#0a0a0c' : '#ffffff';
}

function hourLabel(h: number): string {
  if (h === 0) return 'midnight';
  if (h === 12) return 'noon';
  return h < 12 ? `${h}am` : `${h - 12}pm`;
}

/** "2026-08-16" -> "August 16". Parsed as local, not UTC, so it can't slip a day. */
function longDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return `${['January','February','March','April','May','June','July','August','September','October','November','December'][m - 1]} ${d}`;
}

function esc(s: string | undefined | null): string {
  if (s === undefined || s === null) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
