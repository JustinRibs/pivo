import type { Settings } from '../types.js';
import { formatDuration } from '../tautulli.js';

export interface TemplateData {
  settings: Settings;
  movies: RenderedItem[];
  shows: RenderedShow[];
  music: RenderedItem[];
  topMovies?: RenderedStatRow[];
  topTV?: RenderedStatRow[];
  topUsers?: RenderedStatRow[];
  stats?: { totalPlays: number; totalDuration: string; windowDays: number };
  upcomingMovies?: RenderedUpcomingMovie[];
  upcomingShows?: RenderedUpcomingShow[];
  upcomingWindowDays?: number;
  /** "Server Wrapped" award winners. */
  superlatives?: Superlative[];
  /** Homelab flex bar metrics. */
  flex?: FlexStats;
  /** Playful unit-conversion caption shown under the watch-time stats. */
  funStat?: string;
  /** AI-written masthead headline. Falls back to one built from the edition's counts. */
  aiHeadline?: string;
  /** AI-written opener, rendered under the header text. */
  aiIntro?: string;
  /** AI-written inbox preview text, shown next to the subject line. */
  aiPreheader?: string;
  /**
   * One line on why the spotlight pick is worth a watch. The spotlight is
   * always `movies[0]` — compose.ts moves the model's pick to the front — so
   * this only adds the pitch, never changes which title is featured.
   */
  spotlightReason?: string;
  /** Seasonal accent override (e.g. spooky orange in October). Falls back to brand_accent. */
  accentOverride?: string;
  /** Seasonal emoji shown in the date eyebrow. */
  seasonalEmoji?: string;
  generatedDate: string;
  /**
   * Final `src=` value for the brand logo. Either a `cid:…` reference (when
   * attached inline) or a public https URL (when hosted on Cloudinary).
   */
  logoSrc?: string;
  /** When true, the footer renders an Unsubscribe link with the {{UNSUBSCRIBE_URL}} placeholder. */
  includeUnsubscribe?: boolean;
  /**
   * Reserve a slot for the per-recipient "Your Week" card. The template only
   * emits a marker; send.ts swaps in each recipient's card, or nothing.
   */
  yourWeek?: boolean;
}

/**
 * Where the per-recipient "Your Week" card goes. An HTML comment, so a send
 * path that forgets to personalize leaves nothing visible behind.
 */
export const YOUR_WEEK_MARKER = '<!--pivo:your-week-->';
/** The plain-text counterpart, on a line of its own. */
export const YOUR_WEEK_TEXT_MARKER = '[[pivo:your-week]]';

/** One recipient's numbers for the "Your Week" card. */
export interface YourWeekStats {
  windowDays: number;
  plays: number;
  /** Pre-formatted watch time, e.g. "1 day 3 hrs". */
  watched: string;
  /** 1-based, by plays. Ties share a rank. */
  rank: number;
  /** Everyone who played anything this period. */
  activeViewers: number;
  topTitle?: string;
  topPlays?: number;
  daysActive: number;
  /** This person's share of all plays on the server, 0–100. */
  sharePct: number;
}
/** Placeholder string the sender substitutes per-recipient. */
export const UNSUBSCRIBE_PLACEHOLDER = '{{UNSUBSCRIBE_URL}}';

/**
 * Generic aliases for the per-recipient swap markers. `personalize()` doesn't
 * care what the card contains — the Wrapped edition reuses the same slot for a
 * viewer's year, so these names say what the mechanism is rather than what the
 * weekly newsletter happens to put in it.
 */
export const PERSONAL_MARKER = YOUR_WEEK_MARKER;
export const PERSONAL_TEXT_MARKER = YOUR_WEEK_TEXT_MARKER;


/** Canonical order + the full set of reorderable body-section keys. */
export const DEFAULT_SECTION_ORDER = [
  'your_week', 'flex_bar', 'stats', 'superlatives', 'top_movies', 'top_tv', 'top_users',
  'recent_movies', 'recent_tv', 'recent_music',
  'upcoming_movies', 'upcoming_shows'
] as const;

/**
 * Parse the persisted `section_order` JSON, drop anything unknown, then append
 * any known keys the saved order is missing (e.g. after an upgrade adds one).
 */
function resolveSectionOrder(raw: string | undefined): string[] {
  const known = new Set<string>(DEFAULT_SECTION_ORDER);
  let parsed: unknown;
  try {
    parsed = raw ? JSON.parse(raw) : null;
  } catch {
    parsed = null;
  }
  const order = Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === 'string' && known.has(k)) : [];
  // Insert any missing known keys at their canonical position (rather than the
  // end), so sections added in an upgrade land where they were designed to sit.
  DEFAULT_SECTION_ORDER.forEach((k, i) => {
    if (!order.includes(k)) order.splice(Math.min(i, order.length), 0, k);
  });
  return order;
}

/**
 * `posterSrc` is a ready-to-render `src=` value: either `cid:img1@…` (inline
 * attachment) or `https://…` (when Cloudinary hosting is enabled). The
 * template emits it as-is — see compose.ts for how it's chosen.
 */
export interface RenderedItem {
  title: string;
  subtitle?: string;
  summary?: string;
  posterSrc?: string;
  badge?: string;
  year?: string;
  /** Small metadata chips under the title, e.g. ["★ 8.4", "2h 16m", "PG-13", "1080p"]. */
  metaParts?: string[];
}

export interface RenderedShow {
  title: string;
  posterSrc?: string;
  episodes: { label: string; title: string; summary?: string }[];
}

export interface RenderedStatRow {
  label: string;
  detail: string;
  posterSrc?: string;
}

export interface RenderedUpcomingMovie {
  title: string;
  year?: string;
  overview?: string;
  posterSrc?: string;
  /** Human label like "Fri, May 23". */
  dateLabel: string;
  /** "Digital", "Physical", or "Cinemas". */
  releaseLabel: string;
}

export interface RenderedUpcomingShow {
  title: string;
  posterSrc?: string;
  episodes: { label: string; title: string; dateLabel: string }[];
}

export interface Superlative {
  /** Stable metric key (e.g. `night_owl`). Survives renaming, so AI-written
   *  titles can be matched back to the fact they belong to. */
  id?: string;
  emoji: string;
  /** Award name, e.g. "Night Owl". May be rewritten by the model. */
  title: string;
  /** Winner — a user or a title. */
  name: string;
  /** Supporting detail, e.g. "23 late-night plays". */
  detail: string;
}

export interface FlexStats {
  movies?: number;
  shows?: number;
  episodes?: number;
  storageTb?: number;
  addedThisPeriod?: number;
  uptimePct?: number | null;
}

/**
 * Three surface levels on a near-black page: the page itself, raised cards,
 * and the hairlines between rows inside a card. Every text color here clears
 * 4.5:1 against `surface`, the lightest background text sits on.
 */
const COLORS = {
  bg: '#0b0b0e',
  surface: '#141418',
  border: '#24242b',
  hairline: '#1f1f25',
  text: '#f5f5f7',
  textSoft: '#d4d4d8',
  muted: '#a1a1aa'
};

/** Content width inside the 640px body, after the 24px gutters. */
const INNER = 592;
/**
 * Poster share of a list row. Rows sit in an mj-group so phones keep poster
 * and text side by side; a percentage makes the poster shrink with the screen
 * (~110px on desktop, ~60px on a phone) instead of stacking above the text.
 */
const POSTER_COL = 23;

/** Georgia is the fallback almost everywhere; Fraunces loads in Apple Mail and iOS. */
const SERIF = `Fraunces, Georgia, 'Times New Roman', serif`;
const SANS = `Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif`;

function esc(s: string | undefined | null): string {
  if (s === undefined || s === null) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function shortSummary(s: string | undefined, max = 110): string {
  if (!s) return '';
  const trimmed = s.trim().replace(/\s+/g, ' ');
  if (trimmed.length <= max) return trimmed;
  return trimmed.slice(0, max - 1).replace(/\s+\S*$/, '') + '…';
}

function parseHex(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(hex || '');
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/**
 * Blend `hex` into `base` by `amt` (0–1). Tints are computed to a solid color
 * rather than written as 8-digit hex, which Outlook and older Gmail drop.
 */
function mixHex(hex: string, base: string, amt: number): string {
  const a = parseHex(hex);
  const b = parseHex(base);
  if (!a || !b) return base;
  const c = a.map((v, i) => Math.round(b[i] + (v - b[i]) * amt));
  return '#' + ((1 << 24) + (c[0] << 16) + (c[1] << 8) + c[2]).toString(16).slice(1);
}

/** Mix a hex color toward white by `amt` (0–1). Used to build accent gradients. */
function lightenHex(hex: string, amt = 0.35): string {
  return parseHex(hex) ? mixHex(hex, '#ffffff', 1 - amt) : hex || '#e5a00d';
}

/** First integer in a string — "18 plays" → 18. Used to scale leaderboard bars. */
function leadingNumber(s: string): number {
  const m = /([\d,]+)/.exec(s || '');
  return m ? Number(m[1].replace(/,/g, '')) || 0 : 0;
}

/**
 * Headline for when the model isn't writing one: names what actually arrived,
 * so even the templated edition reads as being about *this* week.
 */
function fallbackHeadline(data: TemplateData): string {
  const arrivals = describeArrivals(data.movies.length, data.shows.reduce((n, s) => n + s.episodes.length, 0), data.music.length);
  if (!arrivals) return data.upcomingMovies?.length || data.upcomingShows?.length ? 'Here’s what’s coming up' : 'The week on the server';
  return arrivals.charAt(0).toUpperCase() + arrivals.slice(1);
}

/** "3 new movies, 5 new episodes and 1 new album", or '' when nothing arrived. */
export function describeArrivals(movies: number, episodes: number, albums: number): string {
  const parts = [
    movies ? `${movies} new movie${movies === 1 ? '' : 's'}` : '',
    episodes ? `${episodes} new episode${episodes === 1 ? '' : 's'}` : '',
    albums ? `${albums} new album${albums === 1 ? '' : 's'}` : ''
  ].filter(Boolean);
  if (parts.length <= 1) return parts[0] || '';
  const last = parts.pop();
  return `${parts.join(', ')} and ${last}`;
}

export function buildMjml(data: TemplateData): string {
  const { settings, movies, shows, music, topMovies, topTV, topUsers, stats, upcomingMovies, upcomingShows, upcomingWindowDays, superlatives, flex, funStat, aiHeadline, aiIntro, aiPreheader, spotlightReason, accentOverride, seasonalEmoji, generatedDate, logoSrc, includeUnsubscribe } = data;
  const accent = accentOverride || settings.brand_accent || '#e5a00d';
  const brandName = esc(settings.brand_name || 'Pivo');
  const headerHtml = settings.brand_header_html || '';
  const footerHtml = settings.brand_footer_html || '';
  const showSummaries = !!settings.show_summaries;
  const { bg, text, textSoft, muted } = COLORS;
  const t = theme(accent);

  const logoBlock = logoSrc
    ? `<mj-image src="${esc(logoSrc)}" alt="${brandName}" width="132px" align="center" padding="0" />`
    : `<mj-text align="center" font-size="13px" font-weight="700" color="${text}" letter-spacing="3px" text-transform="uppercase" padding="0">${brandName}</mj-text>`;

  // Per-recipient greeting line. {{first_name}} etc. are substituted downstream
  // by applySubstitutions, so the placeholder is emitted verbatim here.
  const greeting =
    settings.greeting_enabled && (settings.greeting_text || '').trim()
      ? `<mj-text align="center" color="${text}" font-size="15px" font-weight="600" padding="20px 24px 0 24px">${esc(settings.greeting_text)}</mj-text>`
      : '';

  // Keep "3 new" together so the count never strands at the end of a line.
  const headline = aiHeadline ? esc(aiHeadline) : esc(fallbackHeadline(data)).replace(/(\d) /g, '$1&nbsp;');

  // The glow is a vertical fade from an accent tint into the page. Solid `bg`
  // first, so clients that drop gradients just get a clean dark masthead.
  const headerSection = `
    <mj-section background-color="${bg}" padding="0" css-class="hero">
      <mj-column padding="0">
        <mj-raw>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
            <tr><td style="height:3px; line-height:3px; font-size:0; background:${accent}; background:linear-gradient(90deg, ${t.accentDim}, ${accent} 30%, ${t.accentLight} 50%, ${accent} 70%, ${t.accentDim});">&nbsp;</td></tr>
          </table>
        </mj-raw>
      </mj-column>
    </mj-section>
    <mj-section background-color="${bg}" padding="44px 32px 0 32px" css-class="hero-glow">
      <mj-column>
        ${logoBlock}
        <mj-text align="center" color="${accent}" font-size="11px" letter-spacing="2.5px" font-weight="700" text-transform="uppercase" padding="28px 0 0 0">${seasonalEmoji ? `${seasonalEmoji}&nbsp; ` : ''}${esc(generatedDate)}</mj-text>
        <mj-text align="center" color="${text}" font-family="${SERIF}" font-size="40px" font-weight="600" line-height="1.12" letter-spacing="-0.02em" padding="14px 8px 0 8px" css-class="headline">${headline}</mj-text>
        ${greeting}
        ${
          headerHtml
            ? `<mj-text align="center" color="${muted}" font-size="15px" line-height="1.6" padding="${greeting ? '8px' : '18px'} 24px 0 24px">${headerHtml}</mj-text>`
            : ''
        }${
          aiIntro
            ? `<mj-text align="center" color="${textSoft}" font-size="16px" line-height="1.65" padding="18px 20px 0 20px">${esc(aiIntro)}</mj-text>`
            : ''
        }
      </mj-column>
    </mj-section>
    <mj-section background-color="${bg}" padding="36px 32px 4px 32px">
      <mj-column>
        <mj-raw>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
            <td style="height:1px; line-height:1px; font-size:0; background:${COLORS.border}; background:linear-gradient(90deg, ${bg}, ${COLORS.border} 30%, ${COLORS.border} 70%, ${bg});">&nbsp;</td>
          </tr></table>
        </mj-raw>
      </mj-column>
    </mj-section>
  `;

  // The spotlight takes the lead movie; the list below carries the rest.
  const [spotlight, ...restMovies] = movies;
  const movieSections =
    movies.length > 0
      ? renderSpotlight(spotlight, t, { showSummaries, reason: spotlightReason, total: movies.length }) +
        (restMovies.length > 0 ? renderItemList(restMovies, t, { showSummaries, heading: false }) : '')
      : '';
  const showSections = shows.length > 0 ? renderShows(shows, t) : '';
  const musicSections = music.length > 0 ? renderItemList(music, t, { showSummaries, heading: 'New Music' }) : '';

  const topMoviesSection =
    topMovies && topMovies.length > 0 ? renderLeaderboard('Most Watched Movies', topMovies, t, false) : '';
  const topTVSection = topTV && topTV.length > 0 ? renderLeaderboard('Most Watched TV', topTV, t, false) : '';
  const topUsersSection =
    topUsers && topUsers.length > 0 ? renderLeaderboard('Top Viewers', topUsers, t, true) : '';
  // The fun caption travels with the stats slot (it riffs on the watch-time total).
  const statsSection = stats || funStat ? renderStats(stats, funStat, t) : '';
  const superlativesSection =
    superlatives && superlatives.length > 0 ? renderSuperlatives(superlatives, t) : '';
  const flexBarSection = flex && hasFlexStats(flex) ? renderFlexBar(flex, t) : '';

  const upcomingMoviesSection =
    upcomingMovies && upcomingMovies.length > 0
      ? renderUpcomingMovies(upcomingMovies, t, upcomingWindowDays || 7, showSummaries)
      : '';
  const upcomingShowsSection =
    upcomingShows && upcomingShows.length > 0
      ? renderUpcomingShows(upcomingShows, t, upcomingWindowDays || 7)
      : '';

  const nothingNew = movies.length === 0 && shows.length === 0 && music.length === 0;
  const emptyState = nothingNew
    ? `
      ${sectionHeader('Recently Added', '', t)}
      ${cardOpen()}
        <mj-section background-color="${COLORS.surface}" padding="32px 28px" border-radius="14px">
          <mj-column>
            <mj-text align="center" color="${muted}" font-size="15px" line-height="1.6" padding="0">Nothing new was added this period — but the catalog is still here whenever you are.</mj-text>
          </mj-column>
        </mj-section>
      ${cardClose()}
    `
    : '';

  // "Request a movie or show" CTA (Overseerr / Jellyseerr). Rendered just above
  // the footer, so it sits at the natural call-to-action spot.
  const requestSection =
    settings.request_enabled && (settings.request_url || '').trim()
      ? `<mj-wrapper background-color="${bg}" padding="48px 24px 0 24px">
           <mj-section background-color="${t.accentWash}" border="1px solid ${t.accentEdge}" border-radius="16px" padding="32px 24px">
             <mj-column>
               <mj-text align="center" color="${text}" font-family="${SERIF}" font-size="24px" font-weight="600" line-height="1.25" padding="0">Got something in mind?</mj-text>
               <mj-text align="center" color="${muted}" font-size="14px" line-height="1.6" padding="8px 0 20px 0">Ask and it shall be downloaded.</mj-text>
               <mj-button href="${esc(settings.request_url)}" background-color="${accent}" color="${t.onAccent}" font-size="14px" font-weight="700" inner-padding="14px 30px" border-radius="999px" align="center" padding="0" css-class="request-btn">${esc(settings.request_label || 'Request a movie or show')} &rarr;</mj-button>
             </mj-column>
           </mj-section>
         </mj-wrapper>`
      : '';

  // Reorderable body sections, keyed for the drag-to-reorder UI.
  const sectionHtml: Record<string, string> = {
    // Body-level raw, so the card send.ts drops in is a full-width section of its own.
    your_week: data.yourWeek ? `<mj-raw>${YOUR_WEEK_MARKER}</mj-raw>` : '',
    flex_bar: flexBarSection,
    superlatives: superlativesSection,
    stats: statsSection,
    top_movies: topMoviesSection,
    top_tv: topTVSection,
    top_users: topUsersSection,
    recent_movies: movieSections,
    recent_tv: showSections,
    recent_music: musicSections,
    upcoming_movies: upcomingMoviesSection,
    upcoming_shows: upcomingShowsSection
  };
  const order = resolveSectionOrder(settings.section_order);
  const recentKeys = new Set(['recent_movies', 'recent_tv', 'recent_music']);
  const orderedBody: string[] = [];
  let emptyStatePlaced = false;
  for (const key of order) {
    // The "nothing new" message takes the slot of the first recent section.
    if (!emptyStatePlaced && nothingNew && recentKeys.has(key)) {
      orderedBody.push(emptyState);
      emptyStatePlaced = true;
    }
    orderedBody.push(sectionHtml[key] || '');
  }
  const bodySections = orderedBody.join('\n');

  const unsubscribeLink = includeUnsubscribe
    ? `<mj-text align="center" color="${muted}" font-size="12px" padding="10px 0 0 0">
         <a href="${UNSUBSCRIBE_PLACEHOLDER}" style="color:${muted}; text-decoration:underline;">Unsubscribe</a>
       </mj-text>`
    : '';

  const footerSection = `
    <mj-section background-color="${bg}" padding="56px 32px 40px 32px">
      <mj-column>
        <mj-divider border-color="${COLORS.border}" border-width="1px" padding="0 0 28px 0" />
        <mj-text align="center" color="${text}" font-family="${SERIF}" font-size="18px" font-weight="600" padding="0">${brandName}</mj-text>
        ${
          footerHtml
            ? `<mj-text align="center" color="${muted}" font-size="13px" line-height="1.7" padding="10px 24px 0 24px">${footerHtml}</mj-text>`
            : ''
        }
        ${unsubscribeLink}
      </mj-column>
    </mj-section>
  `;

  return `<mjml>
  <mj-head>
    <mj-title>${brandName}</mj-title>
    <mj-preview>${aiPreheader ? esc(aiPreheader) : `${brandName} — recently added on Plex`}</mj-preview>
    <mj-raw>
      <meta name="color-scheme" content="dark" />
      <meta name="supported-color-schemes" content="dark" />
    </mj-raw>
    <mj-font name="Inter" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" />
    <mj-font name="Fraunces" href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,500;9..144,600&display=swap" />
    <mj-attributes>
      <mj-all font-family="${SANS}" />
      <mj-text color="${text}" font-size="15px" line-height="1.6" />
      <mj-section background-color="${bg}" />
    </mj-attributes>
    <mj-style>
      :root { color-scheme: dark; supported-color-schemes: dark; }
      a, a:visited { color: ${accent} !important; text-decoration: none; }
      /* The button has a solid accent fill, so force readable text and override
         the global accent link color (which would otherwise match the fill). */
      .request-btn a, .request-btn a:visited { color: ${t.onAccent} !important; text-decoration: none !important; }
      img { max-width: 100%; height: auto; display: block; }
      body { -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale; }
      .num { font-variant-numeric: tabular-nums; }
      .hero-glow > table { background: ${bg}; background: linear-gradient(180deg, ${t.accentGlow} 0%, ${bg} 100%) !important; }
      .poster img { border-radius: 8px !important; box-shadow: 0 10px 30px rgba(0,0,0,0.55), 0 0 0 1px rgba(255,255,255,0.06); }
      .spotlight-poster img { border-radius: 10px !important; box-shadow: 0 18px 44px rgba(0,0,0,0.6), 0 0 0 1px rgba(255,255,255,0.08); }
      @media only screen and (max-width:480px) {
        .headline div { font-size: 31px !important; }
        .spotlight-poster img { width: 180px !important; }
        .tile-value { font-size: 19px !important; }
        .tile-label { font-size: 9px !important; letter-spacing: 0.8px !important; }
        .tiles-5 .tile-value { font-size: 14px !important; letter-spacing: -0.03em !important; }
        .tiles-5 .tile-cell { padding: 0 2px !important; }
        .tiles-5 .tile-inner { padding: 14px 2px 12px 2px !important; }
        .award-cell { display: block !important; width: 100% !important; padding: 6px 0 !important; height: auto !important; }
      }
    </mj-style>
  </mj-head>
  <mj-body background-color="${bg}" width="640px">
    ${headerSection}
    ${bodySections}
    ${requestSection}
    ${footerSection}
  </mj-body>
</mjml>`;
}

/** Accent-derived colors shared by every section, computed once per render. */
interface Theme {
  accent: string;
  accentLight: string;
  accentDim: string;
  /** Faint accent wash for the masthead glow. */
  accentGlow: string;
  /** Card fill with a hint of accent — the CTA and spotlight. */
  accentWash: string;
  /** Border for accent-washed cards. */
  accentEdge: string;
  /** Pill / chip fill. */
  accentChip: string;
  /** Text color that reads on a solid accent fill. */
  onAccent: string;
}

function theme(accent: string): Theme {
  const rgb = parseHex(accent);
  // Relative luminance decides whether a filled button needs dark or light text.
  const lum = rgb
    ? rgb
        .map((v) => {
          const c = v / 255;
          return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        })
        .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0)
    : 0.5;
  return {
    accent,
    accentLight: lightenHex(accent, 0.45),
    accentDim: mixHex(accent, COLORS.bg, 0.35),
    accentGlow: mixHex(accent, COLORS.bg, 0.16),
    accentWash: mixHex(accent, COLORS.surface, 0.07),
    accentEdge: mixHex(accent, COLORS.border, 0.3),
    accentChip: mixHex(accent, COLORS.surface, 0.16),
    onAccent: lum > 0.32 ? '#0a0a0c' : '#ffffff'
  };
}

/**
 * Serif section title with a right-aligned count. `kicker` is the small
 * uppercase line above it, used for context like "Next 7 days".
 */
function sectionHeader(title: string, count: string | number, t: Theme, kicker?: string): string {
  return `
    <mj-section background-color="${COLORS.bg}" padding="52px 32px 16px 32px">
      <mj-column>
        <mj-raw>${sectionHeaderHtml(title, count, t, kicker)}</mj-raw>
      </mj-column>
    </mj-section>
  `;
}

function sectionHeaderHtml(title: string, count: string | number, t: Theme, kicker?: string): string {
  const { text, muted } = COLORS;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
            ${
              kicker
                ? `<tr><td colspan="2" style="padding:0 0 6px 0; font-family:${SANS}; color:${t.accent}; font-size:11px; font-weight:700; letter-spacing:2.2px; text-transform:uppercase;">${esc(kicker)}</td></tr>`
                : ''
            }
            <tr>
              <td style="font-family:${SERIF}; color:${text}; font-size:25px; font-weight:600; letter-spacing:-0.01em; line-height:1.2; vertical-align:bottom;">${esc(title)}</td>
              <td align="right" class="num" style="font-family:${SANS}; color:${muted}; font-size:13px; font-weight:600; white-space:nowrap; vertical-align:bottom; padding:0 0 4px 12px;">${count === '' ? '' : esc(String(count))}</td>
            </tr>
          </table>`;
}

/**
 * One recipient's "Your Week" card, as finished HTML rather than MJML: it's
 * dropped into the already-compiled email at send time, once per recipient,
 * which is far cheaper than compiling MJML per person. The outer div and the
 * Outlook table mirror what MJML emits for a 640px section.
 *
 * `stats` undefined means the person has Plex access but played nothing —
 * they get a nudge instead of a row of zeros. `waiting` names what arrived.
 */
export function renderYourWeek(
  stats: YourWeekStats | undefined,
  opts: { accent: string; windowDays: number; waiting?: string }
): { html: string; text: string } {
  const t = theme(opts.accent);
  const { bg, text, textSoft, muted } = COLORS;
  const days = opts.windowDays;

  let body: string;
  let textLines: string[];
  if (stats) {
    const tiles = tileRowHtml(
      [
        { value: stats.plays.toLocaleString('en-US'), label: stats.plays === 1 ? 'Play' : 'Plays' },
        { value: stats.watched, label: 'Watched' },
        { value: `#${stats.rank}`, label: `of ${stats.activeViewers} viewer${stats.activeViewers === 1 ? '' : 's'}` }
      ],
      t,
      26
    );
    const facts = [
      stats.topTitle
        ? `Your most-played was <strong style="color:${text}; font-weight:600;">${esc(stats.topTitle)}</strong>${stats.topPlays && stats.topPlays > 1 ? `, ${stats.topPlays} times over` : ''}.`
        : '',
      `You pressed play on ${stats.daysActive} of the last ${days} days${stats.sharePct >= 1 ? ` — ${stats.sharePct}% of everything the server played` : ''}.`
    ].filter(Boolean);
    body = `
      ${tiles}
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
        ${facts
          .map(
            (f) => `<tr><td style="padding:14px 4px 0 4px; font-family:${SANS}; color:${textSoft}; font-size:14.5px; line-height:1.6;"><span style="color:${t.accent};">&#10022;</span>&nbsp; ${f}</td></tr>`
          )
          .join('')}
      </table>`;
    textLines = [
      `${stats.plays} play${stats.plays === 1 ? '' : 's'} · ${stats.watched} watched · #${stats.rank} of ${stats.activeViewers}`,
      ...(stats.topTitle ? [`Most played: ${stats.topTitle}${stats.topPlays && stats.topPlays > 1 ? ` (${stats.topPlays}x)` : ''}`] : []),
      `Active ${stats.daysActive} of ${days} days`
    ];
  } else {
    const nudge = opts.waiting
      ? `Nothing played in the last ${days} days — and ${esc(opts.waiting)} landed while you were away.`
      : `Nothing played in the last ${days} days. Everything’s right where you left it.`;
    body = `
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
        <tr><td align="center" style="padding:8px 8px 0 8px; font-family:${SERIF}; color:${text}; font-size:24px; font-weight:600; line-height:1.25;">The server misses you</td></tr>
        <tr><td align="center" style="padding:10px 8px 4px 8px; font-family:${SANS}; color:${muted}; font-size:14.5px; line-height:1.6;">${nudge}</td></tr>
      </table>`;
    textLines = [opts.waiting ? `Nothing played in the last ${days} days — ${opts.waiting} landed while you were away.` : `Nothing played in the last ${days} days.`];
  }

  const html = `
<!--[if mso | IE]><table align="center" border="0" cellpadding="0" cellspacing="0" role="presentation" width="640" style="width:640px;"><tr><td><![endif]-->
<div style="margin:0px auto; max-width:640px; background:${bg};">
  <table align="center" role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%; background:${bg};">
    <tr><td style="padding:52px 24px 0 24px;">
      <div style="padding:0 8px 16px 8px;">${sectionHeaderHtml('Your Week', stats ? `Last ${days} days` : '', t, 'Just for you')}</div>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate; background:${t.accentWash}; border:1px solid ${t.accentEdge}; border-radius:16px;">
        <tr><td style="padding:22px 20px 22px 20px;">${body}</td></tr>
      </table>
    </td></tr>
  </table>
</div>
<!--[if mso | IE]></td></tr></table><![endif]-->`;

  return { html, text: ['YOUR WEEK', ...textLines].join('\n') };
}

/** Opens a 24px-inset wrapper so the sections inside read as one raised card. */
function cardOpen(): string {
  return `<mj-wrapper background-color="${COLORS.bg}" padding="0 24px">`;
}

function cardClose(): string {
  return `</mj-wrapper>`;
}

/** Card-top/bottom radius + border, applied per section since MJML can't clip a wrapper. */
function cardEdge(position: 'only' | 'first' | 'middle' | 'last'): string {
  const b = COLORS.border;
  const r = {
    only: '14px',
    first: '14px 14px 0 0',
    middle: '0',
    last: '0 0 14px 14px'
  }[position];
  const top = position === 'only' || position === 'first' ? `border-top="1px solid ${b}"` : '';
  const bottom = position === 'only' || position === 'last' ? `border-bottom="1px solid ${b}"` : '';
  return `border-radius="${r}" border-left="1px solid ${b}" border-right="1px solid ${b}" ${top} ${bottom}`;
}

function edgeFor(i: number, n: number): 'only' | 'first' | 'middle' | 'last' {
  if (n === 1) return 'only';
  if (i === 0) return 'first';
  if (i === n - 1) return 'last';
  return 'middle';
}

/** Row separator drawn inside a card — inset so it doesn't touch the border. */
function innerRule(): string {
  return `<mj-divider border-color="${COLORS.hairline}" border-width="1px" padding="0" />`;
}

function metaLineHtml(parts: string[] | undefined, t: Theme): string {
  if (!parts || parts.length === 0) return '';
  return `<mj-text color="${COLORS.muted}" font-size="12.5px" font-weight="500" letter-spacing="0.2px" padding="8px 0 0 0">${parts
    .map((p) => esc(p))
    .join(` <span style="color:${t.accent};">&nbsp;·&nbsp;</span> `)}</mj-text>`;
}

/** The lead new movie, given a large poster and room for its full pitch. */
function renderSpotlight(
  item: RenderedItem,
  t: Theme,
  opts: { showSummaries: boolean; reason?: string; total: number }
): string {
  const { text, textSoft, muted } = COLORS;
  const posterW = 196;
  const posterCol = item.posterSrc
    ? `<mj-column width="${posterW + 28}px" padding="0" vertical-align="top" css-class="spotlight-poster">
         <mj-image src="${esc(item.posterSrc)}" alt="${esc(item.title)}" width="${posterW}px" padding="0 0 20px 0" align="left" border-radius="10px" />
       </mj-column>`
    : '';
  const contentWidth = item.posterSrc ? `${INNER - 2 - 56 - posterW - 28}px` : '100%';

  const summary =
    opts.showSummaries && item.summary
      ? `<mj-text color="${textSoft}" font-size="14.5px" line-height="1.65" padding="14px 0 0 0">${esc(shortSummary(item.summary, 220))}</mj-text>`
      : '';
  const reason = opts.reason
    ? `<mj-text padding="16px 0 0 0">
         <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;"><tr>
           <td style="width:3px; background:${t.accent}; border-radius:3px;">&nbsp;</td>
           <td style="padding:2px 0 2px 12px; font-family:${SERIF}; font-style:italic; color:${text}; font-size:15.5px; line-height:1.55;">${esc(opts.reason)}</td>
         </tr></table>
       </mj-text>`
    : '';

  return `
    ${sectionHeader('New Movies', opts.total, t, 'Recently added')}
    ${cardOpen()}
      <mj-section background-color="${t.accentWash}" padding="28px 28px 8px 28px" border-radius="16px" border="1px solid ${t.accentEdge}">
        ${posterCol}
        <mj-column width="${contentWidth}" padding="0 0 20px 0" vertical-align="top">
          <mj-text padding="0 0 12px 0">
            <span style="display:inline-block; background:${t.accent}; color:${t.onAccent}; font-size:10.5px; font-weight:800; letter-spacing:1.6px; text-transform:uppercase; padding:5px 10px; border-radius:999px;">&#9733;&nbsp; Spotlight</span>
          </mj-text>
          <mj-text color="${text}" font-family="${SERIF}" font-size="30px" font-weight="600" line-height="1.15" letter-spacing="-0.015em" padding="0">${esc(item.title)}${item.year ? ` <span style="color:${muted}; font-family:${SANS}; font-size:16px; font-weight:500; letter-spacing:0;">${esc(item.year)}</span>` : ''}</mj-text>
          ${metaLineHtml(item.metaParts, t)}
          ${summary}
          ${reason}
        </mj-column>
      </mj-section>
    ${cardClose()}
  `;
}

/** A card of poster rows. `heading: false` continues the section above (the spotlight). */
function renderItemList(
  items: RenderedItem[],
  t: Theme,
  opts: { showSummaries: boolean; heading: string | false }
): string {
  const { text, textSoft, muted } = COLORS;
  const head = opts.heading ? sectionHeader(opts.heading, items.length, t, 'Recently added') : '';
  const rows = items.map((item, i) => {
    const posterCol = item.posterSrc
      ? `<mj-column width="${POSTER_COL}%" padding="0 18px 0 0" vertical-align="top" css-class="item-poster">
           <mj-image src="${esc(item.posterSrc)}" alt="${esc(item.title)}" padding="0" align="left" border-radius="8px" css-class="poster" />
         </mj-column>`
      : '';
    const contentWidth = item.posterSrc ? `${100 - POSTER_COL}%` : '100%';
    const subtitle = item.subtitle
      ? `<mj-text color="${muted}" font-size="11px" font-weight="700" letter-spacing="1.4px" text-transform="uppercase" padding="0 0 6px 0">${esc(item.subtitle)}</mj-text>`
      : '';
    const summary =
      opts.showSummaries && item.summary
        ? `<mj-text color="${textSoft}" font-size="14px" line-height="1.6" padding="8px 0 0 0">${esc(shortSummary(item.summary, 110))}</mj-text>`
        : '';
    return `
      <mj-section background-color="${COLORS.surface}" padding="${i === 0 ? '24px' : '20px'} 24px ${i === items.length - 1 ? '24px' : '20px'} 24px" ${cardEdge(edgeFor(i, items.length))}>
        <mj-group>
        ${posterCol}
        <mj-column width="${contentWidth}" padding="0" vertical-align="top">
          ${subtitle}
          <mj-text color="${text}" font-size="18px" font-weight="700" line-height="1.3" letter-spacing="-0.01em" padding="0">${esc(item.title)}${item.year ? ` <span style="color:${muted}; font-weight:500;">${esc(item.year)}</span>` : ''}</mj-text>
          ${metaLineHtml(item.metaParts, t)}
          ${summary}
        </mj-column>
        </mj-group>
      </mj-section>
      ${i < items.length - 1 ? `<mj-section background-color="${COLORS.surface}" padding="0 24px" ${cardEdge('middle')}><mj-column>${innerRule()}</mj-column></mj-section>` : ''}
    `;
  });
  // Continuing the spotlight: a little air between the two cards.
  return `${head}${cardOpen()}${opts.heading ? '' : `<mj-section background-color="${COLORS.bg}" padding="12px 0 0 0"><mj-column></mj-column></mj-section>`}${rows.join('')}${cardClose()}`;
}

/** Episode code as a small accent pill — the scannable column in TV lists. */
function episodePill(label: string, t: Theme): string {
  return `<span style="display:inline-block; background:${t.accentChip}; color:${t.accentLight}; font-family:${SANS}; font-size:11px; font-weight:700; letter-spacing:0.6px; padding:3px 8px; border-radius:6px; white-space:nowrap;">${esc(label)}</span>`;
}

function episodeTable(rows: { label: string; title: string; dateLabel?: string }[], t: Theme): string {
  const { textSoft, muted, hairline } = COLORS;
  const body = rows
    .map((ep, i) => {
      const top = i === 0 ? '' : `border-top:1px solid ${hairline};`;
      return `
        <tr>
          <td style="padding:9px 12px 9px 0; vertical-align:middle; ${top} width:68px; white-space:nowrap;">${episodePill(ep.label, t)}</td>
          <td style="padding:9px 0; vertical-align:middle; ${top} font-family:${SANS}; color:${textSoft}; font-size:14px; font-weight:500; line-height:1.45;">${esc(ep.title)}</td>
          ${
            ep.dateLabel
              ? `<td style="padding:9px 0 9px 12px; vertical-align:middle; ${top} text-align:right; white-space:nowrap; font-family:${SANS}; color:${muted}; font-size:12px; font-weight:600;">${esc(ep.dateLabel)}</td>`
              : ''
          }
        </tr>`;
    })
    .join('');
  return `<mj-raw>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%; border-collapse:collapse;">${body}</table>
  </mj-raw>`;
}

/** Shared by New TV and Coming Soon · TV: one card, a row per show. */
function renderShowCard(
  shows: { title: string; posterSrc?: string; episodes: { label: string; title: string; dateLabel?: string }[] }[],
  t: Theme
): string {
  const { text, muted } = COLORS;
  const rows = shows.map((show, i) => {
    const posterCol = show.posterSrc
      ? `<mj-column width="${POSTER_COL}%" padding="0 18px 0 0" vertical-align="top" css-class="item-poster">
           <mj-image src="${esc(show.posterSrc)}" alt="${esc(show.title)}" padding="0" align="left" border-radius="8px" css-class="poster" />
         </mj-column>`
      : '';
    const contentWidth = show.posterSrc ? `${100 - POSTER_COL}%` : '100%';
    const n = show.episodes.length;
    return `
      <mj-section background-color="${COLORS.surface}" padding="${i === 0 ? '24px' : '20px'} 24px ${i === shows.length - 1 ? '24px' : '20px'} 24px" ${cardEdge(edgeFor(i, shows.length))}>
        <mj-group>
        ${posterCol}
        <mj-column width="${contentWidth}" padding="0" vertical-align="top">
          <mj-text color="${muted}" font-size="11px" font-weight="700" letter-spacing="1.4px" text-transform="uppercase" padding="0 0 6px 0">${n === 1 ? '1 episode' : `${n} episodes`}</mj-text>
          <mj-text color="${text}" font-size="18px" font-weight="700" line-height="1.3" letter-spacing="-0.01em" padding="0 0 8px 0">${esc(show.title)}</mj-text>
          ${episodeTable(show.episodes, t)}
        </mj-column>
        </mj-group>
      </mj-section>
      ${i < shows.length - 1 ? `<mj-section background-color="${COLORS.surface}" padding="0 24px" ${cardEdge('middle')}><mj-column>${innerRule()}</mj-column></mj-section>` : ''}
    `;
  });
  return `${cardOpen()}${rows.join('')}${cardClose()}`;
}

function renderShows(shows: RenderedShow[], t: Theme): string {
  const epCount = shows.reduce((n, s) => n + s.episodes.length, 0);
  return sectionHeader('New TV', `${epCount} episode${epCount === 1 ? '' : 's'}`, t, 'Recently added') + renderShowCard(shows, t);
}

/**
 * Ranked rows with a bar scaled to the leader, so the gap between #1 and #5
 * is visible at a glance. The bar is a two-cell table — width percentages are
 * the one layout tool every client honours.
 */
function renderLeaderboard(title: string, rows: RenderedStatRow[], t: Theme, round: boolean): string {
  const { text, muted, hairline } = COLORS;
  const shown = rows.slice(0, 5);
  const max = Math.max(1, ...shown.map((r) => leadingNumber(r.detail)));
  const body = shown
    .map((r, i) => {
      const pct = Math.max(4, Math.round((leadingNumber(r.detail) / max) * 100));
      const top = i === 0 ? '' : `border-top:1px solid ${hairline};`;
      const radius = round ? '50%' : '6px';
      return `
        <tr>
          <td style="padding:14px 0; ${top}">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
              <tr>
                <td width="30" class="num" style="width:30px; vertical-align:middle; font-family:${SERIF}; font-size:${i === 0 ? '20px' : '16px'}; font-weight:600; color:${i === 0 ? t.accent : muted};">${i + 1}</td>
                ${
                  r.posterSrc
                    ? `<td width="52" style="width:52px; vertical-align:middle; padding-right:12px;"><img src="${esc(r.posterSrc)}" width="40" height="40" style="border-radius:${radius}; object-fit:cover; display:block; width:40px; height:40px;" alt="" /></td>`
                    : ''
                }
                <td style="vertical-align:middle;">
                  <div style="font-family:${SANS}; color:${text}; font-size:15px; font-weight:600; line-height:1.3;">${esc(r.label)}</div>
                  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse; margin-top:7px;"><tr>
                    <td width="${pct}%" style="height:4px; line-height:4px; font-size:0; border-radius:4px; background:${i === 0 ? t.accent : t.accentDim};">&nbsp;</td>
                    <td style="height:4px; line-height:4px; font-size:0;">&nbsp;</td>
                  </tr></table>
                </td>
                <td class="num" style="vertical-align:middle; text-align:right; white-space:nowrap; padding-left:16px; font-family:${SANS}; color:${muted}; font-size:13px; font-weight:600;">${esc(r.detail)}</td>
              </tr>
            </table>
          </td>
        </tr>`;
    })
    .join('');
  return `
    ${sectionHeader(title, rows.length > 5 ? 'Top 5' : '', t, 'Leaderboard')}
    ${cardOpen()}
      <mj-section background-color="${COLORS.surface}" padding="6px 24px" ${cardEdge('only')}>
        <mj-column padding="0">
          <mj-raw>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%; border-collapse:collapse;">${body}</table>
          </mj-raw>
        </mj-column>
      </mj-section>
    ${cardClose()}
  `;
}

/**
 * A row of number tiles. Built as one raw table rather than MJML columns so it
 * stays a single row on phones — five stacked tiles would bury the section.
 */
function tileRow(cells: { value: string; label: string }[], t: Theme, size: number): string {
  return `<mj-raw>${tileRowHtml(cells, t, size)}</mj-raw>`;
}

function tileRowHtml(cells: { value: string; label: string }[], t: Theme, size: number): string {
  const { muted } = COLORS;
  const w = Math.floor(100 / cells.length);
  const tds = cells
    .map(
      (c, i) => `
      <td class="tile-cell" width="${w}%" style="width:${w}%; padding:0 ${i === cells.length - 1 ? 0 : 5}px 0 ${i === 0 ? 0 : 5}px; vertical-align:top;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate; background:${COLORS.surface}; border:1px solid ${COLORS.border}; border-radius:14px;">
          <tr><td class="tile-inner" align="center" style="padding:20px 6px 18px 6px;">
            <div class="num tile-value" style="font-family:${SANS}; color:${t.accent}; font-size:${size}px; font-weight:700; letter-spacing:-0.02em; line-height:1.1; white-space:nowrap;">${esc(c.value)}</div>
            <div class="tile-label" style="font-family:${SANS}; color:${muted}; font-size:10.5px; font-weight:700; letter-spacing:1.6px; text-transform:uppercase; padding-top:8px;">${esc(c.label)}</div>
          </td></tr>
        </table>
      </td>`
    )
    .join('');
  return `<table role="presentation" class="tiles-${cells.length}" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%; border-collapse:collapse;"><tr>${tds}</tr></table>`;
}

function renderStats(
  stats: { totalPlays: number; totalDuration: string; windowDays: number } | undefined,
  funStat: string | undefined,
  t: Theme
): string {
  const { textSoft } = COLORS;
  const tiles = stats
    ? tileRow(
        [
          { value: stats.totalPlays.toLocaleString(), label: 'Plays' },
          { value: stats.totalDuration, label: 'Watched' }
        ],
        t,
        36
      )
    : '';
  const caption = funStat
    ? `<mj-text align="center" color="${textSoft}" font-family="${SERIF}" font-style="italic" font-size="15.5px" line-height="1.55" padding="${stats ? '16px' : '0'} 12px 0 12px">
         <span style="color:${t.accent}; font-style:normal;">&#10022;</span>&nbsp; ${esc(funStat.charAt(0).toUpperCase() + funStat.slice(1))}
       </mj-text>`
    : '';
  const title = stats ? `The Last ${stats.windowDays} Days` : 'By the Numbers';
  return `
    ${sectionHeader(title, '', t, 'Watch time')}
    <mj-section background-color="${COLORS.bg}" padding="0 24px">
      <mj-column padding="0">
        ${tiles}
        ${caption}
      </mj-column>
    </mj-section>
  `;
}

function hasFlexStats(f: FlexStats): boolean {
  return (
    f.movies != null || f.shows != null || f.storageTb != null ||
    f.addedThisPeriod != null || (f.uptimePct != null)
  );
}

/** Homelab "State of the Server" tiles — a row of headline numbers. */
function renderFlexBar(flex: FlexStats, t: Theme): string {
  const cells: { value: string; label: string }[] = [];
  if (flex.movies != null) cells.push({ value: flex.movies.toLocaleString(), label: 'Movies' });
  if (flex.shows != null) cells.push({ value: flex.shows.toLocaleString(), label: 'Shows' });
  if (flex.storageTb != null) cells.push({ value: `${flex.storageTb} TB`, label: 'Library' });
  if (flex.addedThisPeriod != null) cells.push({ value: `+${flex.addedThisPeriod.toLocaleString()}`, label: 'Added' });
  if (flex.uptimePct != null) cells.push({ value: `${flex.uptimePct}%`, label: 'Uptime' });
  if (cells.length === 0) return '';
  // Fewer tiles get bigger numbers; five has to fit "48.6 TB" in ~110px.
  const size = cells.length >= 5 ? 22 : cells.length === 4 ? 26 : 30;
  return `
    ${sectionHeader('State of the Server', '', t, 'Homelab')}
    <mj-section background-color="${COLORS.bg}" padding="0 24px">
      <mj-column padding="0">${tileRow(cells, t, size)}</mj-column>
    </mj-section>
  `;
}

/**
 * "Server Wrapped" award cards, two per row. A raw table rather than MJML
 * columns so both cards in a row share a height; on phones the cells stack.
 */
function renderSuperlatives(items: Superlative[], t: Theme): string {
  const { text, textSoft, border, surface } = COLORS;
  const card = (s: Superlative) => `
    <table role="presentation" width="100%" height="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate; height:100%; background:${surface}; border:1px solid ${border}; border-radius:14px;">
      <tr><td style="padding:22px; vertical-align:top;">
        <div style="width:44px; height:44px; line-height:44px; text-align:center; font-size:22px; background:${t.accentChip}; border-radius:12px;">${esc(s.emoji)}</div>
        <div style="font-family:${SANS}; color:${t.accent}; font-size:11px; font-weight:700; letter-spacing:1.6px; text-transform:uppercase; padding-top:16px;">${esc(s.title)}</div>
        <div style="font-family:${SERIF}; color:${text}; font-size:22px; font-weight:600; letter-spacing:-0.01em; line-height:1.25; padding-top:6px;">${esc(s.name)}</div>
        <div style="font-family:${SANS}; color:${textSoft}; font-size:13.5px; line-height:1.55; padding-top:6px;">${esc(s.detail)}</div>
      </td></tr>
    </table>`;

  const rows: string[] = [];
  for (let i = 0; i < items.length; i += 2) {
    const [a, b] = items.slice(i, i + 2);
    rows.push(`
      <tr>
        <td class="award-cell" width="50%" height="100%" style="width:50%; height:100%; padding:6px 6px 6px 0; vertical-align:top;">${card(a)}</td>
        <td class="award-cell" width="50%" height="100%" style="width:50%; height:100%; padding:6px 0 6px 6px; vertical-align:top;">${b ? card(b) : '&nbsp;'}</td>
      </tr>`);
  }

  return `
    ${sectionHeader('Server Wrapped', `${items.length} award${items.length === 1 ? '' : 's'}`, t, 'This week’s honors')}
    <mj-section background-color="${COLORS.bg}" padding="0 24px">
      <mj-column padding="0">
        <mj-raw>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%; border-collapse:collapse;">${rows.join('')}</table>
        </mj-raw>
      </mj-column>
    </mj-section>
  `;
}

function renderUpcomingMovies(
  items: RenderedUpcomingMovie[],
  t: Theme,
  windowDays: number,
  showSummaries: boolean
): string {
  const { text, textSoft, muted } = COLORS;
  const rows = items.map((item, i) => {
    const posterCol = item.posterSrc
      ? `<mj-column width="${POSTER_COL}%" padding="0 18px 0 0" vertical-align="top" css-class="item-poster">
           <mj-image src="${esc(item.posterSrc)}" alt="${esc(item.title)}" padding="0" align="left" border-radius="8px" css-class="poster" />
         </mj-column>`
      : '';
    const contentWidth = item.posterSrc ? `${100 - POSTER_COL}%` : '100%';
    const datePill = `<span style="display:inline-block; background:${t.accent}; color:${t.onAccent}; font-size:10.5px; font-weight:800; letter-spacing:1.2px; text-transform:uppercase; padding:4px 9px; border-radius:6px; margin-right:8px;">${esc(item.dateLabel)}</span><span style="color:${muted}; font-size:11px; font-weight:700; letter-spacing:1.4px; text-transform:uppercase;">${esc(item.releaseLabel)}</span>`;
    const summary =
      showSummaries && item.overview
        ? `<mj-text color="${textSoft}" font-size="14px" line-height="1.6" padding="8px 0 0 0">${esc(shortSummary(item.overview, 110))}</mj-text>`
        : '';
    return `
      <mj-section background-color="${COLORS.surface}" padding="${i === 0 ? '24px' : '20px'} 24px ${i === items.length - 1 ? '24px' : '20px'} 24px" ${cardEdge(edgeFor(i, items.length))}>
        <mj-group>
        ${posterCol}
        <mj-column width="${contentWidth}" padding="0" vertical-align="top">
          <mj-text padding="0 0 10px 0" font-size="11px">${datePill}</mj-text>
          <mj-text color="${text}" font-size="18px" font-weight="700" line-height="1.3" letter-spacing="-0.01em" padding="0">${esc(item.title)}${item.year ? ` <span style="color:${muted}; font-weight:500;">${esc(item.year)}</span>` : ''}</mj-text>
          ${summary}
        </mj-column>
        </mj-group>
      </mj-section>
      ${i < items.length - 1 ? `<mj-section background-color="${COLORS.surface}" padding="0 24px" ${cardEdge('middle')}><mj-column>${innerRule()}</mj-column></mj-section>` : ''}
    `;
  });
  return `${sectionHeader('Coming Soon: Movies', items.length, t, `Next ${windowDays} days`)}${cardOpen()}${rows.join('')}${cardClose()}`;
}

function renderUpcomingShows(shows: RenderedUpcomingShow[], t: Theme, windowDays: number): string {
  const epCount = shows.reduce((n, s) => n + s.episodes.length, 0);
  return (
    sectionHeader('Coming Soon: TV', `${epCount} episode${epCount === 1 ? '' : 's'}`, t, `Next ${windowDays} days`) +
    renderShowCard(shows, t)
  );
}

export { formatDuration };
