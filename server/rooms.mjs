// who is here and who rides together. The server is the host of every session: it puts people together, starts the rides, adds up the points and says who has won
import { GAME, newScore, event, whole, level } from './score.mjs';
import { rideEnd, matchEnd, state, wire, wearOk } from './game.mjs';
import { one, run, id } from './db.mjs';
import { user, waiting } from './auth.mjs';
import { log } from './config.mjs';

const { modes: MD, maps: MAPS } = GAME, now = () => Date.now() / 1000, isB = m => m === 'duel' || m === 'team', J = s => { try { return JSON.parse(s) || {}; } catch { return {}; } };
export const GMAPS = ['aspen', 'park', 'sun'], GMODES = ['open']; // what a guest can do with others
const JR = 3, KEEP = 15, ROOMS = 4000;
export const peers = new Map(), rooms = new Map();
export const say = (p, o) => { if (p.ws) p.ws.send(o); };
export const friendsOf = uid => one('SELECT group_concat(f) l FROM (SELECT CASE WHEN a=?1 THEN b ELSE a END f FROM friends WHERE a=?1 OR b=?1)', uid)?.l?.split(',') || [];
const areFriends = (a, b) => { const [x, y] = [a, b].sort(); return !!one('SELECT 1 x FROM friends WHERE a=? AND b=?', x, y); }, blocked = (a, b) => !!one('SELECT 1 x FROM blocks WHERE (a=?1 AND b=?2) OR (a=?2 AND b=?1)', a, b);
// the outside hears about a change through this, so friends see where you are. Set in ws.mjs
export const on = { state: () => {}, me: () => {} };

/* ---- somebody who is connected. If the line breaks, everything waits a little while for them to come back */
export function arrive(ws, who) {
  let p = peers.get(who.id); const back = !!p;
  if (p) { if (p.ws && p.ws !== ws) { p.ws.send({ t: 'away' }); p.ws.end(4001, 'somewhere else'); } } else { p = { id: who.id, uid: who.guest ? '' : who.id, guest: !!who.guest, room: null, st: 'lobby', w: '', ride: null, asked: new Map(), at: now(), n: '', l: 1, o: {}, em: 0 }; peers.set(p.id, p); }
  p.ws = ws; p.off = 0; fresh(p, who); if (!back) on.state(p, 'on'); return p;
}
/** name, level and clothes as the database knows them */
export function fresh(p, who) { const u = p.uid ? (who && who.name && who.xp !== undefined ? who : user(p.uid)) : who; if (!u) return; if (p.uid) { p.n = u.name; p.l = level(u.xp).l; p.o = wire(wearOk(p.uid, J(u.wear))); p.wait = waiting(u); } else if (u.name) { p.n = u.name; p.l = 1; p.o = wire(wearOk('', {})); p.wait = false; } }
export function dress(p, o) { p.o = wire(o); if (p.room) p.room.tell(); }
export function gone(ws) { for (const p of peers.values()) if (p.ws === ws) { p.ws = null; p.off = now(); if (p.room) p.room.tell(); return; } }
function forget(p) { if (p.room) p.room.leave(p); peers.delete(p.id); on.state(p, 'off'); }

/* ---- a session ---- */
class Room {
  constructor(md, rs, o = {}) { this.i = id(7); this.M = []; this.n = 0; this.D = {}; this.inv = new Set(); this.made = now(); this.H = { md, rs, x: 0, v: o.v ? 1 : 0, f: o.f ? 1 : 0, k: 0, st: 0, c: 0, e: 0, sd: 1 + Math.floor(Math.random() * 990), l: 1, cu: '', rn: 0, b: {}, mv: '', T: null }; this.t0 = this.tf = this.go = this.tr = this.jt = this.jd = 0; this.dirty = 0; this.q = []; rooms.set(this.i, this); }
  get md() { return MD[this.H.md]; }
  mem(p) { return this.M.find(m => m.p === p); }
  /** pt keeps people together who came together */
  add(p, o = {}) { if (p.room && p.room !== this) p.room.leave(p); if (this.mem(p)) return; this.M.push({ p, j: ++this.n, y: o.y ? 1 : 0, d: null, pt: o.pt || p.id }); p.room = this; p.st = 'lobby'; p.w = ''; p.ride = null; this.inv.delete(p.id); this.tell(); on.state(p); }
  leave(p) {
    const m = this.mem(p); if (!m) return; const H = this.H; this.M = this.M.filter(q => q !== m); p.room = null; p.st = 'lobby'; p.w = '';
    if (H.st === 1 && isB(H.md) && !m.d && p.ride) this.D[p.id] = { ...sum(p.ride.S, H.k), id: p.id, uid: p.uid, n: p.n, l: p.l, o: p.o, gone: 1 };
    p.ride = null; say(p, { t: 'ses', s: null }); on.state(p); if (!this.M.length) { rooms.delete(this.i); return; } if (H.st !== 1) this.unset(); this.tell();
  }
  unset() { this.t0 = 0; this.H.c = 0; }
  /** something changed: everybody hears it as soon as whatever is going on right now is done */
  tell() { if (this.dirty) return; this.dirty = 1; setImmediate(() => { if (this.dirty && this.M.length) this.send(); }); }
  /** the leader is whoever came first. Everybody hears the same list */
  send() { this.dirty = 0; const h = this.M.reduce((a, m) => a.j < m.j ? a : m, this.M[0]); this.M.sort((a, b) => (b === h) - (a === h) || a.j - b.j); const s = { i: this.i, H: this.H, D: this.D, M: this.M.map(m => ({ id: m.p.id, g: m.p.guest ? 1 : 0, n: m.p.n, l: m.p.l, o: m.p.o, j: m.j, y: m.y, d: m.d, h: m === h ? 1 : 0, st: m.p.st, w: m.p.w, z: m.p.ws ? 0 : 1 })) }; for (const m of this.M) say(m.p, { t: 'ses', s }); }
  lead(p) { return this.M.length && this.M.reduce((a, m) => a.j < m.j ? a : m, this.M[0]).p === p; }
  cast(o, not) { for (const m of this.M) if (m.p !== not) say(m.p, o); }
  /* what a session needs before it can start */
  need() { return isB(this.H.md) ? this.md.mx : this.md.mn; }
  fits(n = 1) { const H = this.H; return this.M.length + n <= this.md.mx && (!isB(H.md) || H.st !== 1); }
  start() {
    const H = this.H; H.k++; H.st = 1; H.c = 0; H.e = 0; H.sd = 1 + Math.floor(Math.random() * 990); H.l = Math.max(1, Math.round(this.M.reduce((a, m) => a + m.p.l, 0) / this.M.length)); this.t0 = this.tf = this.tr = 0; this.go = now(); this.D = {};
    for (const m of this.M) { m.y = 0; m.d = null; m.p.ride = null; m.p.seen = 0; }
    if (H.md === 'team') { /* people who came together ride together */const G = new Map(); for (const m of this.M) { if (!G.has(m.pt)) G.set(m.pt, []); G.get(m.pt).push(m.p.id); } const L = [...G.values()].sort((a, b) => b.length - a.length).flat(); H.T = Object.fromEntries(L.map((q, i) => [q, i < 2 ? 0 : 1])); } else H.T = null;
    if (H.md === 'jam') { H.b = {}; H.rn = 1; H.cu = this.M.slice().sort((a, b) => a.j - b.j)[0].p.id; this.jt = now(); this.jd = 0; }
    this.tell(); for (const m of this.M) on.state(m.p);
  }
  /* what the host does, four times a second */
  tick(t) {
    const H = this.H, M = this.M;
    if (H.st === 1 && isB(H.md)) {
      for (const m of M) if (!m.d && t - Math.max(this.go, m.p.seen || 0) > 14) { m.d = sum(m.p.ride && m.p.ride.k === H.k ? m.p.ride.S : null, H.k); this.tell(); }
      const dn = M.filter(m => m.d); if (dn.length && !this.tf) this.tf = t;
      // half a minute after the first one is down it is over for everybody
      if (this.tf && t - this.tf > 30 && H.e !== H.k) { H.e = H.k; this.tell(); }
      if (dn.length === M.length || this.tf && t - this.tf > 38) { if (!this.tr) this.tr = t + 1.1; if (t >= this.tr) this.done(); }
    } else if (H.st === 1 && H.md === 'jam') this.jam(t);
    else if (H.st !== 1 && !['crew', 'open'].includes(H.md)) {
      const n = M.length, ok = isB(H.md) ? n === this.md.mx : n >= this.md.mn;
      if (ok && M.every(m => m.y && m.p.ws)) { if (!this.t0) this.t0 = t + (H.st === 2 ? 1.6 : 3.4); const c = Math.max(1, Math.ceil(this.t0 - t)); if (c !== H.c) { H.c = c; this.tell(); } if (t >= this.t0) this.start(); } else if (H.c || this.t0) { this.unset(); this.tell(); }
    }
  }
  /* one rides, everybody else watches. Three rounds, in the order people came in */
  jam(t) {
    const H = this.H, L = this.M.slice().sort((a, b) => a.j - b.j), c = this.M.find(m => m.p.id === H.cu), put = s => { (H.b[H.cu] ||= []).push(s); this.tell(); }, done = c && c.d && c.d.k === H.k;
    const lost = !c || !done && (t - Math.max(this.jt, c.p.seen || 0) > 14 || t - this.jt > 130);
    if (done && !this.jd) { this.jd = t + 4.2; put(c.d.s); } if (!lost && !(this.jd && t >= this.jd)) return; if (lost && c) put(c.p.ride && c.p.ride.k === H.k ? Math.round(c.p.ride.S.sc) : 0);
    const need = r => L.filter(m => (H.b[m.p.id] || []).length < r); let q = need(H.rn); if (!q.length && H.rn < JR) { H.rn++; q = need(H.rn); }
    if (!q.length || this.M.length < 2) { this.done(); return; }
    H.cu = q[0].p.id; H.k++; this.jt = t; this.jd = 0; for (const m of this.M) { m.p.ride = null; m.p.seen = 0; } this.tell();
  }
  /* it is over: write it down, pay everybody, and show the winners */
  done() {
    const H = this.H; H.st = 2; H.e = H.k; this.tr = this.tf = 0; let L;
    if (H.md === 'jam') L = Object.entries(H.b).map(([q, b]) => { const m = this.M.find(x => x.p.id === q); return m ? { id: q, uid: m.p.uid, s: Math.max(0, ...b) } : null; }).filter(Boolean).sort((a, b) => b.s - a.s);
    else { for (const m of this.M) this.D[m.p.id] = { ...(m.d || sum(null, H.k)), id: m.p.id, uid: m.p.uid, n: m.p.n, l: m.p.l, o: m.p.o }; L = Object.values(this.D).sort((a, b) => b.s - a.s); }
    if (H.md === 'team') { const S = [0, 0]; for (const q of L) S[H.T[q.id] ?? 1] += q.s; for (const q of L) { q.tm = H.T[q.id] ?? 1; q.w = S[0] === S[1] ? 2 : S[q.tm] > S[1 - q.tm] ? 1 : 0; } } else for (const q of L) q.w = q.s === L[0].s ? L.length > 1 && L[1].s === L[0].s ? 2 : 1 : 0;
    if (L.length > 1) { const o = matchEnd(H.md, H.rs, L); for (const q of L) { const p = peers.get(q.id); if (p) { say(p, { t: 'won', ...(o[q.id] || {}) }); if (p.uid) on.me(p.uid); } } }
    for (const m of this.M) { m.y = 0; m.p.st = 'lobby'; m.p.w = ''; m.p.ride = null; on.state(m.p); } this.tell();
  }
}
/* a run in the few numbers the others see */
const sum = (S, k, x = 0) => S ? { k, s: Math.round(S.sc), t: S.tr, r: S.rl, b: S.best, bn: S.bn, a: Math.round(S.air * 100) / 100, f: S.falls, sp: S.spin, x } : { k, s: 0, t: 0, r: 0, b: 0, bn: '', a: 0, f: 0, sp: 0, x };

/* ---- finding, making and joining sessions ---- */
const okMap = (p, rs) => MAPS[rs] && (!p.guest || GMAPS.includes(rs)) ? rs : p.guest ? GMAPS[0] : 'aspen';
/** nobody rides with a child whose parent hasn't said yes, and guests only get the open mountain */
function may(p, md) { if (!MD[md] || md === 'solo') return 'That mode doesn\'t exist.'; if (p.wait) return 'You can ride with others as soon as your parent has said yes.'; if (p.guest && !GMODES.includes(md)) return 'Make a free account to ride battles and sessions with friends.'; return ''; }
const apart = (p, r) => r.M.some(m => p.uid && m.p.uid && blocked(p.uid, m.p.uid));
export function open(p, md, o = {}) { const e = may(p, md); if (e) return e; if (rooms.size >= ROOMS) return 'It\'s very busy right now. Try again in a minute.'; const r = new Room(md, okMap(p, o.rs), { v: MD[md].pv || o.v, f: o.f }); r.add(p, { y: o.y }); if (md === 'open') r.start(); return ''; }
export function find(p, md, rs) {
  const e = may(p, md); if (e) return e; rs = okMap(p, rs); const mine = p.room;
  // together with your group: the group stays, and riders are looked for
  if (mine && mine.M.length > 1) { if (!mine.lead(p)) return 'Only the first one in the group can do that.'; return set(p, { md, v: 0 }); }
  const L = [...rooms.values()].filter(r => r !== mine && r.H.md === md && !r.H.v && r.fits() && (md === 'open' || md === 'jam' || r.H.f) && (!p.guest || GMAPS.includes(r.H.rs)) && !apart(p, r)).sort((a, b) => (b.H.rs === rs) - (a.H.rs === rs) || b.M.length - a.M.length || a.made - b.made);
  if (L.length) { L[0].add(p, { y: 1 }); return ''; } return open(p, md, { rs, f: 1, y: 1 });
}
/** go to a session you were invited to, or to your friend's */
export function join(p, i) {
  const r = rooms.get(String(i)); if (!r) return 'That session is over.'; if (r.mem(p)) return ''; const e = may(p, r.H.md); if (e) return e;
  if (!r.fits()) return r.H.st === 1 && isB(r.H.md) ? 'They are in the middle of a battle.' : 'That session is full.'; if (apart(p, r)) return 'That session is over.';
  const asked = r.inv.has(p.id), pal = p.uid && r.M.some(m => m.p.uid && areFriends(p.uid, m.p.uid)); if (r.H.v && !asked && !pal) return 'You need an invitation for that session.';
  r.add(p, { y: isB(r.H.md) || r.H.md === 'jam' ? 1 : 0, pt: asked ? r.inv.by?.get(p.id) : pal ? r.M.find(m => m.p.uid && areFriends(p.uid, m.p.uid)).pt : undefined }); return '';
}
export function leave(p) { if (p.room) p.room.leave(p); return ''; }
/** a new plan for everybody in the session. Only the leader can do it */
export function set(p, o) {
  const r = p.room; if (!r) return 'You are not in a session.'; if (!r.lead(p)) return 'Only the first one in the group can do that.'; const H = r.H; if (H.st === 1 && isB(H.md)) return 'Finish the battle first.';
  const md = o.md && MD[o.md] && o.md !== 'solo' ? o.md : H.md; for (const m of r.M) { const e = may(m.p, md); if (e) return m.p === p ? e : m.p.n + ' can\'t ride that yet.'; } if (r.M.length > MD[md].mx) return `${MD[md].n} is for ${MD[md].mx} riders, and you are ${r.M.length}.`;
  const v = MD[md].pv ? 1 : o.v !== undefined ? o.v ? 1 : 0 : H.md === md ? H.v : 1; Object.assign(H, { md, rs: o.rs && MAPS[o.rs] && r.M.every(m => okMap(m.p, o.rs) === o.rs) ? o.rs : H.rs, v, st: 0, c: 0, cu: '', b: {}, f: 0, T: null }); r.D = {}; r.t0 = 0; for (const m of r.M) { m.y = 0; m.d = null; m.p.st = 'lobby'; m.p.ride = null; if (!v || md === 'team') m.pt = r.i; } /* whoever looks for more riders is ready already. When everybody is here, each one says so */H.f = v || md === 'crew' || r.M.length >= MD[md].mx ? 0 : 1; if (H.f && r.M.length < r.need()) r.mem(p).y = 1; if (md === 'open') r.start(); r.tell(); return '';
}
export function ready(p, y) { const r = p.room, m = r && r.mem(p); if (!m) return ''; y = y ? 1 : 0; if (r.H.st === 1 && isB(r.H.md)) return ''; if (m.y !== y) { m.y = y; r.tell(); } return ''; }
export function start(p) { const r = p.room; if (!r) return ''; if (!r.lead(p)) return 'Only the first one in the group can do that.'; if (!['crew', 'open'].includes(r.H.md) || r.H.st === 1) return ''; r.start(); return ''; }
/** still looking after a battle: a new opponent for the same thing */
export function again(p) { const r = p.room; if (!r || r.H.st === 1) return ''; if (!r.lead(p)) return ''; Object.assign(r.H, { st: 0, f: 1, v: 0 }); r.mem(p).y = 1; r.tell(); return ''; }
/** invite friends. If you are alone you open a session for all of you */
export function ask(p, ids) {
  if (p.guest) return 'Make a free account to invite friends.'; if (p.wait) return 'You can invite friends as soon as your parent has said yes.'; let r = p.room; if (!r) { const e = open(p, 'crew', { rs: p.rs }); if (e) return e; r = p.room; }
  let n = 0, last = ''; for (const q of [...new Set(ids)].slice(0, 8)) {
    const f = peers.get(String(q)); if (!f || !f.ws || f === p || r.mem(f)) { last = 'That player isn\'t here right now.'; continue; } if (!(p.uid && f.uid && areFriends(p.uid, f.uid)) && !(f.room && f.room === p.was)) { last = 'You can only invite friends.'; continue; }
    if (blocked(p.uid, f.uid)) { last = 'That player isn\'t here right now.'; continue; } const e = may(f, r.H.md); if (e) { last = f.n + ' can\'t ride with others yet.'; continue; } if (now() - (f.asked.get(p.id) || 0) < 8) { last = 'You just asked ' + f.n + '.'; continue; }
    f.asked.set(p.id, now()); r.inv.add(f.id); (r.inv.by ||= new Map()).set(f.id, r.mem(p).pt); say(f, { t: 'ask', i: r.i, f: { id: p.id, n: p.n, l: p.l, o: p.o }, H: { md: r.H.md, rs: r.H.rs } }); n++;
  } return n ? '' : last;
}
/** one against one, right now, against somebody you ride with or a friend */
export function duel(p, qid) {
  const f = peers.get(String(qid)), was = p.room; const e = may(p, 'duel'); if (e) return e; if (!f || !f.ws) return 'That player isn\'t here right now.'; if (f.guest) return f.n + ' is only visiting and can\'t battle yet.'; const near = was && f.room === was; if (!near && !(f.uid && areFriends(p.uid, f.uid))) return 'You can only challenge friends and people you ride with.';
  if (now() - (f.asked.get(p.id) || 0) < 8) return 'You just asked ' + f.n + '.'; const x = open(p, 'duel', { rs: was ? was.H.rs : p.rs, v: 1, y: 1 }); if (x) return x; const r = p.room; f.asked.set(p.id, now()); r.inv.add(f.id); say(f, { t: 'ask', i: r.i, f: { id: p.id, n: p.n, l: p.l, o: p.o }, H: { md: 'duel', rs: r.H.rs } }); say(p, { t: 'bk', i: was ? was.i : '' }); return '';
}

/* ---- on the hill ---- */
const vec = s => Array.isArray(s) && s.length === 17 && s.every(v => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e6);
/** a ride begins. From here on every trick is counted */
export function go(p, m) {
  const r = p.room, H = r && r.H, k = r && m.i === r.i + '.' + H.k ? H.k : 0, lvl = k ? H.l : p.l; p.rs = MAPS[m.rs] ? m.rs : p.rs;
  // in a battle everybody gets one run per start, no second tries
  if (k && isB(H.md) && p.ride && p.ride.k === k) return; if (k && H.md === 'jam' && (H.cu !== p.id || p.ride && p.ride.k === k)) return;
  p.ride = { i: k ? m.i : '', k, S: newScore(p.o.r === 'board'), t0: now(), lvl, md: String(m.md || 'free').slice(0, 8) }; if (k) p.seen = now(); state1(p, 'run', '');
}
export function state1(p, st, w) { if (p.st === st && p.w === w) return; p.st = st; p.w = w; if (p.room) p.room.tell(); on.state(p); }
export function runs(p, m) { const r = p.room, R = p.ride; if (!r || !R || !R.k || R.i !== m.i || !vec(m.s)) return; p.seen = now(); r.q.push([p.id, m.i, num(m.w, 0, 1e7), Math.round(R.S.sc), m.e ? 1 : 0, m.s]); if (!r.qt) r.qt = setTimeout(() => { r.qt = 0; const q = r.q; r.q = []; for (const x of r.M) { if (x.p.st === 'lobby' || !x.p.ws) continue; const L = q.filter(s => s[0] !== x.p.id); if (L.length) x.p.ws.send({ t: 'r', L }); } }, 30); }
const num = (v, a, b, d = 0) => typeof v === 'number' && Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : d;
export function trick(p, x) { const R = p.ride; if (!R || !x || typeof x !== 'object') return; if (num(x.t, 0, 1e5, 1e9) > now() - R.t0 + 4) return; const b = event(R.S, x, R.lvl); if (b > 0 && x.k !== '+' && p.room && R.k) p.room.cast({ t: 'ev', id: p.id, n: R.S.name, p: b }, p); }
/** the ride is over. What counts is the list of what happened, worked out again from the beginning */
export function end(p, m) {
  const R = p.ride, r = p.room, t = now(), k = R && R.k && r && m.i === r.i + '.' + r.H.k ? r.H.k : 0, lvl = R ? R.lvl : p.l, dur = num(m.dur, 0, 900), md = ['free', 'run', 'patrol', 'expl', 'chal'].includes(m.md) ? m.md : 'free'; let out = null;
  // nobody can have ridden longer than they were away
  const since = R ? t - R.t0 : p.last ? t - p.last : 1e9; if (dur > since + 6) { log('ride refused: too long', p.n); return { e: 'time' }; } p.last = t;
  const jam = !!k && r.H.md === 'jam', full = !!m.full && (md !== 'free' || dur >= (jam ? 7 : MAPS[m.rs] ? MAPS[m.rs].len / 56 : 1e9)), W = md === 'free' ? whole(m.T, lvl, full, p.o.r === 'board') : null; if (W && W.S.last > dur + 3) return { e: 'time' };
  if (p.uid) { try { out = rideEnd(p.uid, { ...m, md, dur, full, part: jam || m.part }, W && W.S); } catch (e) { log('ride refused', p.n, e.message); return { e: e.message }; } p.l = out.l; }
  if (k) { const x = r.mem(p), hi = Math.max(x.d ? x.d.hi || 0 : 0, Math.round(W ? W.S.sc : 0)); if (!isB(r.H.md) || !x.d) x.d = { ...sum(W && W.S, k), hi }; if (R) R.over = 1; r.tell(); }
  if (p.ride === R) { p.ride = null; } if (!k || !isB(r.H.md) && r.H.md !== 'jam') state1(p, 'lobby', ''); return { out, sc: W ? Math.round(W.S.sc) : 0 };
}
/** one of the few fixed things people can say */
export function word(p, i) { i = Math.floor(num(i, 0, GAME.phr - 1)); if (!p.room || now() - p.em < .8) return; p.em = now(); p.room.cast({ t: 'em', id: p.id, i }, p); }

/* ---- the clock of all sessions ---- */
let mt = 0;
/** two groups that look for the same thing become one, when they fit together. First on the same mountain, after a few seconds on any */
function match(t) { const L = [...rooms.values()].filter(r => r.H.f && !r.H.v && r.H.st !== 1 && r.M.length && r.M.length < r.md.mx).sort((a, b) => a.made - b.made), used = new Set(); for (const a of L) { if (used.has(a)) continue; for (const b of L) { if (b === a || used.has(b) || b.H.md !== a.H.md || a.M.length + b.M.length > a.md.mx || a.H.st === 1 || b.H.st === 1) continue; if (a.H.rs !== b.H.rs && t - Math.max(a.made, b.made) < 3.5) continue; if (b.M.some(m => apart(m.p, a))) continue; for (const m of b.M.slice()) { const y = m.y, pt = m.pt; a.add(m.p, { y, pt }); } rooms.delete(b.i); used.add(b); used.add(a); break; } } }
export function tick() { const t = now(); for (const p of [...peers.values()]) if (!p.ws && t - p.off > KEEP) forget(p); if (t - mt > 1) { mt = t; match(t); } for (const r of [...rooms.values()]) try { r.tick(t); } catch (e) { log('session broke', e.stack); rooms.delete(r.i); for (const m of r.M) { m.p.room = null; say(m.p, { t: 'ses', s: null }); } } }
/** how many are where, for the pages where you pick what to do */
export function activity() { const a = { md: {}, w: {}, rs: {}, n: 0 }; for (const p of peers.values()) if (p.ws) a.n++; for (const r of rooms.values()) { const n = r.M.length, H = r.H; if (H.v) { a.rs[H.rs] = (a.rs[H.rs] || 0) + n; continue; } a.md[H.md] = (a.md[H.md] || 0) + n; a.rs[H.rs] = (a.rs[H.rs] || 0) + n; if (H.f && H.st !== 1 && n < r.md.mx) a.w[H.md] = (a.w[H.md] || 0) + n; } return a; }
/** where somebody is, in words for their friends */
export function where(p) { if (!p) return null; const r = p.room, H = r && r.H, m = H && MAPS[H.rs].n; return { st: p.ws ? 'on' : 'away', s: !H ? p.st === 'run' ? 'Skiing alone' + (p.rs && MAPS[p.rs] ? ' at ' + MAPS[p.rs].n : '') : 'In the lobby' : H.st === 1 ? isB(H.md) ? 'In a battle at ' + m : H.md === 'jam' ? 'In a trick session at ' + m : 'Skiing at ' + m : isB(H.md) || H.md === 'jam' ? 'Getting ready for a ' + (H.md === 'duel' ? '1v1' : H.md === 'team' ? '2v2' : 'trick session') : 'In a group at ' + m, i: r && r.fits() ? r.i : '', md: H ? H.md : '' }; }
export { state };
