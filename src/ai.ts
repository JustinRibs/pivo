import crypto from 'node:crypto';
import { request } from 'undici';
import type { Settings, WrappedSnapshot } from './types.js';
import type { Superlative } from './email/template.js';
import { getAiUsageSummary, lookupAiCache, recordAiUsage, saveAiCache } from './db.js';

/**
 * AI-written copy for the newsletter.
 *
 * The model is only ever a *writer*, never a source of facts. Every number,
 * name and title it sees has already been computed from Tautulli by
 * `computeSuperlatives` / the stats pipeline; the model's job is to phrase
 * them. It never touches raw watch history, and its output is length-clamped
 * and merged back by award title, so a bad response degrades to the original
 * templated wording rather than corrupting the email.
 *
 * Cost is bounded from three directions: prompt inputs are clamped so a large
 * library can't inflate a request, identical requests are served from
 * `ai_cache` (the preview recomposes on every page load), and rolling
 * call/token caps are checked before anything is sent. A capped call is
 * indistinguishable from a failed one — you get the templated wording.
 */

/**
 * Supported backends. `openai` speaks the OpenAI `/chat/completions` shape,
 * which covers OpenAI, OpenRouter, Groq, Together, DeepSeek, Mistral, vLLM,
 * LM Studio, llama.cpp's server, and Ollama's own `/v1` compatibility layer —
 * so most providers need no code, just a base URL.
 */
export type AiProvider = 'openai' | 'anthropic' | 'ollama';

/** Computed, already-correct facts about the period, handed to the model as context. */
export interface AiContext {
  windowDays: number;
  totalPlays?: number;
  /** Pre-formatted, e.g. "2 days 3 hrs". */
  totalDuration?: string;
  /**
   * Counts for the categories this newsletter actually covers. A category the
   * owner has switched off is `undefined` rather than `0` — telling the model
   * "0 albums" invites it to write about the absence of a section that does
   * not exist on this server.
   */
  newMovies?: number;
  newShows?: number;
  newMusic?: number;
  /**
   * Exact watch time in hours, for the fun stat. Only set when the AI fun stat
   * is on — the model never sees it as text to repeat, only as context, and
   * the number in the caption is computed from it in code.
   */
  watchHours?: number;
  /** Runtimes of this edition's new movies, keyed like `AiSummaryItem.id`. */
  runtimes?: { id: string; title: string; minutes: number }[];
}

/**
 * A recently-added item whose Plex synopsis we want compressed. `summary` is
 * the studio blurb — the model rewrites *this text*, it is never asked what the
 * title is about.
 */
export interface AiSummaryItem {
  /** Short stable handle (`m1`, `a2`) used to match the rewrite back. */
  id: string;
  kind: 'movie' | 'album';
  title: string;
  year?: string;
  summary: string;
}

/**
 * An award the code has already decided is true. `name` and `detail` are facts
 * and stay fixed; `emoji` and `title` are presentation and the model may
 * replace them. `note` explains the metric so a renamed award still means
 * something — it is prompt-only and never rendered.
 */
export interface AwardCandidate extends Superlative {
  id: string;
  note: string;
}

export interface AiPolish {
  /** Masthead headline, when `ai_write_intro` is on. */
  headline?: string;
  /** Short opener for the header, when `ai_write_intro` is on. */
  intro?: string;
  /**
   * The new movie the model chose to feature, by `AiSummaryItem.id`, with a
   * one-line pitch drawn from its synopsis. Only set when `ai_spotlight` is on
   * and the id is one we offered.
   */
  spotlight?: { id: string; reason: string };
  /**
   * Watch-time comparison caption, with the count already computed in code.
   * Only set when `ai_fun_stat` is on and the response produced a sane number.
   */
  funStat?: string;
  /** Email subject line, when `ai_write_subject` is on. */
  subject?: string;
  /** Inbox preview text shown next to the subject, when `ai_write_subject` is on. */
  preheader?: string;
  /** Awards with rewritten `detail` strings — or the originals, on any failure. */
  awards: Superlative[];
  /** Rewritten blurbs keyed by `AiSummaryItem.id`. Missing ids keep their original. */
  summaries: Record<string, string>;
}

/** Caption/intro ceilings. Anything longer is dropped in favour of the original. */
const MAX_DETAIL = 140;
const MAX_INTRO = 420;
/** Set in a large serif across the masthead — two lines at most. */
const MAX_HEADLINE = 60;
const MAX_SPOTLIGHT_REASON = 160;
const MAX_FUN_STAT = 140;
/** The model's own unit (a flight, a lap) must be a plausible length of time. */
const FUN_UNIT_MIN_HOURS = 0.01;
const FUN_UNIT_MAX_HOURS = 24 * 365 * 10;
/** Long subjects get truncated by the client anyway; keep it inbox-safe. */
const MAX_SUBJECT = 78;
const MAX_PREHEADER = 140;
/** Matches `shortSummary`'s ceiling in the template, so a rewrite renders whole. */
const MAX_SUMMARY = 110;

/**
 * Input clamps. These bound what we *send*, which the provider bills for just
 * as it bills output. `computeSuperlatives` is free to grow the award list and
 * the tone direction is a free-form textarea, so neither can be trusted to
 * stay small on its own.
 */
const MAX_AWARDS = 12;
/** The bench can be larger than a lineup — candidates are one compact line each. */
const MAX_CANDIDATES = 20;
/** Award titles sit on one line next to an emoji. */
const MAX_AWARD_TITLE = 34;
const MAX_EXTRA_INSTRUCTIONS = 600;
/** Blurb rewriting is the one feature that meaningfully grows the prompt. */
const MAX_SUMMARY_ITEMS = 12;
const MAX_SUMMARY_INPUT = 300;

/** Output ceiling when `ai_max_output_tokens` is unset or nonsensical. */
const DEFAULT_MAX_OUTPUT_TOKENS = 700;

/**
 * Circuit breaker. Failures deliberately don't count against the spend caps —
 * a 500 or a refused connection costs nothing, and shouldn't burn budget on
 * top of being broken. But a *timeout* is different: the provider may well have
 * generated (and billed) the response we gave up waiting for. So after this
 * many failures in an hour we stop trying until the hour rolls off, which also
 * spares a misconfigured endpoint from being hammered on every compose.
 */
const ERROR_BREAKER_THRESHOLD = 5;

/** Which code path asked for the copy — recorded so preview spend is visible. */
export type AiCallSource = 'send' | 'preview' | 'test';

interface TokenUsage {
  prompt: number;
  completion: number;
}

interface ChatResult {
  text: string;
  usage: TokenUsage;
}

/** Rough fallback when a provider doesn't report usage. Deliberately pessimistic. */
function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

const DEFAULT_BASE_URLS: Record<AiProvider, string> = {
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com',
  ollama: 'http://127.0.0.1:11434'
};

const SYSTEM_PROMPT = `You write short, playful copy for a self-hosted Plex server's weekly email newsletter, sent by its owner to friends and family.

Hard rules:
- Every number, name, and title in the input is already correct. Reuse them exactly as given. Never invent or alter a number, person, show, or movie, and never add facts you were not given.
- Only ever write about the categories present in the facts. If a kind of media is not listed, this server does not use it — do not mention it, not even to note that there was none.
- Warm and teasing, never mean. These are the owner's friends — gentle ribbing only.
- Plain text only. No emoji, no markdown, no HTML, no quotation marks around the whole line.
- Vary the sentence shapes. Do not start every caption the same way.
- When you are naming awards, name them properly. Invent the category, do not fall back on generic labels, and let the name be as specific and strange as what actually happened. A name that could apply to any week is a wasted one.
- When writing a headline, make it about something specific in the facts — a title, a winner, a number. Sentence case, no trailing period, no colon-subtitle.
- When rewriting a synopsis or pitching a spotlight pick, work only from the synopsis text you were given. Do not use anything you happen to know about the title, and do not add plot, cast, or opinion that is not in that text. If a synopsis is too thin to compress, return it close to as-is rather than filling the gap.

Respond with JSON only, no prose before or after.`;

/**
 * Rewrite award captions (and optionally write an intro) via the configured
 * provider. Never throws — every failure path returns the untouched awards, so
 * callers can use the result unconditionally.
 */
export async function polishNewsletter(
  settings: Settings,
  awards: Superlative[],
  ctx: AiContext,
  opts: {
    source?: AiCallSource;
    items?: AiSummaryItem[];
    /** Full bench of true awards, for the model to choose from when curating. */
    candidates?: AwardCandidate[];
    /** How many awards the newsletter should end up showing. */
    awardLimit?: number;
  } = {}
): Promise<AiPolish> {
  const nothing: AiPolish = { awards, summaries: {} };
  if (!settings.enable_ai_captions) return nothing;
  if (!settings.ai_model) {
    console.warn('AI copy is enabled but ai_model is empty — skipping.');
    return nothing;
  }

  const wantIntro = !!settings.ai_write_intro;
  const wantSubject = !!settings.ai_write_subject;
  // The spotlight is chosen among movies only — it's the poster at the top of
  // New Movies — and needs at least two to be a choice worth a model's opinion.
  const spotlightPool = settings.ai_spotlight ? (opts.items ?? []).filter((i) => i.kind === 'movie') : [];
  const wantSpotlight = spotlightPool.length >= 2;
  const wantFunStat = !!settings.ai_fun_stat && (ctx.watchHours ?? 0) > 0;

  // Curating means the model sees the whole bench and picks the lineup; without
  // it, it only sees the lineup code already picked and just rewords captions.
  const bench = opts.candidates ?? [];
  const curating = !!settings.ai_curate_awards && bench.length > 0;
  const awardLimit = Math.max(1, Math.round(opts.awardLimit ?? awards.length ?? 1));
  const described = curating ? bench.slice(0, MAX_CANDIDATES) : awards.slice(0, MAX_AWARDS);
  const items = settings.ai_rewrite_summaries ? (opts.items ?? []).slice(0, MAX_SUMMARY_ITEMS) : [];
  // The spotlight needs synopses even when blurb rewriting is off, so the
  // movie items ride along in the prompt either way.
  const promptItems = items.length > 0 ? items : wantSpotlight ? spotlightPool.slice(0, MAX_SUMMARY_ITEMS) : [];
  if (described.length === 0 && promptItems.length === 0 && !wantIntro && !wantSubject && !wantFunStat) return nothing;

  const source = opts.source ?? 'send';
  const provider = providerOf(settings);
  const model = settings.ai_model;
  const maxOutputTokens = outputCeiling(settings);
  const user = buildUserPrompt(settings, described, ctx, {
    wantIntro,
    wantSubject,
    wantSpotlight,
    wantFunStat,
    items: promptItems,
    rewriteSummaries: items.length > 0,
    curating,
    awardLimit
  });
  const hash = requestHash(settings, provider, SYSTEM_PROMPT, user, maxOutputTokens);

  let raw: string;
  const cached = lookupAiCache(hash, Number(settings.ai_cache_ttl_min) || 0);
  if (cached !== undefined) {
    recordAiUsage({ source, provider, model, prompt_tokens: 0, completion_tokens: 0, status: 'cache' });
    raw = cached;
  } else {
    const denial = checkSpendCaps(settings);
    if (denial) {
      console.warn(`AI copy skipped — ${denial}. Keeping original wording.`);
      recordAiUsage({ source, provider, model, prompt_tokens: 0, completion_tokens: 0, status: 'blocked' });
      return nothing;
    }

    let result: ChatResult;
    try {
      result = await chat(settings, SYSTEM_PROMPT, user, maxOutputTokens);
    } catch (err) {
      // Recorded but not billed against the caps — a failed request produced
      // no usable output, and shouldn't burn budget on top of that.
      recordAiUsage({ source, provider, model, prompt_tokens: 0, completion_tokens: 0, status: 'error' });
      console.warn('AI copy failed — keeping original wording:', err);
      return nothing;
    }

    recordAiUsage({
      source,
      provider,
      model,
      prompt_tokens: result.usage.prompt,
      completion_tokens: result.usage.completion,
      status: 'ok'
    });
    saveAiCache(hash, result.text);
    raw = result.text;
  }

  const parsed = parseJsonResponse(raw);
  if (!parsed) {
    console.warn('AI copy: could not parse a JSON object from the response — keeping original wording.');
    return nothing;
  }
  return {
    headline: wantIntro ? cleanHeadline(parsed.headline) : undefined,
    intro: wantIntro ? clean(parsed.intro, MAX_INTRO) : undefined,
    spotlight: wantSpotlight ? mergeSpotlight(promptItems, parsed.spotlight) : undefined,
    funStat: wantFunStat ? buildFunStat(parsed.fun_stat, ctx) : undefined,
    subject: wantSubject ? clean(parsed.subject, MAX_SUBJECT) : undefined,
    preheader: wantSubject ? clean(parsed.preheader, MAX_PREHEADER) : undefined,
    awards: mergeAwards(described, awards, parsed.awards, { curating, awardLimit }),
    summaries: items.length > 0 ? mergeSummaries(items, parsed.summaries) : {}
  };
}

/** Headlines are display type — a trailing period or wrapping quotes look wrong at 40px. */
function cleanHeadline(value: unknown): string | undefined {
  const s = clean(value, MAX_HEADLINE);
  return s?.replace(/[.\s]+$/, '') || undefined;
}

/**
 * Turn the model's fun-stat answer into a caption. The model supplies the
 * comparison and the length of one unit — either a new movie's id, whose
 * runtime we already know exactly, or a real-world duration in hours — and
 * code does the division. That keeps the one number in the caption computed
 * from Tautulli rather than written by the model, which is the line this
 * module never crosses. Anything implausible falls back to the templated stat.
 */
function buildFunStat(value: unknown, ctx: AiContext): string | undefined {
  if (!value || typeof value !== 'object' || !ctx.watchHours) return undefined;
  const v = value as Record<string, unknown>;
  const template = typeof v.template === 'string' ? v.template.replace(/\s+/g, ' ').trim() : '';
  // Exactly one slot, and no other digits — the computed count is the only number.
  if (template.split('{n}').length !== 2 || /\d/.test(template.replace('{n}', ''))) return undefined;

  let unitHours: number | undefined;
  if (typeof v.movie === 'string') {
    const runtime = ctx.runtimes?.find((r) => r.id === v.movie);
    if (runtime) unitHours = runtime.minutes / 60;
  } else {
    const h = Number(v.unit_hours);
    if (Number.isFinite(h) && h >= FUN_UNIT_MIN_HOURS && h <= FUN_UNIT_MAX_HOURS) unitHours = h;
  }
  if (!unitHours) return undefined;

  const n = ctx.watchHours / unitHours;
  // "0.3 flights" isn't a joke, and six-digit counts mean the unit was nonsense.
  if (n < 1 || n > 100_000) return undefined;
  const count = n >= 10 ? Math.round(n).toLocaleString('en-US') : String(Math.round(n * 10) / 10);
  return clean(template.replace('{n}', count), MAX_FUN_STAT);
}

/** Accept the spotlight only if it names a movie we offered. */
function mergeSpotlight(items: AiSummaryItem[], value: unknown): AiPolish['spotlight'] {
  if (!value || typeof value !== 'object') return undefined;
  const id = (value as any).id;
  const reason = clean((value as any).reason, MAX_SPOTLIGHT_REASON);
  if (typeof id !== 'string' || !reason) return undefined;
  if (!items.some((i) => i.id === id && i.kind === 'movie')) return undefined;
  return { id, reason };
}

/**
 * Pick rewritten blurbs out of the response, keyed by the id we handed over.
 * Unknown ids are dropped and unusable text is skipped, so anything missing
 * simply keeps the original Plex synopsis.
 */
function mergeSummaries(items: AiSummaryItem[], summaries: unknown): Record<string, string> {
  if (!Array.isArray(summaries)) return {};
  const known = new Set(items.map((i) => i.id));
  const out: Record<string, string> = {};
  for (const entry of summaries) {
    if (!entry || typeof entry !== 'object') continue;
    const id = (entry as any).id;
    const text = clean((entry as any).text, MAX_SUMMARY);
    if (typeof id === 'string' && known.has(id) && text) out[id] = text;
  }
  return out;
}

function providerOf(settings: Settings): AiProvider {
  const p = (settings.ai_provider || 'openai') as AiProvider;
  return p === 'anthropic' || p === 'ollama' ? p : 'openai';
}

function outputCeiling(settings: Settings): number {
  const n = Number(settings.ai_max_output_tokens);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_MAX_OUTPUT_TOKENS;
  // 4096 is plenty for a handful of one-line captions; anything more is a typo.
  return Math.min(Math.round(n), 4096);
}

/**
 * Identity of a request for caching purposes. Everything that could change the
 * response goes in — including the base URL, so pointing at a different
 * endpoint doesn't serve you the old provider's answer.
 */
function requestHash(
  settings: Settings,
  provider: AiProvider,
  system: string,
  user: string,
  maxOutputTokens: number
): string {
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify([
        provider,
        baseUrlFor(settings, provider),
        settings.ai_model,
        system,
        user,
        maxOutputTokens,
        (settings.ai_reasoning_effort || '').trim()
      ])
    )
    .digest('hex');
}

/**
 * Returns a human-readable reason when a cap is already met, or null to proceed.
 * Checked immediately before the request so concurrent composes can overshoot by
 * at most one call — acceptable for a single-owner newsletter, and far simpler
 * than holding a lock across a 30-second HTTP request.
 */
function checkSpendCaps(settings: Settings): string | null {
  const callCap = Math.max(0, Math.round(Number(settings.ai_daily_call_cap) || 0));
  const tokenCap = Math.max(0, Math.round(Number(settings.ai_monthly_token_cap) || 0));

  const usage = getAiUsageSummary();
  if (usage.errorsLastHour >= ERROR_BREAKER_THRESHOLD) {
    return `${usage.errorsLastHour} failures in the last hour — backing off until they age out`;
  }
  if (callCap > 0 && usage.callsLast24h >= callCap) {
    return `daily cap reached (${usage.callsLast24h}/${callCap} billed calls in the last 24h)`;
  }
  if (tokenCap > 0 && usage.tokensLast30d >= tokenCap) {
    return `token cap reached (${usage.tokensLast30d.toLocaleString()}/${tokenCap.toLocaleString()} tokens in the last 30 days)`;
  }
  return null;
}

function buildUserPrompt(
  settings: Settings,
  awards: (Superlative & { note?: string })[],
  ctx: AiContext,
  want: {
    wantIntro: boolean;
    wantSubject: boolean;
    wantSpotlight: boolean;
    wantFunStat: boolean;
    items: AiSummaryItem[];
    /** False when items are only present so the model can choose a spotlight. */
    rewriteSummaries: boolean;
    curating: boolean;
    awardLimit: number;
  }
): string {
  const { wantIntro, wantSubject, wantSpotlight, wantFunStat, items, rewriteSummaries, curating, awardLimit } = want;
  const added = [
    ctx.newMovies !== undefined ? `${ctx.newMovies} movie(s)` : '',
    ctx.newShows !== undefined ? `${ctx.newShows} show(s)` : '',
    ctx.newMusic !== undefined ? `${ctx.newMusic} album(s)` : ''
  ].filter(Boolean);

  const facts = [
    `Period: the last ${ctx.windowDays} day(s).`,
    ctx.totalPlays !== undefined ? `Total plays: ${ctx.totalPlays}.` : '',
    ctx.totalDuration ? `Total watch time: ${ctx.totalDuration}.` : '',
    added.length > 0 ? `Newly added: ${added.join(', ')}.` : ''
  ]
    .filter(Boolean)
    .join('\n');

  const awardLines = awards
    .map(
      (a) =>
        `- id=${a.id ?? 'unknown'} | winner: ${a.name} | fact: ${a.detail}` +
        (a.note ? `\n    what it measures: ${a.note}` : '')
    )
    .join('\n');

  const parts = [`Facts for this edition (all already verified):\n${facts}`];

  if (awards.length > 0) {
    if (curating) {
      parts.push(
        `Award candidates. Every one below is true and already computed. ` +
          `Pick the ${awardLimit} that make the best set for THIS week — favour variety and the ones with a genuinely funny or surprising number, and skip the flat ones. ` +
          `Then name each one yourself: invent the award title and pick the emoji. Do not reuse the ids as names. Be specific to what actually happened, and make them different from each other. ` +
          `Return them in the order they should appear.\n\n${awardLines}`
      );
    } else {
      parts.push(
        `Awards to caption. Rewrite ONLY the supporting caption for each; leave the title and emoji alone.\n${awardLines}`
      );
    }
    parts.push(
      `For every award: keep the id exactly as given, keep the winner's name out of the caption (it is displayed separately), and preserve every number from the fact exactly. Caption max ${MAX_DETAIL} characters${curating ? `, title max ${MAX_AWARD_TITLE} characters` : ''}.`
    );
  }

  if (items.length > 0) {
    const itemLines = items
      .map(
        (i) =>
          `${i.id} [${i.kind}] "${i.title}"${i.year ? ` (${i.year})` : ''}\n   synopsis: ${i.summary.slice(0, MAX_SUMMARY_INPUT)}`
      )
      .join('\n');
    parts.push(
      rewriteSummaries
        ? `Newly added items. Compress each synopsis below into one punchy line that makes someone want to press play. ` +
            `Use ONLY what the synopsis says — no plot, cast, rating or trivia from your own knowledge, and no spoilers beyond what is already there. ` +
            `Do not repeat the title in the line (it is displayed above). Max ${MAX_SUMMARY} characters each, and it must be a complete sentence, not a truncation.\n${itemLines}`
        : `Newly added items, for choosing the spotlight only — do not rewrite them.\n${itemLines}`
    );
  }

  const shape: string[] = [];
  if (wantSubject) {
    shape.push(
      `  "subject": "Email subject line for this edition. Name the single most interesting thing in it — a specific title or a standout number from the facts above. No date, no 'Newsletter', no clickbait. Max ${MAX_SUBJECT} characters."`
    );
    shape.push(
      `  "preheader": "The preview line shown next to the subject in an inbox. Complements the subject rather than repeating it. Max ${MAX_PREHEADER} characters."`
    );
  }
  if (wantIntro) {
    shape.push(
      `  "headline": "A magazine-cover headline for this edition, built on its single most interesting fact. Max ${MAX_HEADLINE} characters, sentence case, no trailing period."`
    );
    shape.push(
      `  "intro": "2-3 sentences opening the newsletter, summarising the period using only the facts above. Max ${MAX_INTRO} characters."`
    );
  }
  if (awards.length > 0) {
    shape.push(
      curating
        ? `  "awards": [{ "id": "<exact id from the candidate list>", "emoji": "<one emoji>", "title": "<your award name>", "detail": "<caption>" }]  // exactly ${awardLimit}, best first`
        : `  "awards": [{ "id": "<exact id from the list>", "detail": "<rewritten caption>" }]`
    );
  }
  if (wantSpotlight) {
    shape.push(
      `  "spotlight": { "id": "<exact id of one [movie] item>", "reason": "One sentence on why this is the one to watch first, drawn only from its synopsis. Do not name the title. Max ${MAX_SPOTLIGHT_REASON} characters." }`
    );
  }
  if (wantFunStat) {
    const runtimeLines = (ctx.runtimes ?? []).map((r) => `${r.id} "${r.title}" runs ${r.minutes} min`).join('; ');
    parts.push(
      `Fun stat. Write one playful comparison for the total watch time — what else everyone could have done with it. ` +
        `Do NOT do any arithmetic and do NOT write the count: put the literal placeholder {n} where the number goes, and code fills it in. ` +
        (runtimeLines
          ? `Prefer measuring in one of this week's new movies (${runtimeLines}) by giving its id as "movie". `
          : '') +
        `Otherwise pick a real-world activity and give the length of ONE of it in hours as "unit_hours" (a flight, a marathon, a trip around something). ` +
        `The template must contain no digits other than {n}, read naturally for any count of 1 or more, and be max ${MAX_FUN_STAT - 10} characters. Avoid the obvious ones (the ISS, Titanic, Lord of the Rings).`
    );
    shape.push(
      `  "fun_stat": { "template": "<clause with {n}>", ${runtimeLines ? `"movie": "<movie id>" OR ` : ''}"unit_hours": <hours in one unit> }`
    );
  }
  if (items.length > 0 && rewriteSummaries) {
    shape.push(`  "summaries": [{ "id": "<exact id from the item list>", "text": "<rewritten line>" }]`);
  }
  parts.push(`Respond with exactly this JSON shape:\n{\n${shape.join(',\n')}\n}`);

  const extra = (settings.ai_extra_instructions || '').trim().slice(0, MAX_EXTRA_INSTRUCTIONS);
  if (extra) parts.push(`Additional style direction from the server owner:\n${extra}`);

  return parts.join('\n\n');
}

/** Lenient key for matching a model-echoed award title back to ours. */
function titleKey(s: string): string {
  return s.replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * Fold the model's award response back onto the facts.
 *
 * `emoji`, `title` and `detail` are presentation and may be replaced wholesale.
 * `id` and `name` never are — the winner is whoever the code said it was, so a
 * model that renames "Night Owl" to something better still cannot hand the
 * award to the wrong person.
 *
 * When curating, the model also decides *which* awards run and in what order;
 * anything unusable falls back to the lineup the code picked.
 */
function mergeAwards(
  offered: Superlative[],
  fallback: Superlative[],
  response: unknown,
  opts: { curating: boolean; awardLimit: number }
): Superlative[] {
  if (!Array.isArray(response)) return fallback;

  const byId = new Map<string, Superlative>();
  const byTitle = new Map<string, Superlative>();
  for (const a of offered) {
    if (a.id) byId.set(a.id, a);
    byTitle.set(titleKey(a.title), a);
  }

  const seen = new Set<string>();
  const picked: Superlative[] = [];
  for (const entry of response) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Record<string, unknown>;
    const source =
      (typeof e.id === 'string' ? byId.get(e.id) : undefined) ??
      (typeof e.title === 'string' ? byTitle.get(titleKey(e.title)) : undefined);
    if (!source) continue;

    const key = source.id ?? titleKey(source.title);
    if (seen.has(key)) continue;
    seen.add(key);

    picked.push({
      ...source,
      emoji: cleanEmoji(e.emoji) ?? source.emoji,
      title: clean(e.title, MAX_AWARD_TITLE) ?? source.title,
      detail: clean(e.detail, MAX_DETAIL) ?? source.detail
    });
    if (opts.curating && picked.length >= opts.awardLimit) break;
  }

  if (picked.length === 0) return fallback;
  if (!opts.curating) {
    // Not curating: keep the code's lineup and order, only take the rewording.
    const rewritten = new Map(picked.map((p) => [p.id ?? titleKey(p.title), p]));
    return fallback.map((a) => rewritten.get(a.id ?? titleKey(a.title)) ?? a);
  }
  return picked;
}

/**
 * Award emoji are rendered on their own, so a model that returns a sentence,
 * an empty string or a pile of glyphs shouldn't get through. Accepts one or two
 * characters of actual symbol.
 */
function cleanEmoji(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const chars = [...trimmed];
  if (chars.length > 4) return undefined;
  if (/[a-zA-Z0-9<>]/.test(trimmed)) return undefined;
  return trimmed;
}

/**
 * Normalise a model-authored string: collapse whitespace, strip stray wrapping
 * quotes and any tag-like content, and enforce the length ceiling. Returns
 * undefined when the value is unusable, which callers treat as "keep original".
 */
function clean(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  let s = value.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  if (s.length > 1 && /^["'](.*)["']$/.test(s)) s = s.slice(1, -1).trim();
  if (!s || s.length > max) return undefined;
  return s;
}

/**
 * Pull a JSON object out of a model response. Handles bare JSON, ```json
 * fences, and leading/trailing chatter from models that ignore the instruction.
 */
function parseJsonResponse(
  raw: string
): { headline?: unknown; intro?: unknown; spotlight?: unknown; fun_stat?: unknown; subject?: unknown; preheader?: unknown; awards?: unknown; summaries?: unknown } | null {
  const text = raw.replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, '').trim();
  const candidates = [text];

  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start !== -1 && end > start) candidates.push(text.slice(start, end + 1));

  for (const c of candidates) {
    try {
      const parsed = JSON.parse(c);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {
      // try the next candidate
    }
  }
  return null;
}

// --- Providers ---------------------------------------------------------------

function baseUrlFor(settings: Settings, provider: AiProvider): string {
  const configured = (settings.ai_base_url || '').trim().replace(/\/+$/, '');
  return configured || DEFAULT_BASE_URLS[provider];
}

async function chat(
  settings: Settings,
  system: string,
  user: string,
  maxOutputTokens: number
): Promise<ChatResult> {
  const provider = providerOf(settings);
  const timeout = Number(settings.ai_timeout_ms) > 0 ? Number(settings.ai_timeout_ms) : 30_000;

  switch (provider) {
    case 'anthropic':
      return anthropicChat(settings, system, user, timeout, maxOutputTokens);
    case 'ollama':
      return ollamaChat(settings, system, user, timeout, maxOutputTokens);
    default:
      return openAiChat(settings, system, user, timeout, maxOutputTokens);
  }
}

/** Carries the status and body so callers can react to a specific rejection. */
class AiHttpError extends Error {
  constructor(readonly statusCode: number, readonly body: string) {
    super(`AI request failed: HTTP ${statusCode} ${body.slice(0, 300)}`);
    this.name = 'AiHttpError';
  }
}

async function post(url: string, headers: Record<string, string>, body: unknown, timeout: number) {
  const res = await request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
    headersTimeout: timeout,
    bodyTimeout: timeout
  });
  const text = await res.body.text();
  if (res.statusCode < 200 || res.statusCode >= 300) {
    throw new AiHttpError(res.statusCode, text);
  }
  return JSON.parse(text);
}

/**
 * Which optional parameters this endpoint will accept. Started permissive and
 * relaxed as things get rejected — see `relaxForRejection`.
 */
interface OpenAiQuirks {
  tokenParam: 'max_tokens' | 'max_completion_tokens';
  temperature: boolean;
  responseFormat: boolean;
  reasoningEffort: boolean;
}

/**
 * "OpenAI-compatible" is a spectrum, and the incompatibilities are all in the
 * optional parameters. Newer OpenAI models reject `max_tokens` and demand
 * `max_completion_tokens`; reasoning models often reject a custom
 * `temperature`; small local servers frequently support neither
 * `response_format` nor `reasoning_effort`. Rather than make the owner work out
 * which dialect their endpoint speaks, we send the rich version and step down
 * as it tells us what it doesn't understand.
 *
 * Returns a description of what was relaxed, or null when the error isn't one
 * we can adapt to.
 */
function relaxForRejection(quirks: OpenAiQuirks, err: unknown): string | null {
  if (!(err instanceof AiHttpError) || err.statusCode !== 400) return null;
  const body = err.body.toLowerCase();

  if (quirks.tokenParam === 'max_tokens' && body.includes('max_completion_tokens')) {
    quirks.tokenParam = 'max_completion_tokens';
    return 'using max_completion_tokens';
  }
  if (quirks.temperature && body.includes('temperature')) {
    quirks.temperature = false;
    return 'dropping temperature';
  }
  if (quirks.reasoningEffort && body.includes('reasoning_effort')) {
    quirks.reasoningEffort = false;
    return 'dropping reasoning_effort';
  }
  if (quirks.responseFormat && body.includes('response_format')) {
    quirks.responseFormat = false;
    return 'dropping response_format';
  }
  return null;
}

/** OpenAI-compatible `/chat/completions` — the generic path for most providers. */
async function openAiChat(
  settings: Settings,
  system: string,
  user: string,
  timeout: number,
  maxOutputTokens: number
): Promise<ChatResult> {
  const key = (settings.ai_api_key || '').trim();
  const url = `${baseUrlFor(settings, 'openai')}/chat/completions`;
  const headers: Record<string, string> = key ? { authorization: `Bearer ${key}` } : {};
  const effort = (settings.ai_reasoning_effort || '').trim();

  const quirks: OpenAiQuirks = {
    tokenParam: 'max_tokens',
    temperature: true,
    responseFormat: true,
    reasoningEffort: !!effort
  };

  const buildBody = () => {
    const body: Record<string, unknown> = {
      model: settings.ai_model,
      [quirks.tokenParam]: maxOutputTokens,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user }
      ]
    };
    if (quirks.temperature) body.temperature = 0.8;
    if (quirks.responseFormat) body.response_format = { type: 'json_object' };
    if (quirks.reasoningEffort) body.reasoning_effort = effort;
    return body;
  };

  // At most one retry per adaptable parameter. A 400 costs nothing and the
  // negotiation only happens on the parameters this endpoint actually refuses.
  let json: any;
  for (let attempt = 0; ; attempt++) {
    try {
      json = await post(url, headers, buildBody(), timeout);
      break;
    } catch (err) {
      const relaxed = attempt < 4 ? relaxForRejection(quirks, err) : null;
      if (!relaxed) throw err;
      console.warn(`AI copy: endpoint rejected a parameter — retrying (${relaxed}).`);
    }
  }

  const content = json?.choices?.[0]?.message?.content;
  if (typeof content !== 'string') throw new Error('AI response had no message content');
  if (!content.trim()) {
    // Reasoning models can burn the whole completion budget thinking and
    // return nothing. Say so plainly — the ceiling is the fix, not the model.
    const reasoning = Number(json?.usage?.completion_tokens_details?.reasoning_tokens) || 0;
    throw new Error(
      `AI response was empty${reasoning ? ` — ${reasoning} of ${maxOutputTokens} output tokens went to reasoning` : ''}. ` +
        'Raise "Max output tokens per call", or set reasoning effort to none.'
    );
  }
  return {
    text: content,
    usage: {
      prompt: Number(json?.usage?.prompt_tokens) || estimateTokens(system + user),
      completion: Number(json?.usage?.completion_tokens) || estimateTokens(content)
    }
  };
}

/** Anthropic Messages API. */
async function anthropicChat(
  settings: Settings,
  system: string,
  user: string,
  timeout: number,
  maxOutputTokens: number
): Promise<ChatResult> {
  const key = (settings.ai_api_key || '').trim();
  if (!key) throw new Error('Anthropic requires an API key');

  const json = await post(
    `${baseUrlFor(settings, 'anthropic')}/v1/messages`,
    { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    {
      model: settings.ai_model,
      max_tokens: maxOutputTokens,
      system,
      messages: [{ role: 'user', content: user }]
    },
    timeout
  );
  const text = (json?.content || [])
    .filter((b: any) => b?.type === 'text')
    .map((b: any) => b.text)
    .join('')
    .trim();
  if (!text) throw new Error('AI response had no text content');
  return {
    text,
    usage: {
      prompt: Number(json?.usage?.input_tokens) || estimateTokens(system + user),
      completion: Number(json?.usage?.output_tokens) || estimateTokens(text)
    }
  };
}

/**
 * Ollama's native `/api/chat`. Preferred over its OpenAI shim because it
 * exposes `keep_alive` — pivo sends `0s` so the model unloads from VRAM the
 * moment the newsletter is composed, rather than sitting on a GPU that may
 * also be doing Plex transcodes.
 */
async function ollamaChat(
  settings: Settings,
  system: string,
  user: string,
  timeout: number,
  maxOutputTokens: number
): Promise<ChatResult> {
  const json = await post(
    `${baseUrlFor(settings, 'ollama')}/api/chat`,
    {},
    {
      model: settings.ai_model,
      stream: false,
      format: 'json',
      keep_alive: (settings.ai_ollama_keep_alive || '0s').trim() || '0s',
      options: { temperature: 0.8, num_predict: maxOutputTokens },
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user }
      ]
    },
    timeout
  );
  const content = json?.message?.content;
  if (typeof content !== 'string') throw new Error('AI response had no message content');
  // Local models cost nothing to run, but the counts still make the usage panel
  // useful for spotting a runaway prompt.
  return {
    text: content,
    usage: {
      prompt: Number(json?.prompt_eval_count) || estimateTokens(system + user),
      completion: Number(json?.eval_count) || estimateTokens(content)
    }
  };
}


// --- Wrapped copy ------------------------------------------------------------

const WRAPPED_SYSTEM = [
  'You write short, warm, specific copy for a private media server\'s year-in-review.',
  'The audience is the owner\'s friends and family, not customers. Be playful, never corporate.',
  'You are given figures that are already true. Never invent, estimate or change a number,',
  'a title or a name. Prefer naming what they actually watched over restating counts.',
  'No emoji. No hashtags. No second-person plural. Never mention being an AI or a model.',
  'Return JSON only.'
].join(' ');

const WRAPPED_MAX_HEADLINE = 46;
const WRAPPED_MAX_BLURB = 165;
const WRAPPED_MAX_SERVER_LINE = 150;
/** Beyond this, one request gets unwieldy and the per-viewer copy gets vague. */
const WRAPPED_MAX_VIEWERS = 40;

export interface WrappedCopy {
  byUserId: Record<number, { headline?: string; blurb?: string }>;
  serverLine?: string;
}

/**
 * Writes a headline and a line of colour for every viewer, in ONE request.
 *
 * Called once, when a snapshot is built — never on a page load. The result is
 * stored in the snapshot, so a viewer opening their Wrapped for the twentieth
 * time costs nothing. Batching everyone into a single call also keeps the cost
 * of a whole year in the fraction-of-a-cent range on a small model.
 *
 * Every failure path returns empty copy, and the page reads exactly as it does
 * with AI switched off.
 */
export async function writeWrappedCopy(
  settings: Settings,
  snapshot: WrappedSnapshot,
  opts: { source?: AiCallSource } = {}
): Promise<WrappedCopy> {
  const nothing: WrappedCopy = { byUserId: {} };
  if (!settings.ai_wrapped_copy) return nothing;
  if (!settings.ai_model) {
    console.warn('Wrapped AI copy is enabled but ai_model is empty — skipping.');
    return nothing;
  }

  const viewers = snapshot.users.slice(0, WRAPPED_MAX_VIEWERS);
  if (viewers.length === 0) return nothing;

  const source = opts.source ?? 'send';
  const provider = providerOf(settings);
  const model = settings.ai_model;
  // The default ceiling is sized for a handful of captions; a line each for
  // twenty people needs more. Still bounded, and still well under the cap.
  const maxOutputTokens = Math.min(4096, 160 + viewers.length * 80);

  const user = buildWrappedPrompt(settings, snapshot, viewers);
  const hash = requestHash(settings, provider, WRAPPED_SYSTEM, user, maxOutputTokens);

  let raw: string;
  const cached = lookupAiCache(hash, Number(settings.ai_cache_ttl_min) || 0);
  if (cached !== undefined) {
    recordAiUsage({ source, provider, model, prompt_tokens: 0, completion_tokens: 0, status: 'cache' });
    raw = cached;
  } else {
    const denial = checkSpendCaps(settings);
    if (denial) {
      console.warn(`Wrapped AI copy skipped — ${denial}.`);
      recordAiUsage({ source, provider, model, prompt_tokens: 0, completion_tokens: 0, status: 'blocked' });
      return nothing;
    }
    let result: ChatResult;
    try {
      result = await chat(settings, WRAPPED_SYSTEM, user, maxOutputTokens);
    } catch (err) {
      recordAiUsage({ source, provider, model, prompt_tokens: 0, completion_tokens: 0, status: 'error' });
      console.warn('Wrapped AI copy failed — the page will read without it:', err);
      return nothing;
    }
    recordAiUsage({
      source,
      provider,
      model,
      prompt_tokens: result.usage.prompt,
      completion_tokens: result.usage.completion,
      status: 'ok'
    });
    saveAiCache(hash, result.text);
    raw = result.text;
  }

  const parsed = parseJsonResponse(raw);
  if (!parsed) {
    console.warn('Wrapped AI copy: no JSON object in the response — the page will read without it.');
    return nothing;
  }

  const byUserId: WrappedCopy['byUserId'] = {};
  const known = new Set(viewers.map((v) => v.userId));
  const rows = Array.isArray((parsed as { viewers?: unknown }).viewers)
    ? ((parsed as { viewers: unknown[] }).viewers as Record<string, unknown>[])
    : [];

  for (const row of rows) {
    const id = Number(row?.id);
    // Ignore ids the model made up; only viewers we asked about get copy.
    if (!Number.isInteger(id) || !known.has(id)) continue;
    const headline = clean(row.headline, WRAPPED_MAX_HEADLINE);
    const blurb = clean(row.blurb, WRAPPED_MAX_BLURB);
    if (headline || blurb) byUserId[id] = { headline, blurb };
  }

  return {
    byUserId,
    serverLine: clean((parsed as { server_line?: unknown }).server_line, WRAPPED_MAX_SERVER_LINE)
  };
}

function buildWrappedPrompt(
  settings: Settings,
  snapshot: WrappedSnapshot,
  viewers: WrappedSnapshot['users']
): string {
  const lines: string[] = [];
  lines.push(`This is the ${snapshot.year} year-in-review for a private media server.`);
  lines.push(
    `Server totals: ${snapshot.server.watched} watched, ${snapshot.server.plays} plays, ${snapshot.server.activeViewers} viewers.`
  );
  if (snapshot.server.topShows[0]) lines.push(`Most-watched show overall: ${snapshot.server.topShows[0].title}.`);
  lines.push('');
  lines.push('For each viewer below, write:');
  lines.push(`  headline — at most ${WRAPPED_MAX_HEADLINE} characters, title case, a nickname or verdict for their year.`);
  lines.push('             Make it about what they watched, not a generic label. No numbers.');
  lines.push(`  blurb    — one or two sentences, at most ${WRAPPED_MAX_BLURB} characters, speaking to them as "you".`);
  lines.push('             Name a real title of theirs. Only use figures listed for that viewer.');
  lines.push('');
  lines.push('Viewers:');

  for (const v of viewers) {
    const bits: string[] = [
      `id=${v.userId}`,
      `watched=${v.watched}`,
      `plays=${v.plays}`,
      `rank=${v.rank} of ${v.activeViewers}`,
      `activeDays=${v.daysActive}`
    ];
    if (v.persona && v.peakHour) bits.push(`peakHour=${v.peakHour.hour}:00 (${v.persona})`);
    if (v.distinctShows) bits.push(`distinctShows=${v.distinctShows}`);
    if (v.distinctMovies) bits.push(`distinctMovies=${v.distinctMovies}`);
    if (v.topShows.length) bits.push(`topShows=${v.topShows.slice(0, 3).map((x) => `${x.title} (${x.plays} eps)`).join('; ')}`);
    if (v.topMovies.length) bits.push(`topMovies=${v.topMovies.slice(0, 2).map((x) => x.title).join('; ')}`);
    if (v.biggestBinge) bits.push(`biggestBinge=${v.biggestBinge.episodes} eps of ${v.biggestBinge.title} in one day`);
    if (v.longestStreak) bits.push(`longestStreak=${v.longestStreak.days} days running`);
    lines.push(`- ${bits.join(', ')}`);
  }

  const extra = (settings.ai_extra_instructions || '').trim();
  if (extra) {
    lines.push('');
    lines.push(`Owner's instructions: ${extra}`);
  }

  lines.push('');
  lines.push('Also write server_line: one sentence about the server\'s year as a whole, at most');
  lines.push(`${WRAPPED_MAX_SERVER_LINE} characters, referring to everyone collectively.`);
  lines.push('');
  lines.push('Respond with JSON only, shaped exactly like:');
  lines.push('{"viewers":[{"id":123,"headline":"...","blurb":"..."}],"server_line":"..."}');
  return lines.join('\n');
}
