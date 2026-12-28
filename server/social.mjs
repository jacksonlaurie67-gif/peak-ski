// friends: finding people, asking, saying yes or no, and leaving somebody alone
import { one, all, run, tx } from './db.mjs';
import { Oops, user, waiting, isMinor } from './auth.mjs';
import { level } from './score.mjs';
import { card } from './game.mjs';
import { peers, say, where, on, leave } from './rooms.mjs';

const pair = (a, b) => a < b ? [a, b] : [b, a], pal = (a, b) => !!one('SELECT 1 x FROM friends WHERE a=? AND b=?', ...pair(a, b)), shut = (a, b) => !!one('SELECT 1 x FROM blocks WHERE (a=?1 AND b=?2) OR (a=?2 AND b=?1)', a, b);
const other = id => { const u = user(String(id || '')); if (!u || u.banned) throw new Oops('There is no player like that any more.', 404); return u; };
const okMe = u => { if (waiting(u)) throw new Oops('You can add friends as soon as your parent has said yes.', 403); };
export const relOf = (a, b) => a === b ? 'me' : pal(a, b) ? 'pal' : one('SELECT 1 x FROM asks WHERE a=? AND b=?', a, b) ? 'out' : one('SELECT 1 x FROM asks WHERE a=? AND b=?', b, a) ? 'in' : '';
/** a friend as the list shows them: where they are now, or since when they are away */
export const friend = u => { const p = peers.get(u.id), w = p && where(p); return { ...card(u), ...(w && w.st === 'on' ? { on: 1, s: w.s, i: w.i, md: w.md, st: p.st } : { on: 0, at: u.seen }) }; };
/** everything on the friends page */
export function list(uid) {
  const F = all('SELECT u.* FROM friends f JOIN users u ON u.id=CASE WHEN f.a=?1 THEN f.b ELSE f.a END WHERE f.a=?1 OR f.b=?1', uid).filter(u => !u.banned).map(friend).sort((a, b) => b.on - a.on || a.n.localeCompare(b.n)), S = u => ({ id: u.id, n: u.name, l: level(u.xp).l });
  return { L: F, in: all('SELECT u.* FROM asks a JOIN users u ON u.id=a.a WHERE a.b=? AND u.banned=0 ORDER BY a.at DESC', uid).map(S), out: all('SELECT u.* FROM asks a JOIN users u ON u.id=a.b WHERE a.a=? ORDER BY a.at DESC', uid).map(S), no: all('SELECT u.* FROM blocks b JOIN users u ON u.id=b.b WHERE b.a=? ORDER BY b.at DESC', uid).map(S) };
}
/** sends somebody their list again after it changed */
export const push = (uid, note) => { const p = peers.get(uid); if (p && p.ws) { say(p, { t: 'fr', ...list(uid) }); if (note) say(p, { t: 'note', ...note }); } };
export function search(uid, q) {
  q = String(q || '').trim(); if (q.length < 2) return []; if (!/^[\w.-]{2,14}$/.test(q)) return []; const e = q.replace(/[\\%_]/g, '\\$&');
  return all("SELECT * FROM users WHERE name LIKE ? ESCAPE '\\' AND id<>? AND banned=0 ORDER BY length(name), name LIMIT 20", e + '%', uid).filter(u => !waiting(u) && !shut(uid, u.id)).slice(0, 12).map(u => ({ id: u.id, n: u.name, l: level(u.xp).l, rel: relOf(uid, u.id), on: peers.get(u.id)?.ws ? 1 : 0 }));
}
const join = (a, b) => { run('INSERT INTO friends(a,b,at) VALUES(?,?,?) ON CONFLICT DO NOTHING', ...pair(a, b), Date.now()); run('DELETE FROM asks WHERE (a=?1 AND b=?2) OR (a=?2 AND b=?1)', a, b); };
export function add(uid, to) {
  const me = user(uid), u = other(to); okMe(me); if (u.id === uid) throw new Oops('That\'s you.'); if (waiting(u) || shut(uid, u.id)) throw new Oops('That player can\'t be added right now.', 403); const r = relOf(uid, u.id); if (r === 'pal') throw new Oops('You are friends already.', 409); if (r === 'out') throw new Oops(u.name + ' hasn\'t answered yet.', 409);
  if (r === 'in') return yes(uid, u.id); if (one('SELECT count(*) n FROM friends WHERE a=?1 OR b=?1', uid).n >= 200) throw new Oops('200 friends is the most you can have.', 409); if (one('SELECT count(*) n FROM asks WHERE a=?', uid).n >= 40) throw new Oops('Wait until some of the people you asked have answered.', 429);
  run('INSERT INTO asks(a,b,at) VALUES(?,?,?) ON CONFLICT DO NOTHING', uid, u.id, Date.now()); push(uid); push(u.id, { k: 'ask', id: uid, n: me.name }); return { rel: 'out' };
}
export function yes(uid, id) { const u = other(id), me = user(uid); okMe(me); if (!one('SELECT 1 x FROM asks WHERE a=? AND b=?', u.id, uid)) throw new Oops('That request is gone.', 404); if (one('SELECT count(*) n FROM friends WHERE a=?1 OR b=?1', uid).n >= 200) throw new Oops('200 friends is the most you can have.', 409); tx(() => join(uid, u.id)); push(uid); push(u.id, { k: 'yes', id: uid, n: me.name }); return { rel: 'pal' }; }
/** no to somebody who asked, or taking back what you asked. Nobody is told */
export function no(uid, id) { run('DELETE FROM asks WHERE (a=?1 AND b=?2) OR (a=?2 AND b=?1)', uid, String(id)); push(uid); push(String(id)); return { rel: '' }; }
export function drop(uid, id) { run('DELETE FROM friends WHERE a=? AND b=?', ...pair(uid, String(id))); push(uid); push(String(id)); return { rel: '' }; }
export function block(uid, id) { const u = other(id); if (u.id === uid) throw new Oops('That\'s you.'); tx(() => { run('INSERT INTO blocks(a,b,at) VALUES(?,?,?) ON CONFLICT DO NOTHING', uid, u.id, Date.now()); run('DELETE FROM friends WHERE a=? AND b=?', ...pair(uid, u.id)); run('DELETE FROM asks WHERE (a=?1 AND b=?2) OR (a=?2 AND b=?1)', uid, u.id); }); const a = peers.get(uid), b = peers.get(u.id); if (a && b && a.room && a.room === b.room) leave(a); push(uid); push(u.id); return { rel: '', no: 1 }; }
export function unblock(uid, id) { run('DELETE FROM blocks WHERE a=? AND b=?', uid, String(id)); push(uid); return { rel: relOf(uid, String(id)) }; }
const WHY = ['A bad name', 'Cheating', 'Being mean', 'Something else'];
export function report(uid, id, why) { const u = other(id); if (one('SELECT count(*) n FROM reports WHERE a=? AND at>?', uid, Date.now() - 864e5).n >= 10) throw new Oops('Thanks, that is enough reports for today.', 429); if (!one('SELECT 1 x FROM reports WHERE a=? AND b=? AND done=0', uid, u.id)) run('INSERT INTO reports(a,b,why,at) VALUES(?,?,?,?)', uid, u.id, WHY[why] || WHY[3], Date.now()); return { ok: 1 }; }
/** somebody's page: what everybody may see of them */
export function profile(uid, id) { const u = other(id); if (uid && shut(uid, u.id)) throw new Oops('There is no player like that any more.', 404); return { ...card(u, 1), ...friend(u), rel: uid ? relOf(uid, u.id) : '' }; }

/* ---- friends hear about it when you come, go, or do something else. Not every little step, only what is still true a moment later */
const due = new Map();
on.state = (p, how) => { if (!p.uid) return; if (how === 'off') run('UPDATE users SET seen=? WHERE id=?', Date.now(), p.uid); const was = due.get(p.uid); if (was) { if (how) was.how = how; return; } const q = { how }; due.set(p.uid, q); setTimeout(() => { due.delete(p.uid); const u = user(p.uid); if (!u) return; const f = friend(u); for (const r of all('SELECT CASE WHEN a=?1 THEN b ELSE a END f FROM friends WHERE a=?1 OR b=?1', p.uid)) { const o = peers.get(r.f); if (o && o.ws) say(o, { t: 'fr1', f, ...(q.how === 'on' ? { up: 1 } : {}) }); } }, 350).unref?.(); };
export { isMinor };
