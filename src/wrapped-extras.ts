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
  const users = new Map<number, HistoryRow[]>();
  for (const r of rows) {
    if (r.user_id == null || !stamp(r)) continue;
    const uid = Number(r.user_id);
    const rs = users.get(uid) || []; rs.push(r); users.set(uid, rs);
    const m = media(r); if (!m) continue;
    const t = titles.get(m.key) || { title: m.title, first: new Map<number, number>() };
    t.first.set(uid, Math.min(t.first.get(uid) ?? Infinity, stamp(r))); titles.set(m.key, t);
  }
  const deepCuts = new Map<number, number>();
  const comebacks = new Map<number, number>();
  for (const u of snapshot.users) {
    const rs = users.get(u.userId) || [];
    const unique = new Set<string>();
    for (const r of rs) {
      const m = media(r); if (!m) continue;
      unique.add(m.key);
    }
    u.discoveries = [];
    for (const t of titles.values()) {
      const first = t.first.get(u.userId); if (!first || t.first.size < 3) continue;
      const breakout = [...t.first.values()].sort((a,b) => a-b)[2];
      if (breakout-first >= 14*86400) u.discoveries.push({ title: t.title, firstDate: day(first), breakoutDate: day(breakout), viewers: t.first.size });
    }
    u.discoveries.sort((a,b) => b.viewers-a.viewers || a.title.localeCompare(b.title));
    deepCuts.set(u.userId, [...unique].filter(k => titles.get(k)?.first.size === 1).length);
    const days = [...new Set(rs.map(r => day(stamp(r))))].sort();
    let gap = 0;
    for (let i=1;i<days.length;i++) gap = Math.max(gap, Math.round((Date.parse(days[i])-Date.parse(days[i-1]))/86400000)-1);
    comebacks.set(u.userId,gap);
    u.badges = [
      ...(u.longestStreak && u.longestStreak.days >= 7 ? ['Seven-day streak'] : []),
      ...(u.distinctMovies >= 10 ? ['Movie explorer'] : []),
      ...(u.biggestBinge && u.biggestBinge.episodes >= 5 ? ['Marathon viewer'] : []),
      ...(u.discoveries.length ? ['Ahead of the crowd'] : []),
      ...(u.daysActive >= 100 ? ['Server regular'] : [])
    ];
  }
  snapshot.server.awards = [];
  const award = (title: string, metric: (id: number) => number, minimum: number, detail: (n: number) => string) => {
    const max = Math.max(0,...snapshot.users.map(u => metric(u.userId)));
    if (max < minimum) return;
    snapshot.server.awards!.push({ title, winners: snapshot.users.filter(u => metric(u.userId) === max).map(u => u.name), detail: detail(max) });
  };
  award('The Deep Cut', id => deepCuts.get(id) || 0, 2, n => `${n} titles watched by nobody else in the recorded period.`);
  award('The Trendsetter', id => snapshot.users.find(u => u.userId === id)?.discoveries?.length || 0, 1, n => `Early to ${n} titles, at least two weeks before their third viewer on this server.`);
  award('The Comeback', id => comebacks.get(id) || 0, 30, n => `Returned after ${n} full days without a recorded play.`);
  award('The Streak Keeper', id => snapshot.users.find(u => u.userId === id)?.longestStreak?.days || 0, 3, n => `${n} consecutive days with a play.`);
}
