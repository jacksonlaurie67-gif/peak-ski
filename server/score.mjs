// what a trick is worth. The same sums as in the game, worked out again here from what really happened: how far it turned, how long it was in the air, which grabs, how clean it came down.
// The browser never tells the server how many points it got, only what was done
import { readFileSync } from 'node:fs';
export const GAME = JSON.parse(readFileSync(new URL('./game.json', import.meta.url), 'utf8'));
// plain tables: a name like "constructor" finds nothing in them
for (const k of ['items', 'sets', 'maps', 'modes', 'holds']) GAME[k] = Object.assign(Object.create(null), GAME[k]);
const HB = GAME.holds, TKM = GAME.tkm;
const num = (v, a, b, d = 0) => typeof v === 'number' && Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : d;
const int = (v, a, b, d = 0) => Math.round(num(v, a, b, d));

/** the plain value of a jump trick: spins, flips, grabs, rock taps, landed backwards or not */
export function air(r) {
  const F = r.bk + r.fr + r.sf, h = r.hs, gs = r.gs.filter(g => g.t > .06 || g.t === 0).slice(0, 3), kd = (F > 0) + (h > 0) + (gs.length > 0) + (r.tp > 0);
  if (!kd) return { pts: 0, kinds: [] };
  const ck = F > 0 && h >= 2, sp = 40 * h * (1 + .12 * Math.max(0, h - 2)), fp = (r.fr * 120 + r.bk * 100 + r.sf * 130) * (1 + .45 * Math.max(0, F - 1));
  let pts = (ck ? (sp + fp) * 1.25 + 60 : sp + fp) + 95 * r.tp * (1 + .3 * (r.tp - 1));
  for (const g of r.gs) pts += HB[g.id].p * (.35 + .65 * Math.min(1.3, g.t / .75));
  pts *= 1 + .4 * (kd - 1) + .15 * Math.max(0, gs.length - 1);
  if (r.sw && (F || h)) pts *= 1.2;
  // two tricks count as the same trick when they have the same name
  const same = [r.sw && (F || h) ? 's' : '', r.tp, ck ? (r.sf > r.bk + r.fr ? 'l' : r.bk > r.fr ? 'b' : 'c') + F + '.' + h : F ? ((r.bk > 0) + (r.fr > 0) + (r.sf > 0) > 1 ? 'mix' : (r.sf ? 'l' : r.bk ? 'b' : 'f') + F) + (h ? '.1' : '') : h || '', ...gs.map(g => g.id)].join('|');
  return { pts: Math.round(pts * TKM / 5) * 5, same, kinds: [F > 0 && 'f', h > 0 && 's', r.tp > 0 && 't', gs.length > 0 && 'g'].filter(Boolean) };
}
/** what a trick is called. The name is always made here, so nobody can write anything into it */
const MUL = ['', '', 'Double ', 'Triple ', 'Quad '], RAIL = /^(?:Wall ride|Log slide(?: \d{2,4})?|Rail \d{2,4}|(?:50-50|Switch 50-50|Lipslide|Boardslide)(?: to (?:50-50|switch 50-50|lipslide|boardslide))?)$/, BUT = /^(?:Nose|Tail|Nose to tail|Tail to nose) butter(?: \d{3,4})?$/;
export function nameOf(o, board) {
  if (o.k === 'b') return BUT.test(o.key) ? o.key : 'Butter'; if (o.k !== 't') return RAIL.test(o.key) ? o.key : o.k === 'w' ? 'Wall ride' : 'Rail slide';
  const F = o.bk + o.fr + o.sf, h = o.hs, hn = g => (board && HB[g.id].b) || HB[g.id].n, G = o.gs.filter(g => g.t > .06 || g.t === 0).slice(0, 3).map((g, i) => i ? hn(g).toLowerCase() : hn(g)).join(' to '), m = MUL[F] ?? F + 'x ', n = [];
  if (F && h >= 2) n.push(m + (o.sf > o.bk + o.fr ? 'Flatspin' : o.bk > o.fr ? 'Bio' : 'Cork') + ' ' + h * 180);
  else if (F) { n.push((o.bk > 0) + (o.fr > 0) + (o.sf > 0) > 1 ? 'Flip combo' : m + (F > 1 ? (o.sf ? 'side flip' : o.bk ? 'backflip' : 'frontflip') : o.sf ? 'Side flip' : o.bk ? 'Backflip' : 'Frontflip')); if (h) n.push('180'); } else if (h) n.push(String(h * 180));
  if (G) n.push(G); if (o.sw && (F || h)) n.unshift('Switch'); if (o.tp) n.unshift((o.tp > 1 ? 'Double rock' : 'Rock') + ' tap' + (n.length ? ',' : '')); return n.join(' ') || 'Jump';
}
/* the only words a trick can be made of. Anything else that claims to be a trick is just called "Trick" */
const WORDS = new Set(`switch double triple quad flatspin bio cork flip combo side backflip frontflip rock tap to wall ride log slide rail lipslide boardslide nose tail butter jump 50-50 ${Object.values(HB).map(h => h.n + ' ' + (h.b || '')).join(' ')}`.toLowerCase().split(/\s+/).filter(Boolean));
export const okName = n => { n = String(n || '').slice(0, 60).trim(); return n && n.toLowerCase().split(/[\s,]+/).every(w => WORDS.has(w) || /^\d{1,4}x?$/.test(w)) ? n : n ? 'Trick' : ''; };
/** one trick as the browser describes it, checked field by field against what a body can do. null when it makes no sense */
export function clean(x) {
  if (!x || typeof x !== 'object') return null;
  const t = num(x.t, 0, 900, -1); if (t < 0) return null;
  const o = { t, k: x.k, key: String(x.key || '').slice(0, 60), ln: int(x.ln, 0, 9999) };
  if (x.k === 't') {
    Object.assign(o, { at: num(x.at, 0, 5.2), bk: int(x.bk, 0, 9), fr: int(x.fr, 0, 9), sf: int(x.sf, 0, 9), hs: int(x.hs, 0, 24), sw: x.sw ? 1 : 0, tp: int(x.tp, 0, 4), g: int(x.g, 0, 2, 1), rl: x.rl ? 1 : 0, lk: x.lk ? 1 : 0, nv: int(x.nv, 0, 6) });
    o.gs = (Array.isArray(x.gs) ? x.gs : []).slice(0, 6).filter(g => Array.isArray(g) && HB[g[0]]).map(g => ({ id: g[0], t: num(g[1], 0, o.at + .1) }));
    // nobody turns faster than the fastest setup in the game allows, with a little room for rounding
    if (o.bk + o.fr + o.sf > o.at * 2.05 + .75 || o.hs > (o.at * 3.9 + .8) * 2) return null;
  } else if (x.k === 'r' || x.k === 'w') {
    Object.assign(o, { dt: num(x.dt, 0, 9), rp: num(x.rp, 0, 6000), b: x.b ? 1 : 0 });
    if (o.rp > o.dt * 330 + 45 * 4 * (o.dt * 2.4 + 1.5) + 60) return null;
  } else if (x.k === 'b') {
    Object.assign(o, { dt: num(x.dt, 0, 12), h: int(x.h, 0, 40), two: x.two ? 1 : 0, c: x.c ? 1 : 0 });
    if (o.h > (o.dt * 2.2 + .8) * 2) return null;
  } else return null;
  return o;
}
export const newScore = board => ({ board: board ? 1 : 0, name: '', sc: 0, used: {}, ln: -1, n: 0, v: new Set(), lt: -99, best: 0, bn: '', tr: 0, rl: 0, bu: 0, air: 0, spin: 0, falls: 0, last: -1, bad: 0, flips: { back: 0, front: 0 }, spins: 0, grabs: 0, corks: 0, multi: 0, perfect: 0, gset: new Set(), longest: 0 });
/** adds one trick to a run and says what it was worth */
export function add(S, x) {
  // a trick can't have started before the last one was over
  const o = clean(x); if (!o || o.t < S.last - .01 || (o.k === 't' ? o.at : o.dt) > o.t - Math.max(0, S.last) + .4) { S.bad++; return 0; } S.last = o.t;
  let base = 0, kinds, key = o.key, mult = 1;
  if (o.k === 't') {
    const a = air(o); base = a.pts; kinds = a.kinds; if (!base) return 0;
    for (const g of o.gs) S.gset.add(g.id);
    mult = (o.rl ? 1.15 : [1.3, 1.1, .55][o.g]) * (1 + .05 * Math.min(6, S.gset.size)) * (o.lk ? 1.2 : 1);
    key = 't' + a.same;
    S.tr++; S.air = Math.max(S.air, o.at); S.spin = Math.max(S.spin, o.hs * 180); S.flips.back += o.bk; S.flips.front += o.fr; S.spins += o.hs >> 1; S.grabs += o.gs.length; if (o.bk + o.fr + o.sf > 0 && o.hs >= 2) S.corks++; if (kinds.length > 1) S.multi++; if (o.g === 0 && !o.rl) S.perfect++;
  } else if (o.k === 'b') {
    base = TKM * (20 + 85 * Math.min(3, o.dt) + 70 * o.h) * (o.two ? 1.35 : 1) * (o.c ? 1.15 : 1); kinds = ['b']; S.bu++; key = 'b' + o.key;
  } else { base = o.rp * TKM * (o.b ? 1.15 : 1); kinds = [o.k]; S.rl++; key = o.k + o.key; }
  // the line: it lives as long as you keep linking, and it can't outlive the time a link takes
  if (o.ln !== S.ln || o.t - S.lt > 13) { S.ln = o.ln; S.n = 0; S.v = new Set(); }
  S.lt = o.t; const c = S.used[key] || 0, v = [1, .8, .65, .5, .4][Math.min(4, c)]; S.used[key] = c + 1; S.n++; S.longest = Math.max(S.longest, S.n); for (const k of kinds) S.v.add(k);
  const m = Math.min(5, 1 + .25 * Math.max(0, S.n - 1) + .25 * Math.max(0, S.v.size - 1)), pts = Math.round(base * mult * v * m / 5) * 5;
  S.sc += pts; S.name = nameOf(o, S.board); if (pts > S.best) { S.best = pts; S.bn = S.name; } return pts;
}
/** a fall costs points and ends the line. The better your rank, the more */
export function fall(S, lvl) { S.falls++; const hd = Math.min(1, Math.min(1.25, (lvl - 1) / 15)), c = Math.min(Math.round(S.sc), 100 + Math.round(S.sc * (.03 + .07 * hd) / 10) * 10); S.sc = Math.max(0, S.sc - c); S.ln = -2; S.n = 0; S.v = new Set(); return c; }
/** anything that can happen in a run: a trick, a fall, or one of the few other things that give points */
export function event(S, x, lvl) {
  if (!x || typeof x !== 'object') return 0;
  if (x.k === 'x') { S.last = Math.max(S.last, num(x.t, 0, 900)); return -fall(S, lvl); }
  if (x.k === '+') { const n = x.w === 'av' && (S.av = (S.av || 0) + 1) <= 2 ? 500 : x.w === 'flag' && (S.fl = (S.fl || 0) + 1) <= 40 ? int(x.n, 0, 250) : 0; S.sc += n; return n; }
  return add(S, x);
}
/** a whole run from its list. dur is how long it took by the server's own clock when that is known */
export function whole(L, lvl, full, board) { const S = newScore(board); for (const x of (Array.isArray(L) ? L : []).slice(0, 400)) event(S, x, lvl); const bonus = finish(S, full); return { S, bonus }; }
/** a clean run is worth a tenth more */
export function finish(S, full) { let b = 0; if (full && !S.falls && S.tr + S.rl >= 3) { b = Math.max(200, Math.round(S.sc * .1 / 50) * 50); S.sc += b; } return b; }
export const need = l => 200 + 150 * (l - 1);
export function level(xp) { let l = 1, x = xp; while (x >= need(l)) { x -= need(l); l++; } return { l, x, n: need(l) }; }
export const rank = l => { const i = Math.min(5, Math.floor((l - 1) / 3)); return GAME.ranks[i] + ' ' + (l - i * 3); };
