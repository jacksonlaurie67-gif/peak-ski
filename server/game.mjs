// what somebody owns and has done: POW, clothes, gifts, runs, goals. The server is the only one who writes any of it down
import { GAME, whole, level, need, rank, okName } from './score.mjs';
import { GLP, ACH, pickG, dayK, weekK, rideStats } from './shared.mjs';
import { one, all, run, tx, id, setting, setSetting, audit } from './db.mjs';
import { Oops, user, isMinor, waiting } from './auth.mjs';
import { cfg } from './config.mjs';

const { items: IT, sets: ST, maps: MAPS } = GAME, num = (v, a, b, d = 0) => typeof v === 'number' && Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : d;
/* ---- the owner can change prices and rewards. Only numbers that are already there, and only to numbers */
const merge = (a, b) => typeof a === 'number' ? typeof b === 'number' && Number.isFinite(b) && b >= 0 && b <= 1e6 ? b : a : Array.isArray(a) ? a.map((v, i) => Array.isArray(b) && b[i] !== undefined ? merge(v, b[i]) : v) : a && typeof a === 'object' ? Object.fromEntries(Object.entries(a).map(([k, v]) => [k, b && b[k] !== undefined ? merge(v, b[k]) : v])) : typeof a === 'string' ? (typeof b === 'string' ? b.slice(0, 60) : a) : a;
let ECO = null, OV = null;
export const over = () => OV || (OV = setting('eco', {})), eco = () => { if (!ECO) { const o = over(); ECO = { ...merge(GAME.eco, o), off: o.off || {}, price: o.price || {}, feat: o.feat || null }; } return ECO; };
export function setEco(o, by) { const v = { ...over() }; for (const k of ['off', 'price']) if (o[k] && typeof o[k] === 'object') { v[k] = { ...(v[k] || {}) }; for (const [i, x] of Object.entries(o[k])) if (IT[i] || ST[i]) { if (x === null || x === 0 || x === false) delete v[k][i]; else v[k][i] = k === 'off' ? 1 : Math.round(num(x, 1, 1e5, 100)); } } if (o.feat !== undefined) v.feat = ST[o.feat] || IT[o.feat] ? o.feat : null; for (const k of Object.keys(GAME.eco)) if (!['off', 'price', 'feat', 'packs', 'pass'].includes(k) && o[k] !== undefined) v[k] = merge(GAME.eco[k], o[k]); setSetting('eco', v); OV = v; ECO = null; audit(by, 'changed the economy: ' + JSON.stringify(o).slice(0, 300)); return eco(); }

/* ---- the book: every POW in and out. An entry with a name of its own can only happen once, the database makes sure of it */
export function grant(uid, n, src, ref = null, bought = 0) { n = Math.round(n); if (!(n > 0)) return 0; return tx(() => { const u = one('SELECT pow FROM users WHERE id=?', uid); if (!u) return 0; const r = run('INSERT INTO ledger(user,at,n,src,ref,bal) VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING', uid, Date.now(), n, src, ref, u.pow + n); if (!r.changes) return 0; run('UPDATE users SET pow=pow+?, paid=paid+? WHERE id=?', n, bought ? n : 0, uid); return n; }); }
/* what was earned goes first, what was bought stays as long as it can */
export function charge(uid, n, src, ref = null) { n = Math.round(n); if (!(n >= 0)) throw new Oops('That price is not right.'); return tx(() => { const u = one('SELECT pow,paid FROM users WHERE id=?', uid); if (!u || u.pow < n) throw new Oops('You don\'t have enough POW for that.', 402); const r = run('INSERT INTO ledger(user,at,n,src,ref,bal) VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING', uid, Date.now(), -n, src, ref, u.pow - n); if (!r.changes) return false; const own = u.pow - u.paid; run('UPDATE users SET pow=pow-?, paid=? WHERE id=?', n, n > own ? Math.max(0, u.paid - (n - own)) : u.paid, uid); return true; }); }

/* ---- the shop */
export const free = i => IT[i] && !IT[i].c && !IT[i].ps, owned = uid => new Set(all('SELECT item FROM inv WHERE user=?', uid).map(r => r.item)), hasIt = (set, i) => free(i) || set.has(i), parts = i => ST[i] ? ST[i].w : [i];
const pc = i => eco().price[i] || IT[i].c;
/** what somebody still has to pay for it. A set costs less than its pieces, and only what is missing costs something */
export function priceOf(i, set) { if (!ST[i]) return pc(i); const m = ST[i].w.filter(p => !hasIt(set, p)); return m.length === ST[i].w.length ? eco().price[i] || ST[i].c : Math.round(m.reduce((s, p) => s + pc(p), 0) * .88 / 10) * 10; }
export function onSale(i) { const x = IT[i] || ST[i]; if (!x) throw new Oops('There is no such thing in the shop.', 404); if (parts(i).some(p => IT[p].ps)) throw new Oops('You only get that in the Peak Pass.', 409); if (eco().off[i]) throw new Oops('That isn\'t in the shop right now.', 409); if (x.col === 'win' && ![10, 11, 0].includes(new Date().getMonth())) throw new Oops('That is back in the shop in November.', 409); }
const put = (uid, i, src) => { const got = []; for (const p of parts(i)) if (!free(p) && run('INSERT INTO inv(user,item,src,at) VALUES(?,?,?,?) ON CONFLICT DO NOTHING', uid, p, src, Date.now()).changes) got.push(p); return got; };
export function buy(uid, i) { return tx(() => { onSale(i); const set = owned(uid); if (parts(i).every(p => hasIt(set, p))) throw new Oops('You already have that.', 409); const c = priceOf(i, set); charge(uid, c, 'shop', null); run('UPDATE ledger SET ref=? WHERE id=(SELECT max(id) FROM ledger WHERE user=?)', i + '#' + id(5), uid); return { got: put(uid, i, 'shop'), pow: c }; }); }
export const DAYGIFTS = 5;
/** for a friend. key is made by the button that was held, so the same press can never pay twice */
export function gift(a, bid, i, key) {
  return tx(() => {
    const u = user(a), b = user(bid); if (!b) throw new Oops('That player is gone.', 404);
    if (waiting(u) || waiting(b)) throw new Oops('A parent has to say yes to the account first.', 403); if (cfg.mailOn && !u.parent && !u.email_ok) throw new Oops('Confirm your e-mail first, then you can send gifts.', 403);
    const [x, y] = [a, bid].sort(), f = one('SELECT at FROM friends WHERE a=? AND b=?', x, y); if (!f) throw new Oops('You can only send gifts to friends.', 403);
    if (!/^[\w-]{8,40}$/.test(key || '')) throw new Oops('Try that again.'); const old = one('SELECT * FROM gifts WHERE id=?', a + '.' + key); if (old) return { again: 1, ...old };
    if (one('SELECT count(*) n FROM gifts WHERE a=? AND at>?', a, Date.now() - 864e5).n >= DAYGIFTS) throw new Oops(`You can send ${DAYGIFTS} gifts a day. Try again tomorrow.`, 429);
    onSale(i); const set = owned(bid); if (parts(i).every(p => hasIt(set, p))) throw new Oops(b.name + ' already has that.', 409);
    const c = priceOf(i, set); charge(a, c, 'gift-out', 'g-' + key); put(bid, i, 'gift'); const g = { id: a + '.' + key, a, b: bid, item: i, pow: c, at: Date.now() }; run('INSERT INTO gifts(id,a,b,item,pow,at) VALUES(?,?,?,?,?,?)', g.id, a, bid, i, c, g.at); return g;
  });
}

/* ---- levels: the server counts XP itself and pays for every new level once */
export function addXp(uid, n) { n = Math.round(num(n, 0, 1000)); const u = user(uid), xp = u.xp + n, l = level(xp).l; run('UPDATE users SET xp=? WHERE id=?', xp, uid); let k = u.lvl_paid; for (; k < l; k++) grant(uid, k % 3 ? eco().lvl : eco().rank, 'level', 'lv' + (k + 1)); if (k !== u.lvl_paid) run('UPDATE users SET lvl_paid=? WHERE id=?', k, uid); return { xp, l }; }
const today = () => dayK(new Date());
/** what a ride pays. After a good number of rides on one day it gets less, so nobody has to grind */
export function payRide(uid, n) { const t0 = new Date(); t0.setHours(0, 0, 0, 0); const e = eco(), had = one("SELECT coalesce(sum(n),0) s FROM ledger WHERE user=? AND src='run' AND at>=?", uid, t0.getTime()).s, a = Math.min(n, Math.max(0, e.soft.at - had)); return grant(uid, a + Math.round((n - a) * e.soft.k), 'run'); }

/* ---- goals and achievements */
const J = (s, d) => { try { return JSON.parse(s) || d; } catch { return d; } };
export function goals(uid) { const o = {}; for (const [k, per] of [['d', today()], ['w', weekK(new Date())]]) { const G = pickG(per, 3), R = Object.fromEntries(all('SELECT i,v,done FROM goals WHERE user=? AND per=?', uid, per).map(r => [r.i, r])); o[k] = { k: per, v: G.map((g, j) => R[j]?.v || 0), x: G.map((g, j) => R[j]?.done ? 1 : 0), a: R[9]?.done ? 1 : 0, m: Object.keys(MAPS).filter((q, i) => (R[7]?.v || 0) >> i & 1) }; } return o; }
/** s: what was in the ride. Returns what was finished with it */
function goalAdd(uid, s, map, full) {
  const got = [], e = eco(), up = (per, i, v, done) => run('INSERT INTO goals(user,per,i,v,done) VALUES(?,?,?,?,?) ON CONFLICT(user,per,i) DO UPDATE SET v=excluded.v, done=excluded.done', uid, per, i, v, done);
  for (const [k, per, L, A] of [['d', today(), e.daily, e.dailyAll], ['w', weekK(new Date()), e.weekly, e.weeklyAll]]) {
    const G = pickG(per, 3), R = Object.fromEntries(all('SELECT i,v,done FROM goals WHERE user=? AND per=?', uid, per).map(r => [r.i, r])); let n = 0;
    // which mountains this day or week, as bits
    let bits = R[7]?.v || 0; if (full && MAPS[map]) { bits |= 1 << Object.keys(MAPS).indexOf(map); up(per, 7, bits, 0); } const maps = bits.toString(2).replace(/0/g, '').length;
    G.forEach((gi, j) => { const g = GLP[gi], t = g[k === 'd' ? 2 : 3], r = R[j] || { v: 0, done: 0 }; let v = g[0] === 'maps' ? maps : g[0] === 'line' ? Math.max(r.v, s.line || 0) : r.v + (s[g[0]] || 0), done = r.done; if (v >= t && !done) { done = 1; got.push([g[1].replace('{n}', t.toLocaleString('en-US')), grant(uid, L[j], k === 'd' ? 'daily' : 'weekly', per + j)]); } if (v !== r.v || done !== r.done || !R[j]) up(per, j, v, done); n += done; });
    if (n === 3 && !R[9]?.done) { up(per, 9, 1, 1); got.push([k === 'd' ? 'All three goals of today' : 'All three goals of the week', grant(uid, A, k === 'd' ? 'daily' : 'weekly', per + 'all')]); }
  }
  return got;
}
const once = (uid, like) => one('SELECT count(*) n FROM ledger WHERE user=? AND ref LIKE ?', uid, like).n;
function achUp(uid, T) { const got = [], done = new Set(all("SELECT ref FROM ledger WHERE user=? AND src='ach'", uid).map(r => r.ref)), val = k => k === 'stars' ? once(uid, 'st-%') : k === 'spots' ? once(uid, 'sp-%') : k === 'black' ? once(uid, 'ch-%2') : k === 'nmaps' ? (T.mp || []).length : T[k] || 0; for (const [i, n, , k, q, c] of ACH) if (!done.has(i) && val(k) >= q) got.push([n, grant(uid, c, 'ach', i)]); return got; }

/* ---- the end of a ride. A run on a mountain's own course is worked out from its tricks. The other ways to ride have no list the server could check, so what they can pay is capped tightly */
const CAP = { run: [80, 330], patrol: [90, 330], expl: [50, 290], chal: [180, 220] }, DOW = 2.5;
export function rideEnd(uid, r, live) {
  const u = user(uid), lvl = level(u.xp).l, map = MAPS[r.rs] ? r.rs : null; if (!map) throw new Oops('Unknown mountain.'); const e = eco(), T = J(u.stats, {}), out = { news: [] };
  return tx(() => {
    const free1 = r.md === 'free', M = MAPS[map], dur = num(r.dur, 0, 900), full = !!r.full && (!free1 || dur >= M.len / 56);
    let s, sc = 0, best = 0, bn = '';
    if (free1) { const w = live ? { S: live } : whole(r.T, r.lvl || lvl, full); sc = Math.round(w.S.sc); best = w.S.best; bn = w.S.bn; if (w.S.last > dur + 3) { sc = 0; best = 0; } }
    s = rideStats((Array.isArray(r.T) ? r.T : []).slice(0, 400).filter(x => x && typeof x === 'object' && (x.k !== 't' || [x.bk, x.fr, x.sf, x.hs].every(Number.isInteger)))); for (const k in s) s[k] = Math.round(num(s[k], 0, 200));
    if (free1) {
      const part = !!r.part, vs = r.vs && one('SELECT score FROM bests WHERE user=? AND map=?', String(r.vs).slice(0, 40), map), b0 = one('SELECT score FROM bests WHERE user=? AND map=?', uid, map);
      out.pow = payRide(uid, (full ? e.run.end : e.run.early) + Math.min(e.run.cap, sc / e.run.per)); out.xp = Math.round((full ? 70 : 0) + Math.min(320, sc / 40));
      if (full && !part && sc > (b0 ? b0.score : 0)) { run('INSERT INTO bests(user,map,score,trick,pts,at,rec) VALUES(?,?,?,?,?,?,NULL) ON CONFLICT(user,map) DO UPDATE SET score=excluded.score,trick=excluded.trick,pts=excluded.pts,at=excluded.at,rec=NULL', uid, map, sc, bn, best, Date.now()); out.nb = 1; if (b0) out.pow += grant(uid, e.best, 'best'); if (sc >= M.s3) out.pow += grant(uid, e.star, 'star', 'st-' + map + 2); }
      if (full && !part) out.pow += grant(uid, e.star, 'star', 'st-' + map + 0);
      // a run against somebody's recording, or your own, is a battle too
      if (vs && vs.score > 0) { out.vs = sc > vs.score ? 1 : 0; }
    } else { const c = CAP[r.md] || CAP.expl; out.pow = dur >= 12 ? payRide(uid, num(r.pow, 0, c[0])) : 0; out.xp = dur >= 12 ? num(r.xp, 0, c[1]) : 0; }
    const add = { flips: s.flips, spins: s.spins, grabs: s.grabs, corks: s.corks, rails: s.rails, perfect: s.perfect, mix: s.mix, butter: s.butter, runs: full ? 1 : 0, clean: full && !s.falls ? 1 : 0, battles: out.vs === undefined ? 0 : 1, score: free1 ? sc : 0, line: s.line };
    for (const k in add) if (k !== 'line') T[k] = (T[k] || 0) + add[k]; T.bline = Math.max(T.bline || 0, s.line); T.btrick = Math.max(T.btrick || 0, best); if (free1 && !r.part) T.brun = Math.max(T.brun || 0, sc); if (out.vs) T.wins = (T.wins || 0) + 1; if (!T.mp) T.mp = []; if (full && !T.mp.includes(map)) T.mp.push(map); if (r.md === 'patrol') T.patrol = Math.max(T.patrol || 0, Math.round(num(r.saved, 0, 6)));
    run('UPDATE users SET stats=? WHERE id=?', JSON.stringify(T), uid); out.news.push(...goalAdd(uid, add, map, full), ...achUp(uid, T)); const x = addXp(uid, out.xp); Object.assign(out, { sc, l: x.l }); return out;
  });
}
/** a battle is over: one line in everybody's history, a little extra, and it counts for the goals */
export function matchEnd(md, map, L) {
  return tx(() => { const m = Number(run('INSERT INTO matches(md,map,at) VALUES(?,?,?)', md, map, Date.now()).lastInsertRowid), e = eco(), A = e[md] || e.duel, o = {}; L.forEach((p, i) => { if (!p.uid) return; run('INSERT INTO played(match,user,score,place,won,team) VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING', m, p.uid, p.s, i + 1, p.w, p.tm || 0); const u = user(p.uid); if (!u) return; const T = J(u.stats, {}); T.battles = (T.battles || 0) + 1; if (p.w === 1) T.wins = (T.wins || 0) + 1; run('UPDATE users SET stats=? WHERE id=?', JSON.stringify(T), p.uid); const pow = payRide(p.uid, A[md === 'jam' ? Math.min(A.length - 1, i) : p.w ? 0 : 1]), xp = p.w === 1 ? 60 : 25; addXp(p.uid, xp); o[p.id] = { pow, xp, news: [...goalAdd(p.uid, { battles: 1 }, null, 0), ...achUp(p.uid, T)] }; }); return o; });
}
/* ---- the small things the browser reports. Each one has its own rule, and what it pays comes from the server's list */
const cnt = (uid, src) => { const t0 = new Date(); t0.setHours(0, 0, 0, 0); return one('SELECT count(*) c, coalesce(sum(n),0) s FROM ledger WHERE user=? AND src=? AND at>=?', uid, src, t0.getTime()); };
export function award(uid, src, ref, n) {
  const e = eco(), s = String(ref || ''); let m; const u = user(uid);
  if (src === 'star' && (m = /^st-([a-z]+)([012])$/.exec(s)) && MAPS[m[1]]) { const b = one('SELECT score FROM bests WHERE user=? AND map=?', uid, m[1]); return b && (m[2] !== '2' || b.score >= MAPS[m[1]].s3) || m[2] === '1' ? grant(uid, e.star, 'star', s) : 0; }
  if (src === 'spot' && (m = /^sp-([a-z]+)([0-4])$/.exec(s)) && MAPS[m[1]]) { let v = grant(uid, e.spot, 'spot', s); if (v && once(uid, 'sp-' + m[1] + '%') === 5) v += grant(uid, e.spots5, 'spot', 'sq-' + m[1]); return v; }
  if (src === 'chal' && (m = /^ch-([a-z]+)([012])$/.exec(s)) && GAME.chs.includes(m[1]) && (m[2] === '0' || one("SELECT 1 x FROM ledger WHERE user=? AND src='chal' AND ref=?", uid, 'ch-' + m[1] + (m[2] - 1)))) return grant(uid, e.chal[+m[2]], 'chal', s);
  if (src === 'flags') return cnt(uid, 'flags').c < 8 ? grant(uid, e.flags, 'flags') : 0;
  if (src === 'snow') { const c = cnt(uid, 'snow'); return grant(uid, Math.min(num(n, 0, e.present[1]), 60 - c.s), 'snow'); }
  if (src === 'gift') { const d = new Date(), x = d.getMonth() === 11 && d.getDate() >= 24 && d.getDate() <= 26, v = Date.now() - u.created > 0 ? grant(uid, x ? e.xmas : e.gift, 'gift', 'gf-' + today()) : 0; if (v && x) put(uid, 'h1', 'gift'); return v; }
  if (src === 'tut') return grant(uid, e.tut, 'tut', 'tut');
  return 0;
}
/** a second chance after the avalanche, or anything else that costs a bit during a ride */
export const spendSmall = (uid, n) => charge(uid, num(n, 1, 1600, 50), 'go');

/* ---- what you wear has to be yours */
const KS = ['jk', 'pt', 'ht', 'gg', 'gv', 'bt', 'fc', 'ex', 's', 'sb', 'pl', 't', 'o'], FREE = { jk: 'j40', pt: 'p40', ht: 'h40', gg: 'g0', gv: 'v0', bt: 'k0', fc: 'f0', ex: 'e0', s: 's40', sb: 'b0', pl: 'l0', t: 't0', o: 'o0' };
export function wearOk(uid, w) { const set = uid ? owned(uid) : new Set(), o = {}; w = w && typeof w === 'object' ? w : {}; for (const k of KS) { const v = w[k]; o[k] = IT[v] && IT[v].k === k && hasIt(set, v) ? v : FREE[k]; } o.r = w.r === 'board' ? 'board' : 'ski'; o.g = w.g === 'girl' ? 'girl' : 'boy'; for (const k of ['h', 'b']) o[k] = /^[a-z0-9]{1,10}$/i.test(w[k] || '') ? w[k] : k === 'h' ? 'short' : 'none'; for (const k of ['c', 'k', 'jc', 'pc']) o[k] = Math.floor(num(w[k], 0, 30)); return o; }
/* the game's names for the slots, as they travel between players */
export const wire = o => ({ jk: o.jk, pt: o.pt, ht: o.ht, gg: o.gg, v: o.gv, w: o.bt, f: o.fc, e: o.ex, s: o.s, sb: o.sb, l: o.pl, r: o.r, o: o.o, g: o.g, h: o.h, c: o.c, k: o.k, b: o.b, jc: o.jc, pc: o.pc });

/* ---- everything the game needs to know about you when it starts */
export const best = uid => Object.fromEntries(all('SELECT map,score,trick,pts,at FROM bests WHERE user=?', uid).map(r => [r.map, { s: r.score, t: r.trick, p: r.pts, at: r.at }]));
export function history(uid, n = 30) { return all('SELECT m.id,m.md,m.map,m.at,p.score,p.place,p.won FROM played p JOIN matches m ON m.id=p.match WHERE p.user=? ORDER BY m.id DESC LIMIT ?', uid, n).map(r => ({ m: r.md, r: r.map, s: r.score, w: r.won, t: r.at, o: all('SELECT u.name n,p.score s FROM played p JOIN users u ON u.id=p.user WHERE p.match=? AND p.user<>?', r.id, uid).map(q => [q.n, q.s]) })); }
const mask = m => m ? m.replace(/^(.).*(@.*)$/, (_, a, b) => a + '•••' + b) : '';
export function state(u) {
  const o = [...owned(u.id)]; return { id: u.id, n: u.name, mail: mask(u.email), mailOk: !!u.email_ok, wait: waiting(u), parent: mask(u.parent), minor: isMinor(u), pw: !!u.pass, google: !!u.google, role: u.role, made: u.created, pow: u.pow, bought: u.paid, xp: u.xp, lp: u.lvl_paid, own: o, wear: J(u.wear, {}), prefs: J(u.prefs, {}), tt: J(u.stats, {}), bests: best(u.id), gl: goals(u.id), once: all('SELECT ref FROM ledger WHERE user=? AND ref IS NOT NULL AND src IN (\'star\',\'spot\',\'chal\',\'ach\',\'gift\',\'tut\')', u.id).map(r => r.ref), mt: history(u.id), lg: all('SELECT at,n,src,ref FROM ledger WHERE user=? ORDER BY id DESC LIMIT 60', u.id).reverse().map(r => [r.at, r.n, r.src, r.ref || '']), pass: u.pass_s,
    gifts: all('SELECT g.id,g.item,g.at,u.name n FROM gifts g LEFT JOIN users u ON u.id=g.a WHERE g.b=? AND g.seen=0 ORDER BY g.at', u.id) };
}
/** the public side of somebody */
export function card(u, full) { const T = J(u.stats, {}), b = best(u.id); return { id: u.id, n: u.name, l: level(u.xp).l, o: wire(wearOk(u.id, J(u.wear, {}))), ...(full ? { since: u.created, runs: T.runs || 0, wins: T.wins || 0, battles: T.battles || 0, trick: T.btrick || 0, bests: Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v.s])) } : {}) }; }
/** the best on a mountain, everybody or only friends */
export function board(map, uid, only) { const F = uid ? new Set(all('SELECT CASE WHEN a=?1 THEN b ELSE a END f FROM friends WHERE a=?1 OR b=?1', uid).map(r => r.f)) : new Set(); if (uid) F.add(uid); const L = only ? [...F].map(f => one('SELECT b.user,b.score,b.trick,b.at,b.rec IS NOT NULL r,u.name,u.xp FROM bests b JOIN users u ON u.id=b.user WHERE b.map=? AND b.user=?', map, f)).filter(Boolean).sort((a, b) => b.score - a.score) : all('SELECT b.user,b.score,b.trick,b.at,b.rec IS NOT NULL r,u.name,u.xp FROM bests b JOIN users u ON u.id=b.user WHERE b.map=? AND u.banned=0 ORDER BY b.score DESC LIMIT 50', map); const me = uid && one('SELECT score FROM bests WHERE user=? AND map=?', uid, map); return { L: L.slice(0, 50).map((r, i) => ({ i: i + 1, id: r.user, n: r.name, l: level(r.xp).l, s: r.score, t: r.trick, at: r.at, r: r.r, me: r.user === uid ? 1 : 0 })), me: me ? { s: me.score, i: one('SELECT count(*) n FROM bests b JOIN users u ON u.id=b.user WHERE b.map=? AND b.score>? AND u.banned=0', map, me.score).n + 1 } : null }; }
/** a recording as the game makes it, taken apart and put together again, so only numbers and names of tricks get through */
export function keepRec(uid, map, score, rec) {
  if (!MAPS[map] || typeof rec !== 'string' || rec.length > 60000) throw new Oops('That recording can\'t be kept.'); let o; try { o = JSON.parse(rec); } catch { throw new Oops('That recording can\'t be kept.'); } if (!o || o.v !== 1 || typeof o.b !== 'string' || o.b.length > 48000 || !/^[A-Za-z0-9+/=]+$/.test(o.b)) throw new Oops('That recording can\'t be kept.');
  const n = (v, m) => Math.round(num(v, 0, m)), c = (Array.isArray(o.c) ? o.c : []).slice(0, 90).filter(Array.isArray).map(q => [Math.round(num(q[0], 0, 900) * 100) / 100, n(q[1], 1e7), okName(q[2]), n(q[3], 1e6)]), w = o.o && typeof o.o === 'object' ? wire(wearOk(uid, { ...o.o, gv: o.o.v, bt: o.o.w, fc: o.o.f, ex: o.o.e, pl: o.o.l })) : {};
  return { ok: run('UPDATE bests SET rec=? WHERE user=? AND map=? AND score=?', JSON.stringify({ v: 1, n: n(o.n, 1500), b: o.b, c, s: n(score, 1e7), k: n(o.k, 1e6), bn: okName(o.bn), w: Date.now(), o: w }), uid, map, Math.round(num(score, 0, 1e7))).changes };
}
export const recOf = (uid, map) => { const r = one('SELECT rec FROM bests WHERE user=? AND map=?', uid, map); return r ? r.rec : null; };
export { need, level, rank, MAPS, IT, ST };
