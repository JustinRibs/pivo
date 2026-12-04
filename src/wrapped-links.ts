import crypto from 'node:crypto';
import { getOrCreateSecret } from './db.js';

/**
 * Per-viewer Wrapped links.
 *
 * A link is `<userId>.<signature>` — stateless, so no column to backfill and no
 * row to clean up, and it cannot be guessed from a Plex user id alone. The
 * signature is bound to the year as well as the viewer, so a 2026 link does not
 * silently open someone's 2027 Wrapped.
 *
 * This is deliberately not a login. It is the same trust model as the
 * unsubscribe link the newsletter already mails: whoever holds the URL can see
 * that viewer's year. Anyone who wants a real wall can put Cloudflare Access in
 * front of /wrapped — see `identityFromRequest`.
 */

const SECRET_KEY = 'wrapped_link_secret';

function sign(year: number, userId: number): string {
  return crypto
    .createHmac('sha256', getOrCreateSecret(SECRET_KEY))
    .update(`${year}:${userId}`)
    .digest('base64url')
    .slice(0, 22);
}

export function mintWrappedToken(year: number, userId: number): string {
  return `${userId}.${sign(year, userId)}`;
}

/** Returns the viewer id the token is valid for, or null. */
export function verifyWrappedToken(year: number, token: string | undefined): number | null {
  if (!token) return null;
  const dot = token.lastIndexOf('.');
  if (dot <= 0) return null;

  const userId = Number(token.slice(0, dot));
  const provided = token.slice(dot + 1);
  if (!Number.isInteger(userId)) return null;

  const expected = sign(year, userId);
  // Equal lengths are required before timingSafeEqual, and a length mismatch is
  // already a definitive no, so checking it first leaks nothing.
  if (provided.length !== expected.length) return null;
  const ok = crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(expected));
  return ok ? userId : null;
}

/** Full URL for a viewer's Wrapped, or '' when no public URL is configured. */
export function buildWrappedUrl(publicUrl: string, year: number, userId: number): string {
  const base = (publicUrl || '').replace(/\/+$/, '');
  if (!base) return '';
  return `${base}/wrapped/${year}?t=${mintWrappedToken(year, userId)}`;
}

/**
 * The email Cloudflare Access asserts for this request, if any.
 *
 * Only trusted when `CF_ACCESS_TEAM_DOMAIN` and `CF_ACCESS_AUD` are set, because
 * the plain `Cf-Access-Authenticated-User-Email` header is trivially forged by
 * anyone who can reach the origin directly. Verifying the JWT needs a key fetch
 * against the team's certs endpoint, so this returns the claim only after the
 * caller has verified it; today it is the hook for that work rather than the
 * work itself.
 */
export function accessEmailHeader(headers: Record<string, unknown>): string | undefined {
  const raw = headers['cf-access-authenticated-user-email'];
  const email = (Array.isArray(raw) ? raw[0] : raw) as string | undefined;
  return email ? String(email).trim().toLowerCase() : undefined;
}
