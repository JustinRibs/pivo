import { getSettings, listRecipients, saveWrappedSnapshot } from './db.js';
import { enrichWrapped } from './wrapped-extras.js';
import { writeWrappedCopy } from './ai.js';
import type { TautulliClient } from './tautulli.js';
import type {
  HistoryRow,
  WrappedServerStats,
  WrappedSnapshot,
  WrappedTitleCount,
  WrappedUserStats
} from './types.js';

/**
 * The year-end stats engine.
 *
 * This computes a whole year once and hands back a frozen payload. It is
 * deliberately the only place year-scale numbers are derived: the email
 * edition and the web page are both renderers over `WrappedSnapshot`, so they
 * cannot drift apart, and a viewer who opens their link in March sees the same
 * figures they saw in December.
 *
 * Nothing here is model-written. Awards and personas are chosen by thresholds
 * in code, so every number in a Wrapped traces back to a history row.
 */

const TOP_N_USER = 5;
const TOP_N_SERVER = 10;

export interface WrappedOptions {
  /** Grouped counts a paused-and-resumed play once. See `getHistoryRange`. */
  grouping?: 'grouped' | 'ungrouped';
  /** Minimum plays before a viewer gets their own Wrapped. One play is not a year. */
  minPlays?: number;
  /** Skip the AI pass even when it's switched on (used by tests and reruns). */
  skipAiCopy?: boolean;
}

/**
 * Build (and store) the snapshot for a calendar year.
 *
 * The range is clamped to "now" for the current year, so running this on
 * December 3rd produces a legitimate partial year rather than a year padded
 * with four weeks of zeroes.
 */
export async function computeWrappedSnapshot(
  tautulli: TautulliClient,
  year: number,
  opts: WrappedOptions = {}
): Promise<WrappedSnapshot> {
  const grouping = opts.grouping ?? 'grouped';
  const minPlays = opts.minPlays ?? 1;

  const yearStart = new Date(year, 0, 1, 0, 0, 0, 0);
  const yearEnd = new Date(year, 11, 31, 23, 59, 59, 999);
  const now = new Date();
  const rangeEnd = now < yearEnd ? now : yearEnd;

  const rows = await tautulli.getHistoryRange({ start: yearStart, end: rangeEnd, grouping });
  const { names, emails, failed: userLookupFailed } = await buildUserNameResolver(tautulli);

  // The earliest row we actually hold tells us whether the year is complete.
  // A server that only started logging in March should say so rather than
  // imply nobody watched anything until then.
  const firstTs = rows.reduce((min, r) => {
    const ts = tsOf(r);
    return ts && (min === 0 || ts < min) ? ts : min;
  }, 0);
  const observedStart = firstTs ? new Date(firstTs * 1000) : yearStart;
  const partial = observedStart.getTime() > yearStart.getTime() + 2 * 86400_000;

  const snapshot: WrappedSnapshot = {
    year,
    generatedAt: new Date().toISOString(),
    grouping,
    rangeStart: isoDate(partial ? observedStart : yearStart),
    rangeEnd: isoDate(rangeEnd),
    partial,
    userLookupFailed,
    server: computeServerStats(rows, names),
    users: computeUserStats(rows, names, emails, minPlays)
  };

  enrichWrapped(snapshot, rows);

  // One request for everyone, before the snapshot is frozen. Page loads read the
  // stored copy and never call the model again. A failure here is silent by
  // design: the snapshot still saves, just without the extra wording.
  if (!opts.skipAiCopy) {
    try {
      const copy = await writeWrappedCopy(getSettings(), snapshot, { source: 'send' });
      for (const u of snapshot.users) {
        const c = copy.byUserId[u.userId];
        if (!c) continue;
        u.aiHeadline = c.headline;
        u.aiBlurb = c.blurb;
      }
      snapshot.server.aiLine = copy.serverLine;
    } catch (err) {
      console.warn('Wrapped AI copy step failed; saving the snapshot without it:', err);
    }
  }

  saveWrappedSnapshot(snapshot);
  return snapshot;
}

// --- Server-wide -------------------------------------------------------------

function computeServerStats(rows: HistoryRow[], names: UserNameResolver): WrappedServerStats {
  const byMonth = new Array(12).fill(0) as number[];
  const byHour = new Array(24).fill(0) as number[];
  const perDay = new Map<string, { plays: number; seconds: number }>();
  const perUser = new Map<number, { name: string; plays: number; seconds: number }>();

  let plays = 0;
  let seconds = 0;

  for (const r of rows) {
    const ts = tsOf(r);
    if (!ts) continue;
    const d = new Date(ts * 1000);
    const sec = Math.max(0, Number(r.duration) || 0);

    plays += 1;
    seconds += sec;
    byMonth[d.getMonth()] += 1;
    byHour[d.getHours()] += 1;

    const key = isoDate(d);
    const day = perDay.get(key) ?? { plays: 0, seconds: 0 };
    day.plays += 1;
    day.seconds += sec;
    perDay.set(key, day);

    if (r.user_id != null) {
      const id = Number(r.user_id);
      const u = perUser.get(id) ?? { name: historyUserName(r, names), plays: 0, seconds: 0 };
      u.plays += 1;
      u.seconds += sec;
      perUser.set(id, u);
    }
  }

  const busiest = [...perDay.entries()].sort((a, b) => b[1].plays - a[1].plays)[0];

  return {
    plays,
    seconds,
    watched: formatWatched(seconds),
    activeViewers: perUser.size,
    topShows: topTitles(rows, 'episode', TOP_N_SERVER),
    topMovies: topTitles(rows, 'movie', TOP_N_SERVER),
    topUsers: [...perUser.entries()]
      .map(([userId, u]) => ({ userId, name: u.name, plays: u.plays, seconds: u.seconds, watched: formatWatched(u.seconds) }))
      .sort((a, b) => b.plays - a.plays)
      .slice(0, TOP_N_SERVER),
    byMonth,
    byHour,
    peakMonth: peakMonthOf(byMonth),
    busiestDay: busiest
      ? { date: busiest[0], plays: busiest[1].plays, seconds: busiest[1].seconds, watched: formatWatched(busiest[1].seconds) }
      : undefined
  };
}

// --- Per viewer --------------------------------------------------------------

function computeUserStats(
  rows: HistoryRow[],
  names: UserNameResolver,
  emails: UserEmailLookup,
  minPlays: number
): WrappedUserStats[] {
  const byUser = new Map<number, HistoryRow[]>();
  for (const r of rows) {
    if (r.user_id == null || !tsOf(r)) continue;
    const id = Number(r.user_id);
    const list = byUser.get(id);
    if (list) list.push(r);
    else byUser.set(id, [r]);
  }

  const totalPlays = rows.length;
  const eligible = [...byUser.entries()].filter(([, rs]) => rs.length >= minPlays);
  const playCounts = eligible.map(([, rs]) => rs.length);

  return eligible
    .map(([userId, rs]) => {
      const byMonth = new Array(12).fill(0) as number[];
      const byHour = new Array(24).fill(0) as number[];
      const days = new Map<string, { plays: number; seconds: number }>();
      // show|||day -> episode count, for the biggest single-day binge
      const bingeByDay = new Map<string, { title: string; date: string; episodes: number }>();

      let seconds = 0;
      let earliest: HistoryRow | undefined;
      let earliestTs = 0;

      for (const r of rs) {
        const ts = tsOf(r);
        const d = new Date(ts * 1000);
        const sec = Math.max(0, Number(r.duration) || 0);
        seconds += sec;
        byMonth[d.getMonth()] += 1;
        byHour[d.getHours()] += 1;

        const key = isoDate(d);
        const day = days.get(key) ?? { plays: 0, seconds: 0 };
        day.plays += 1;
        day.seconds += sec;
        days.set(key, day);

        if (!earliestTs || ts < earliestTs) {
          earliestTs = ts;
          earliest = r;
        }

        if (r.media_type === 'episode') {
          const show = (r.grandparent_title || '').trim();
          if (show) {
            const bk = `${show}|||${key}`;
            const b = bingeByDay.get(bk) ?? { title: show, date: key, episodes: 0 };
            b.episodes += 1;
            bingeByDay.set(bk, b);
          }
        }
      }

      const longest = [...days.entries()].sort((a, b) => b[1].seconds - a[1].seconds)[0];
      const binge = [...bingeByDay.values()].sort((a, b) => b.episodes - a.episodes)[0];
      const peakHour = peakHourOf(byHour);

      return {
        userId,
        name: historyUserName(rs[0], names),
        email: emails.get(userId),
        plays: rs.length,
        seconds,
        watched: formatWatched(seconds),
        // Ties share a rank: two viewers on 200 plays are both 1st, next is 3rd.
        rank: 1 + playCounts.filter((n) => n > rs.length).length,
        activeViewers: eligible.length,
        sharePct: totalPlays ? Math.round((rs.length / totalPlays) * 100) : 0,
        daysActive: days.size,
        topShows: topTitles(rs, 'episode', TOP_N_USER),
        topMovies: topTitles(rs, 'movie', TOP_N_USER),
        distinctShows: new Set(
          rs.filter((r) => r.media_type === 'episode').map((r) => (r.grandparent_title || '').trim()).filter(Boolean)
        ).size,
        distinctMovies: new Set(
          rs.filter((r) => r.media_type === 'movie').map((r) => (r.title || r.full_title || '').trim()).filter(Boolean)
        ).size,
        byMonth,
        byHour,
        peakMonth: peakMonthOf(byMonth),
        peakHour,
        persona: peakHour ? personaFor(peakHour.hour) : undefined,
        longestDay: longest
          ? { date: longest[0], plays: longest[1].plays, seconds: longest[1].seconds, watched: formatWatched(longest[1].seconds) }
          : undefined,
        // One episode is not a binge; require a real run before naming it.
        biggestBinge: binge && binge.episodes >= 3 ? binge : undefined,
        longestStreak: longestStreakOf([...days.keys()]),
        funComparison: funComparisonFor(seconds),
        firstPlay: earliest
          ? { title: displayTitle(earliest), at: new Date(earliestTs * 1000).toISOString() }
          : undefined
      } satisfies WrappedUserStats;
    })
    .sort((a, b) => b.plays - a.plays);
}

/**
 * Longest run of consecutive calendar days with a play. Reported only from
 * three days up — a "streak" of one is just a day.
 */
function longestStreakOf(isoDays: string[]): { days: number; start: string; end: string } | undefined {
  if (isoDays.length === 0) return undefined;
  const sorted = [...isoDays].sort();
  const dayMs = 86400_000;

  let bestLen = 0;
  let bestStart = sorted[0];
  let bestEnd = sorted[0];
  let runLen = 1;
  let runStart = sorted[0];

  for (let i = 1; i < sorted.length; i += 1) {
    const prev = Date.parse(`${sorted[i - 1]}T00:00:00Z`);
    const cur = Date.parse(`${sorted[i]}T00:00:00Z`);
    if (cur - prev === dayMs) {
      runLen += 1;
    } else {
      runLen = 1;
      runStart = sorted[i];
    }
    if (runLen > bestLen) {
      bestLen = runLen;
      bestStart = runStart;
      bestEnd = sorted[i];
    }
  }

  // bestLen stays 0 when no two days were adjacent; a single day isn't a streak.
  if (bestLen < 3) return undefined;
  return { days: bestLen, start: bestStart, end: bestEnd };
}

/**
 * An absurd but true comparison for a pile of watch time.
 *
 * The yardstick is chosen by magnitude rather than taken in order, so a heavy
 * viewer and a light one don't both get told how many Lord of the Rings
 * marathons they managed. A count between 3 and 60 is the sweet spot: big
 * enough to be funny, small enough to picture.
 */
function funComparisonFor(seconds: number): string | undefined {
  const hours = seconds / 3600;
  if (hours < 3) return undefined;

  // Largest first; the first one landing in the pleasing range wins.
  const yardsticks: { hours: number; unit: string; units: string }[] = [
    { hours: 195.3, unit: 'the whole Apollo 11 mission, launch to splashdown', units: 'Apollo 11 missions, launch to splashdown' },
    { hours: 48.5, unit: 'all of Breaking Bad', units: 'run-throughs of all of Breaking Bad' },
    { hours: 11.4, unit: 'the extended Lord of the Rings trilogy', units: 'trips through the extended Lord of the Rings trilogy' },
    { hours: 8, unit: 'a flight from London to New York', units: 'flights from London to New York' },
    { hours: 2, unit: 'a feature film', units: 'feature films' }
  ];

  const say = (n: number, y: { unit: string; units: string }) =>
    n === 1 ? y.unit : `${n.toLocaleString()} ${y.units}`;

  for (const y of yardsticks) {
    const n = Math.round(hours / y.hours);
    if (n >= 3 && n <= 60) return say(n, y);
  }

  // Nothing landed in range: either enormous or barely there. Fall back to the
  // bluntest honest framing.
  const days = hours / 24;
  if (days >= 1) return `${days.toFixed(days < 10 ? 1 : 0)} days straight without sleeping`;
  return undefined;
}

// --- Shared helpers ----------------------------------------------------------

type UserNameResolver = (userId?: number, fallback?: string) => string;
/** Plex user id -> lowercased account email, where Tautulli has one. */
type UserEmailLookup = Map<number, string>;

/**
 * Prefer the curated name on the matching `recipients` row (joined to Plex by
 * email, the same key the recipient importer uses), so a Wrapped greets people
 * the way the newsletter already does rather than by raw Plex username.
 */
async function buildUserNameResolver(
  tautulli: TautulliClient
): Promise<{ names: UserNameResolver; emails: UserEmailLookup; failed: boolean }> {
  const byId = new Map<number, string>();
  const emails: UserEmailLookup = new Map();
  let failed = false;
  try {
    const users = await tautulli.getUsers();
    const nameByEmail = new Map<string, string>();
    for (const rec of listRecipients()) {
      const email = (rec.email || '').trim().toLowerCase();
      const name = (rec.name || '').trim();
      if (email && name) nameByEmail.set(email, name);
    }
    for (const u of users) {
      if (u.user_id == null) continue;
      const email = (u.email || '').trim().toLowerCase();
      const name = ((email && nameByEmail.get(email)) || u.friendly_name || u.username || '').trim();
      if (name) byId.set(Number(u.user_id), name);
      if (email) emails.set(Number(u.user_id), email);
    }
  } catch (err) {
    // Recorded on the snapshot, not just logged: without it a snapshot built
    // during a Tautulli outage is indistinguishable from one where nobody has
    // an email on file.
    failed = true;
    console.warn('Wrapped: failed to map Plex users to recipients:', err);
  }
  const names: UserNameResolver = (userId, fallback) =>
    (userId == null ? undefined : byId.get(Number(userId)))?.trim() ||
    (fallback || '').trim() ||
    (userId != null ? `User ${userId}` : 'Someone');
  return { names, emails, failed };
}

function historyUserName(r: HistoryRow, names: UserNameResolver): string {
  return names(r.user_id, r.friendly_name || r.user);
}

/** Episodes and tracks count toward their show or artist, never the episode. */
function displayTitle(r: HistoryRow): string {
  const t =
    r.media_type === 'episode' || r.media_type === 'track'
      ? r.grandparent_title
      : r.title;
  return (t || r.full_title || '').trim();
}

function topTitles(rows: HistoryRow[], mediaType: string, limit: number): WrappedTitleCount[] {
  const acc = new Map<string, { plays: number; seconds: number }>();
  for (const r of rows) {
    if (r.media_type !== mediaType) continue;
    const title = displayTitle(r);
    if (!title) continue;
    const e = acc.get(title) ?? { plays: 0, seconds: 0 };
    e.plays += 1;
    e.seconds += Math.max(0, Number(r.duration) || 0);
    acc.set(title, e);
  }
  return [...acc.entries()]
    .map(([title, e]) => ({ title, plays: e.plays, seconds: e.seconds, watched: formatWatched(e.seconds) }))
    .sort((a, b) => b.plays - a.plays || b.seconds - a.seconds)
    .slice(0, limit);
}

/** Index of the fullest bucket, or -1 when nothing was played at all. */
function peakIndex(buckets: number[]): number {
  let best = 0;
  let idx = -1;
  buckets.forEach((n, i) => {
    if (n > best) {
      best = n;
      idx = i;
    }
  });
  return idx;
}

function peakMonthOf(byMonth: number[]): { month: number; plays: number } | undefined {
  const i = peakIndex(byMonth);
  return i < 0 ? undefined : { month: i, plays: byMonth[i] };
}

function peakHourOf(byHour: number[]): { hour: number; plays: number } | undefined {
  const i = peakIndex(byHour);
  return i < 0 ? undefined : { hour: i, plays: byHour[i] };
}

/** A label for when someone watches, used as the Wrapped "listener personality". */
function personaFor(hour: number): string {
  if (hour >= 0 && hour < 5) return 'Night Owl';
  if (hour < 9) return 'Early Bird';
  if (hour < 12) return 'Morning Viewer';
  if (hour < 17) return 'Daylight Streamer';
  if (hour < 20) return 'Dinner & a Show';
  if (hour < 23) return 'Prime Timer';
  return 'Last Call';
}

/** Year-scale durations want hours, not "4d 7h" — nobody thinks in watch-days. */
function formatWatched(totalSec: number): string {
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  if (h >= 1) return m ? `${h}h ${m}m` : `${h}h`;
  return `${Math.max(m, 1)}m`;
}

function tsOf(r: HistoryRow): number {
  return Number(r.date || r.started || 0);
}

function isoDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
