/**
 * Monogram initials for a viewer.
 *
 * Plex profile pictures were considered and rejected: the URL is public and sits
 * on every history row, but only 3 of 21 viewers on this server had ever set
 * one, and the files run 0.8–1.2 MB with no server-side resize available. A
 * monogram covers everybody, costs nothing, and renders the same in email and
 * on the web.
 */

/**
 * One or two uppercase letters for a display name.
 *
 * Plex names are usually a single handle ("justinribs" -> "J"), but a real name
 * gets both initials ("Abigail Montague" -> "AM"). Digits count, so a handle
 * like "884jake" still yields something rather than a blank tile.
 */
export function initialsFor(name: string): string {
  const parts = (name || '')
    .split(/[\s._\-]+/)
    .map((p) => p.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter(Boolean);

  if (parts.length === 0) return '?';
  if (parts.length === 1) return firstChar(parts[0]);
  return `${firstChar(parts[0])}${firstChar(parts[1])}`;
}

function firstChar(part: string): string {
  // Array.from, not [0]: a name may open with an emoji or an astral character,
  // and slicing a UTF-16 code unit off one of those renders as a broken box.
  return (Array.from(part)[0] || '?').toUpperCase();
}
