export interface Settings {
  // Tautulli
  tautulli_url: string;
  tautulli_api_key: string;

  // SMTP
  smtp_host: string;
  smtp_port: number;
  smtp_secure: number; // 0/1
  smtp_user: string;
  smtp_pass: string;
  smtp_from_name: string;
  smtp_from_email: string;

  // Branding
  brand_name: string;
  brand_accent: string;       // hex color like #e5a00d (Plex orange-ish)
  brand_logo_path: string;    // relative path under DATA_DIR/uploads, or ""
  brand_header_html: string;  // optional html shown under the logo
  brand_footer_html: string;  // optional html shown at the bottom

  // Personalization — a per-recipient greeting line rendered in the header.
  // greeting_text supports {{first_name}} / {{name}} placeholders.
  greeting_enabled: number;   // 0/1
  greeting_text: string;

  // Request CTA — a "Request a movie or show" button (Overseerr / Jellyseerr).
  request_enabled: number;    // 0/1
  request_url: string;
  request_label: string;

  // Drag-to-reorder: JSON array of section keys controlling render order of the
  // newsletter's body sections. Unknown/missing keys fall back to defaults.
  section_order: string;

  // "Server Wrapped" awards (Night Owl, Biggest Binger, etc.) from watch history.
  enable_superlatives: number;
  /** How many awards the Server Wrapped section shows. */
  superlative_count: number;
  /**
   * Let the model choose which awards run and what to call them. Winners and
   * numbers stay code-computed either way — this only moves selection, emoji
   * and title from fixed code to the model.
   */
  ai_curate_awards: number; // 0/1
  /**
   * Let the model write each viewer's Wrapped headline and blurb. Runs once per
   * snapshot for everyone in a single request, never on a page load.
   */
  ai_wrapped_copy: number; // 0/1

  // Homelab "flex bar" — library counts, storage, items added, uptime badge.
  enable_flex_bar: number;     // 0/1
  uptime_enabled: number;      // 0/1
  uptime_kuma_url: string;     // base URL of an Uptime Kuma instance
  uptime_kuma_slug: string;    // status-page slug to read uptime from

  // Seasonal auto-theming — overrides the accent + adds an emoji around holidays.
  seasonal_theme_enabled: number; // 0/1

  // Absurd unit conversions — a playful caption under the watch-time stats.
  enable_fun_stats: number;    // 0/1
  /**
   * A personal card per recipient — their plays, watch time and rank. Matched
   * to Plex by email; recipients with no Plex account don't get the section.
   */
  enable_your_week: number;    // 0/1

  // AI-written copy. The model only rephrases already-computed facts — it
  // rewrites award captions and (optionally) the intro, and never sees raw
  // watch history. Any failure falls back to the templated wording.
  enable_ai_captions: number;  // 0/1
  /** Also generate the masthead headline and a short opener for the header. */
  ai_write_intro: number;      // 0/1
  /** 'openai' (any OpenAI-compatible endpoint), 'anthropic', or 'ollama'. */
  ai_provider: string;
  /** Endpoint base. Blank uses the provider default. */
  ai_base_url: string;
  ai_model: string;
  ai_api_key: string;
  /** Free-text tone direction appended to the prompt. */
  ai_extra_instructions: string;
  ai_timeout_ms: number;
  /** Ollama only — how long to keep the model resident after generating. */
  ai_ollama_keep_alive: string;
  /**
   * OpenAI-compatible only. Reasoning models bill their thinking against the
   * completion budget, and rephrasing pre-computed facts needs none of it —
   * so this defaults to `none`. Blank omits the parameter entirely; endpoints
   * that reject it have it dropped automatically on the first call.
   */
  ai_reasoning_effort: string;
  /** Write the subject line and inbox preview text from the edition's contents. */
  ai_write_subject: number;   // 0/1
  /**
   * Rewrite the recently-added blurbs. The model compresses the synopsis Plex
   * already gave us — it is never asked to describe a title from its own
   * knowledge, which is where it would start inventing plot.
   */
  ai_rewrite_summaries: number; // 0/1
  /**
   * Let the model choose which new movie gets the Spotlight card and write a
   * one-line pitch for it, from the synopsis only. Off, the newest movie leads.
   */
  ai_spotlight: number; // 0/1
  /**
   * Let the model invent the watch-time comparison under the stats. It picks
   * the comparison and the unit; the count itself is computed in code.
   */
  ai_fun_stat: number; // 0/1

  // Spend guards. Caps are enforced against rolling windows before a request is
  // sent; hitting one falls back to the templated wording, same as any failure.
  /** Max billed calls in any rolling 24h. 0 disables the cap. */
  ai_daily_call_cap: number;
  /** Max prompt+completion tokens in any rolling 30 days. 0 disables the cap. */
  ai_monthly_token_cap: number;
  /** Per-request output ceiling handed to the provider. */
  ai_max_output_tokens: number;
  /** Reuse an identical response for this many minutes. 0 disables the cache. */
  ai_cache_ttl_min: number;

  // Content
  recently_added_count: number;
  include_movies: number;
  include_tv: number;
  include_music: number;
  show_summaries: number;

  enable_top_watched: number;
  enable_top_users: number;
  enable_stats: number;
  stats_window_days: number;

  // Scheduling
  schedule_cron: string;      // e.g. "0 9 * * 0" for Sundays 9am
  schedule_enabled: number;
  newsletter_subject: string; // can include {{date}}

  // Delivery
  public_url: string;         // base URL the app is reachable at — used to build unsubscribe links

  // Image hosting (Cloudinary). When enabled, posters are uploaded to Cloudinary
  // once and embedded as plain <img src="https://…"> URLs instead of CID
  // attachments — so the email no longer ships ~30 inline files.
  cloudinary_enabled: number; // 0/1
  cloudinary_cloud_name: string;
  cloudinary_api_key: string;
  cloudinary_api_secret: string;
  cloudinary_folder: string;  // namespacing inside the cloud, e.g. "pivo"

  // Radarr / Sonarr — drives the "Coming Soon" section
  radarr_enabled: number; // 0/1
  radarr_url: string;
  radarr_api_key: string;
  sonarr_enabled: number; // 0/1
  sonarr_url: string;
  sonarr_api_key: string;
  upcoming_window_days: number;
  /** Master switch for the Coming Soon section. */
  enable_upcoming: number; // 0/1
  /** When 1, the Recently Added sections are hidden whenever Coming Soon has anything to show. */
  upcoming_replaces_recent: number; // 0/1
}

export interface Recipient {
  id: number;
  email: string;
  name: string;
  active: number;
  unsubscribe_token: string;
  created_at: string;
}

export interface SendLog {
  id: number;
  sent_at: string;
  recipient_count: number;
  status: 'success' | 'partial' | 'failed';
  message: string;
  duration_ms: number;
  kind: 'newsletter' | 'broadcast' | 'wrapped';
  subject: string;
}

export interface RecentlyAddedItem {
  rating_key: string;
  parent_rating_key?: string;
  grandparent_rating_key?: string;
  title: string;
  parent_title?: string;
  grandparent_title?: string;
  year?: string;
  summary?: string;
  thumb?: string;
  parent_thumb?: string;
  grandparent_thumb?: string;
  art?: string;
  media_type: string; // "movie" | "show" | "season" | "episode" | "album" | "track"
  library_name?: string;
  added_at?: string;
  originally_available_at?: string;
  content_rating?: string;
  rating?: string;
  audience_rating?: string;
  duration?: string;
  video_resolution?: string;
}

export interface HomeStatRow {
  title?: string;
  rating_key?: string;
  thumb?: string;
  art?: string;
  user?: string;
  user_id?: number;
  user_thumb?: string;
  total_plays?: number;
  total_duration?: number;
  last_play?: number;
}

export interface HomeStat {
  stat_id: string;     // e.g. "top_movies", "top_tv", "top_users"
  stat_title?: string;
  rows: HomeStatRow[];
}

export interface HistoryRow {
  date?: number;
  started?: number;
  stopped?: number;
  duration?: number; // seconds actually watched
  user_id?: number;
  user?: string;
  friendly_name?: string;
  full_title?: string;
  title?: string;
  grandparent_title?: string;
  grandparent_rating_key?: string;
  rating_key?: string;
  media_type?: string;
  year?: string | number;
  watched_status?: number;
}

export interface UsersTableRow {
  user_id: number;
  user?: string;
  friendly_name?: string;
  last_seen?: number | null; // epoch seconds, or null if never
  plays?: number;
  duration?: number;
}

export interface TautulliLibrary {
  section_id: string | number;
  section_name?: string;
  section_type?: string; // "movie" | "show" | "artist" | "photo"
  count?: number | string;
  parent_count?: number | string;
  child_count?: number | string;
}

export interface TautulliUser {
  user_id: number;
  username: string;
  friendly_name?: string;
  email?: string | null;
  thumb?: string;
  is_active?: number;
  is_admin?: number;
  is_home_user?: number;
  is_restricted?: number;
}

export interface ComposedNewsletter {
  subject: string;
  html: string;
  text: string;
  /**
   * Inline CID attachments. When Cloudinary is enabled, posters are hosted there
   * and this array typically just holds the brand logo (or is empty).
   */
  attachments: { filename: string; cid: string; content: Buffer; contentType: string }[];
  /**
   * Pre-rendered "Your Week" cards keyed by lowercased email, swapped in for
   * the template's marker at send time. A recipient with no entry has no Plex
   * account, and gets no section. `sample` is what the admin preview shows.
   */
  personal?: { byEmail: Record<string, { html: string; text: string }>; sample?: { html: string; text: string } };
}

// --- Year-end "Wrapped" ------------------------------------------------------
// A Wrapped snapshot is computed once and frozen in the database. The email and
// the web page both render from the stored payload, so they can never disagree,
// a Tautulli outage in January can't break a link sent in December, and the
// numbers a viewer screenshots stay true however often they reload.

/** A title and how many plays it drew — the unit most Wrapped lists are made of. */
export interface WrappedTitleCount {
  title: string;
  plays: number;
  /** Seconds watched across those plays. */
  seconds: number;
  watched: string;
}

/** One viewer's year. Keyed by Plex user id; matched to a recipient by email. */
export interface WrappedUserStats {
  userId: number;
  name: string;
  /**
   * Lowercased Plex account email, when Tautulli knows one. Stored on the
   * snapshot so the email edition and the web page can both find a viewer
   * without a live Tautulli call — and so a Zero Trust identity can be matched
   * straight to a Wrapped later.
   */
  email?: string;

  plays: number;
  seconds: number;
  /** Human-sized total, e.g. "128h 40m". */
  watched: string;

  /** 1-based, by plays. Ties share a rank. */
  rank: number;
  activeViewers: number;
  /** This viewer's share of all plays on the server, 0-100. */
  sharePct: number;
  /** Distinct calendar days with at least one play. */
  daysActive: number;

  topShows: WrappedTitleCount[];
  topMovies: WrappedTitleCount[];
  /** Distinct shows and movies touched — "you watched 47 different shows". */
  distinctShows: number;
  distinctMovies: number;

  /** Plays per calendar month, Jan..Dec. Always 12 entries. */
  byMonth: number[];
  peakMonth?: { month: number; plays: number };

  /** Plays per hour of day, 0..23. Always 24 entries. */
  byHour: number[];
  peakHour?: { hour: number; plays: number };
  /** A label derived from peakHour — "Night Owl", "Prime Timer", etc. */
  persona?: string;

  /** The single heaviest day of their year. */
  longestDay?: { date: string; plays: number; seconds: number; watched: string };
  /** Most episodes of one show inside a single day. */
  biggestBinge?: { title: string; episodes: number; date: string };
  /** What they opened the year with. */
  firstPlay?: { title: string; at: string };

  /** Longest run of consecutive calendar days with at least one play. */
  longestStreak?: { days: number; start: string; end: string };

  /**
   * A code-computed absurd comparison for the watch time ("37 times through
   * the Lord of the Rings trilogy"). Deterministic, so it can't drift.
   */
  funComparison?: string;

  /**
   * Written once when the snapshot is built, never per page load. Both are
   * optional: AI copy is off by default, and any failure leaves the page
   * reading exactly as it does without it.
   */
  discoveries?: { title: string; firstDate: string; breakoutDate: string; viewers: number }[];
  badges?: string[];
  aiHeadline?: string;
  aiBlurb?: string;
}

/** The server's year, shared by everyone. */
export interface WrappedServerStats {
  awards?: { title: string; winners: string[]; detail: string }[];
  plays: number;
  seconds: number;
  watched: string;
  activeViewers: number;

  topShows: WrappedTitleCount[];
  topMovies: WrappedTitleCount[];
  topUsers: { userId: number; name: string; plays: number; seconds: number; watched: string }[];

  byMonth: number[];
  byHour: number[];
  peakMonth?: { month: number; plays: number };
  busiestDay?: { date: string; plays: number; seconds: number; watched: string };

  /** One line about everyone's year, written when the snapshot is built. */
  aiLine?: string;
}

/**
 * A frozen year. `grouping` records which way plays were counted, because
 * Tautulli's grouped and ungrouped totals differ by a lot and a Wrapped that
 * silently switched between them would look like the numbers changed.
 */
export interface WrappedSnapshot {
  /**
   * True when Tautulli's user lookup failed while this snapshot was built.
   * Viewer emails come from that call, so the snapshot still has correct
   * numbers but nothing to match recipients against — which otherwise looks
   * like a mysteriously empty personalisation rather than an outage.
   */
  userLookupFailed?: boolean;
  year: number;
  generatedAt: string;
  grouping: 'grouped' | 'ungrouped';
  /** Inclusive ISO dates actually covered, which may start after Jan 1 on a
   *  server whose history doesn't reach back that far. */
  rangeStart: string;
  rangeEnd: string;
  /** True when history begins after Jan 1 — the year is partial, say so. */
  partial: boolean;
  server: WrappedServerStats;
  users: WrappedUserStats[];
}
