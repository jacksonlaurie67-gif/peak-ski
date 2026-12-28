// the live line between the game and the server: a small WebSocket server of our own (RFC 6455), and what every message does
import { createHash, randomInt } from 'node:crypto';
import { cfg, log } from './config.mjs';
import { one, all, run } from './db.mjs';
import { Oops, user, waiting } from './auth.mjs';
import { buy, gift, award, spendSmall, wearOk, state, board, recOf, keepRec, over } from './game.mjs';
import * as R from './rooms.mjs';
import * as F from './social.mjs';
import * as P from './pay.mjs';
import { owner, isOwner } from './admin.mjs';

export const VERSION = { v: 'dev' };
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11', MAX = 160 * 1024, socks = new Set(), perIp = new Map();

/* ---- one connection ---- */
class Sock {
  constructor(s, ip) { this.s = s; this.ip = ip; this.buf = Buffer.alloc(0); this.part = null; this.open = true; this.at = Date.now(); this.n = 160; this.b = 5e5; this.q = 40; this.t = Date.now(); this.bad = 0; socks.add(this); perIp.set(ip, (perIp.get(ip) || 0) + 1);
    s.setNoDelay(true); s.on('data', d => { try { this.read(d); } catch (e) { log('line broke', e.message); this.end(1011, ''); } }); s.on('close', () => this.close()); s.on('error', () => this.close()); }
  frame(op, b) { const n = b.length, h = n < 126 ? Buffer.from([128 | op, n]) : n < 65536 ? Buffer.from([128 | op, 126, n >> 8, n & 255]) : (() => { const x = Buffer.alloc(10); x[0] = 128 | op; x[1] = 127; x.writeBigUInt64BE(BigInt(n), 2); return x; })(); if (this.open) { this.s.write(h); this.s.write(b); } }
  send(o) { if (!this.open) return; const w = this.s.writableLength; /* a slow phone gets fewer pictures of the others, never fewer results */if (w > 131072 && (o.t === 'r' || o.t === 'act')) return; if (w > 4e6) { this.s.destroy(); return; } this.s.cork(); this.frame(1, Buffer.from(JSON.stringify(o))); this.s.uncork(); }
  end(code, why) { if (!this.open) return; const b = Buffer.alloc(2 + Buffer.byteLength(why)); b.writeUInt16BE(code, 0); b.write(why, 2); this.frame(8, b); this.open = false; this.s.end(); setTimeout(() => this.s.destroy(), 2000).unref(); this.close(); }
  close() { if (this.shut) return; this.shut = 1; this.open = false; socks.delete(this); const n = (perIp.get(this.ip) || 1) - 1; if (n) perIp.set(this.ip, n); else perIp.delete(this.ip); R.gone(this); }
  read(d) {
    this.at = Date.now(); this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
    for (;;) {
      const b = this.buf; if (b.length < 2) return; const fin = b[0] & 128, op = b[0] & 15, mask = b[1] & 128; let n = b[1] & 127, o = 2; if (b[0] & 112 || !mask) { this.end(1002, ''); return; }
      if (n === 126) { if (b.length < 4) return; n = b.readUInt16BE(2); o = 4; } else if (n === 127) { if (b.length < 10) return; const L = b.readBigUInt64BE(2); if (L > BigInt(MAX)) { this.end(1009, ''); return; } n = Number(L); o = 10; }
      if (n > MAX) { this.end(1009, ''); return; } if (b.length < o + 4 + n) return; const k = b.subarray(o, o + 4), p = Buffer.from(b.subarray(o + 4, o + 4 + n)); for (let i = 0; i < n; i++) p[i] ^= k[i & 3]; this.buf = b.subarray(o + 4 + n);
      if (op === 8) { this.end(1000, ''); return; } if (op === 9) { this.frame(10, p); continue; } if (op === 10) continue;
      if (op === 0) { if (!this.part) { this.end(1002, ''); return; } this.part.push(p); } else if (op === 1) { if (this.part) { this.end(1002, ''); return; } this.part = [p]; } else { this.end(1003, ''); return; }
      if (this.part.reduce((a, q) => a + q.length, 0) > MAX) { this.end(1009, ''); return; } if (!fin) continue; const m = Buffer.concat(this.part); this.part = null; this.got(m);
    }
  }
  /* nobody can flood the server: messages, bytes and questions all have a budget that fills up again */
  got(m) { const t = Date.now(), e = (t - this.t) / 1000; this.t = t; this.n = Math.min(160, this.n + e * 50); this.b = Math.min(5e5, this.b + e * 7e4); this.q = Math.min(40, this.q + e * 10); this.n--; this.b -= m.length; if (this.n < 0 || this.b < 0) { if (++this.bad > 300) this.end(1008, 'too much'); return; }
    let o; try { o = JSON.parse(m.toString('utf8')); } catch { this.bad += 20; return; } if (!o || typeof o !== 'object' || typeof o.t !== 'string') return; const f = Object.hasOwn(IN, o.t) && IN[o.t]; if (f) try { f(this, o); } catch (x) { log('message', o.t, x.stack); } }
}

/** somebody wants a line. Only pages of this website may open one */
export function upgrade(req, s, who, ip) {
  const no = (c, t) => { s.write(`HTTP/1.1 ${c} ${t}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); s.destroy(); }; const h = req.headers, key = h['sec-websocket-key'];
  if (!/websocket/i.test(h.upgrade || '') || h['sec-websocket-version'] !== '13' || !key) return no(400, 'Bad Request'); let from = ''; try { from = new URL(h.origin || '').host; } catch {} if (from !== h.host && from !== new URL(cfg.url).host) return no(403, 'Forbidden'); if (!who) return no(401, 'Unauthorized'); if (socks.size >= 5000 || (perIp.get(ip) || 0) >= 60) return no(503, 'Busy');
  s.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash('sha1').update(key + GUID).digest('base64')}\r\n\r\n`); const c = new Sock(s, ip); c.who = who; return c;
}

/* ---- what the game can say ---- */
const wd = v => String(v || '').slice(0, 40);
const IN = {
  hello(c, m) { if (c.p) return; const w = c.who.guest ? c.who : user(c.who.id); if (!w || w.banned) { c.send({ t: 'out', why: 'Log in again.' }); c.end(4003, ''); return; } const p = c.p = R.arrive(c, w); p.key = 0; if (R.GMAPS && !p.rs) p.rs = 'aspen';
    c.send({ t: 'hi', v: VERSION.v, id: p.id, guest: p.guest ? 1 : 0, n: p.n, me: p.uid ? state(w) : null, own: isOwner(w) ? 1 : 0, fr: p.uid ? F.list(p.uid) : null, pay: p.uid ? P.store(w) : null, eco: over(), act: R.activity(), mail: cfg.mailOn ? 1 : 0 }); if (p.room) p.room.tell(); else c.send({ t: 'ses', s: null }); if (p.uid) run('UPDATE users SET seen=? WHERE id=?', Date.now(), p.uid); },
  run(c, m) { if (c.p) R.runs(c.p, m); }, go(c, m) { if (c.p) R.go(c.p, m); }, trick(c, m) { if (c.p) R.trick(c.p, m.x); }, y(c, m) { if (c.p) R.ready(c.p, m.y); }, em(c, m) { if (c.p) R.word(c.p, m.i); },
  st(c, m) { const p = c.p; if (!p) return; const s = ['lobby', 'run', 'watch'].includes(m.st) ? m.st : 'lobby'; if (p.st !== 'run' || s !== 'run') R.state1(p, s, s === 'watch' ? wd(m.w) : ''); if (s === 'lobby' && p.ride && !(p.room && p.room.H.st === 1)) p.ride = null; },
  p(c) { c.send({ t: 'p' }); },
  async q(c, m) { const q = Number(m.q), p = c.p; if (!p || !Number.isInteger(q)) return; const back = o => c.send({ t: 'a', q, ...o }); if (--c.q < 0) { back({ e: 'Slow down a little.', c: 429 }); return; }
    try { const f = Object.hasOwn(ASK, m.a) && ASK[m.a]; if (!f) throw new Oops('That doesn\'t exist.', 404); const r = await f(p, m); back({ r: r === undefined ? {} : r }); } catch (e) { if (!(e instanceof Oops)) log('question', m.a, e.stack); back({ e: e instanceof Oops ? e.message : 'Something went wrong. Try again.', c: e.code || 500, ...(e.field ? { f: e.field } : {}) }); } },
};
const acc = p => { if (!p.uid) throw new Oops('Make a free account for that.', 403); const u = user(p.uid); if (!u || u.banned) throw new Oops('Log in again.', 401); return u; }, room = e => { if (e) throw new Oops(e, 409); return {}; };
/* gifts, purchases and the like change what somebody has, so they get the new state right away */
R.on.me = uid => { const p = R.peers.get(uid), u = p && user(uid); if (!u) return; R.fresh(p, u); if (p.ws) p.ws.send({ t: 'me', me: state(u), own: isOwner(u) ? 1 : 0, pay: P.store(u) }); if (p.room) p.room.tell(); };
const ASK = {
  /* sessions */
  find: (p, m) => room(R.find(p, wd(m.md), wd(m.rs))), open: (p, m) => room(R.open(p, wd(m.md), { rs: wd(m.rs), v: m.v, y: m.y })), join: (p, m) => room(R.join(p, wd(m.i))), leave: p => room(R.leave(p)), set: (p, m) => room(R.set(p, { md: m.md && wd(m.md), rs: m.rs && wd(m.rs), v: m.v })), start: p => room(R.start(p)), again: p => room(R.again(p)),
  ask: (p, m) => room(R.ask(p, Array.isArray(m.ids) ? m.ids.map(wd) : [])), duel: (p, m) => room(R.duel(p, wd(m.id))), rs: (p, m) => { p.rs = wd(m.rs); return {}; },
  /* a ride is over. The same ride can only count once, even if it is sent twice */
  end(p, m) { const k = wd(m.id); if (p.uid) { if (!/^[a-z0-9]{6,20}$/i.test(k)) throw new Oops('That ride has no number.'); if (!run('INSERT INTO rides(id,at) VALUES(?,?) ON CONFLICT DO NOTHING', p.uid + '.' + k, Date.now()).changes) return { again: 1 }; } const r = R.end(p, m); if (p.uid) R.on.me(p.uid); return r; },
  /** the recording of a best run, to watch it again or to ride against it. It only stays with exactly the score it belongs to */
  keep: (p, m) => keepRec(acc(p).id, wd(m.map), Number(m.score), m.rec),
  earn(p, m) { const u = acc(p), n = award(u.id, wd(m.src), wd(m.ref), Number(m.n)); if (n) R.on.me(u.id); return { n }; }, spend(p, m) { const u = acc(p); spendSmall(u.id, Number(m.n)); R.on.me(u.id); return {}; },
  /* shop and locker */
  buy(p, m) { const u = acc(p); if (waiting(u)) throw new Oops('You can shop as soon as your parent has said yes.', 403); const r = buy(u.id, wd(m.item)); R.on.me(u.id); return r; },
  gift(p, m) { const u = acc(p), g = gift(u.id, wd(m.to), wd(m.item), wd(m.key)); if (!g.again) { R.on.me(u.id); R.on.me(g.b); const f = R.peers.get(g.b); if (f) R.say(f, { t: 'gift', g: { id: g.id, item: g.item, n: u.name, at: g.at } }); } return { pow: g.pow }; },
  gifts(p) { const u = acc(p); return all('SELECT g.item,g.at,g.pow,g.a=?1 mine,a.name a,b.name b FROM gifts g LEFT JOIN users a ON a.id=g.a LEFT JOIN users b ON b.id=g.b WHERE g.a=?1 OR g.b=?1 ORDER BY g.at DESC LIMIT 60', u.id); }, seen(p, m) { const u = acc(p); run('UPDATE gifts SET seen=1 WHERE id=? AND b=?', String(m.id || '').slice(0, 80), u.id); return {}; },
  /** what somebody owns, only whether, for picking a gift */
  has(p, m) { const u = acc(p); if (F.relOf(u.id, wd(m.id)) !== 'pal') throw new Oops('You can only send gifts to friends.', 403); return all('SELECT item FROM inv WHERE user=?', wd(m.id)).map(r => r.item); },
  wear(p, m) { const o = wearOk(p.uid || '', m.o); if (p.uid) run('UPDATE users SET wear=? WHERE id=?', JSON.stringify(o), p.uid); R.dress(p, o); return {}; },
  save(p, m) { const u = acc(p), j = JSON.stringify(m.j && typeof m.j === 'object' ? m.j : {}); if (j.length > 60000) throw new Oops('That is too much to save.'); run('UPDATE users SET prefs=? WHERE id=?', j, u.id); return {}; },
  /* friends */
  friends: p => F.list(acc(p).id), search: (p, m) => F.search(acc(p).id, m.n), add: (p, m) => F.add(acc(p).id, wd(m.id)), yes: (p, m) => F.yes(acc(p).id, wd(m.id)), no: (p, m) => F.no(acc(p).id, wd(m.id)), drop: (p, m) => F.drop(acc(p).id, wd(m.id)), block: (p, m) => F.block(acc(p).id, wd(m.id)), unblock: (p, m) => F.unblock(acc(p).id, wd(m.id)), report: (p, m) => F.report(acc(p).id, wd(m.id), Number(m.why)),
  card: (p, m) => F.profile(p.uid, wd(m.id)), board: (p, m) => board(wd(m.map), p.uid, !!m.pals), rec: (p, m) => ({ rec: recOf(wd(m.id), wd(m.map)), n: user(wd(m.id))?.name || '' }),
  /* buying POW */
  store: p => P.store(acc(p)), checkout: (p, m) => P.checkout(acc(p), wd(m.sku), m.mail), async paid(p, m) { const u = acc(p), r = await P.look(wd(m.id), u.id); if (r.s === 'paid') R.on.me(u.id); return r; },
  owner,
};

/* ---- the clock: sessions four times a second, how many are online now and then, and lines nobody is on any more */
let last = '';
export function run1() {
  setInterval(R.tick, 250).unref(); setInterval(() => { const a = R.activity(), k = JSON.stringify(a); if (k === last) return; last = k; for (const c of socks) if (c.p) c.send({ t: 'act', act: a }); }, 3000).unref();
  setInterval(() => { const t = Date.now(); for (const c of [...socks]) { if (t - c.at > 50000) { c.s.destroy(); c.close(); } else if (t - c.at > 15000) c.frame(9, Buffer.alloc(0)); if (!c.p && t - c.t > 15000) c.end(1008, ''); } }, 10000).unref();
}
/** ends somebody's line, for example after a new password */
export function kick(uid, why) { const p = R.peers.get(uid); if (p && p.ws) { p.ws.send({ t: 'out', why }); p.ws.end(4003, ''); } }
export const online = () => R.activity().n;
export function stop() { for (const c of [...socks]) { c.send({ t: 'bye' }); c.end(1012, 'restarting'); } }
void randomInt; void one;
