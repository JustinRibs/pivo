import type { HistoryRow, WrappedSnapshot } from './types.js';

// Only observed history is used. A title's breakout is its third distinct viewer,
// at least 14 days after an early viewer started it. Never a global popularity claim.
const stamp = (r: HistoryRow) => Number(r.started || r.date) || 0;
const day = (t: number) => { const d = new Date(t * 1000); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
function media(r: HistoryRow) {
  if (r.media_type !== 'movie' && r.media_type !== 'episode') return undefined;
  const title = (r.media_type === 'episode' ? r.grandparent_title : r.title || r.full_title)?.trim();
  if (!title) return undefined;
  const id = r.media_type === 'episode' ? r.grandparent_rating_key : r.rating_key;
  return { title, key: `${r.media_type}:${id || `${title}:${r.year || ''}`}` };
}
export function enrichWrapped(snapshot: WrappedSnapshot, rows: HistoryRow[]) {
  const titles = new Map<string, { title: string; first: Map<number, number> }>();
  for (const r of rows) {
    if (r.user_id == null || !stamp(r)) continue;
    const uid = Number(r.user_id);
    const m = media(r); if (!m) continue;
    const t = titles.get(m.key) || { title: m.title, first: new Map<number, number>() };
    t.first.set(uid, Math.min(t.first.get(uid) ?? Infinity, stamp(r))); titles.set(m.key, t);
  }
  for (const u of snapshot.users) {
    u.discoveries = [];
    for (const t of titles.values()) {
      const first = t.first.get(u.userId); if (!first || t.first.size < 3) continue;
      const breakout = [...t.first.values()].sort((a,b) => a-b)[2];
      if (breakout-first >= 14*86400) u.discoveries.push({ title: t.title, firstDate: day(first), breakoutDate: day(breakout), viewers: t.first.size });
    }
    u.discoveries.sort((a,b) => b.viewers-a.viewers || a.title.localeCompare(b.title));
    u.badges = [
      ...(u.longestStreak && u.longestStreak.days >= 7 ? ['Seven-day streak'] : []),
      ...(u.distinctMovies >= 10 ? ['Movie explorer'] : []),
      ...(u.biggestBinge && u.biggestBinge.episodes >= 5 ? ['Marathon viewer'] : []),
      ...(u.discoveries.length ? ['Ahead of the crowd'] : []),
      ...(u.daysActive >= 100 ? ['Server regular'] : [])
    ];
  }
}
