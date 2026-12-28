// the owner's menu. Nothing in here runs unless the account that asks is the owner's and its password was typed in again a short while ago. Everything that is done here is written down
import { statSync } from 'node:fs';
import path from 'node:path';
import { cfg, missing, log } from './config.mjs';
import { one, all, run, tx, audit, id } from './db.mjs';
import { Oops, user, checkPass, logoutAll, goodName, freeName, ageOf } from './auth.mjs';
import { GAME, level, need } from './score.mjs';
import { eco, over, setEco, owned, free, IT, ST, state } from './game.mjs';
import { mode, refund, trouble } from './pay.mjs';
import { peers, rooms, activity, on, say } from './rooms.mjs';

const OPEN = 30 * 60e3, tries = new Map(), t0 = Date.now(), DAY = 864e5;
export const isOwner = u => !!u && u.role === 'owner';
/** the password again, before the menu opens. It stays open for half an hour on this one connection */
export async function unlock(p, u, pass) {
  const k = tries.get(u.id) || { n: 0, at: 0 }; if (Date.now() - k.at > 15 * 60e3) k.n = 0; if (k.n >= 6) throw new Oops('Too many wrong passwords. Try again in 15 minutes.', 429);
  if (!u.pass) throw new Oops('Give your account a password first, in Settings under Account.', 403); if (!await checkPass(String(pass || ''), u.pass)) { k.n++; k.at = Date.now(); tries.set(u.id, k); audit(u.id, 'wrong password at the owner menu'); throw new Oops('That isn\'t your password.', 401, 'pass'); } tries.delete(u.id); p.key = Date.now() + OPEN; audit(u.id, 'opened the owner menu'); return { ok: 1 };
}
const some = q => { const u = user(String(q || '')); if (!u) throw new Oops('There is no player like that.', 404); return u; }, n0 = (v, a, b) => { v = Number(v); if (!Number.isFinite(v)) throw new Oops('That isn\'t a number.'); return Math.round(Math.min(b, Math.max(a, v))); }, usd = c => Math.round(c) / 100;
const small = u => ({ id: u.id, n: u.name, l: level(u.xp).l, pow: u.pow, on: peers.get(u.id)?.ws ? 1 : 0, ban: u.banned, role: u.role, at: u.seen, made: u.created });
const full = u => { const o = [...owned(u.id)]; return { ...small(u), xp: u.xp, own: o, bought: u.paid, mail: u.email || '', mailOk: u.email_ok, parent: u.parent || '', parentOk: u.parent_ok, age: u.born ? ageOf(u) : null, google: u.google ? 1 : 0, orders: all('SELECT id,sku,pow,cents,cur,status,test,created FROM orders WHERE user=? ORDER BY created DESC LIMIT 30', u.id).map(o1 => ({ ...o1, usd: usd(o1.cents) })), lg: all('SELECT at,n,src,ref,bal FROM ledger WHERE user=? ORDER BY id DESC LIMIT 60', u.id), gifts: all('SELECT g.item,g.at,g.pow,a.name a,b.name b FROM gifts g LEFT JOIN users a ON a.id=g.a LEFT JOIN users b ON b.id=g.b WHERE g.a=?1 OR g.b=?1 ORDER BY g.at DESC LIMIT 30', u.id), reports: all('SELECT r.id,r.why,r.at,r.done,u.name n FROM reports r LEFT JOIN users u ON u.id=r.a WHERE r.b=? ORDER BY r.at DESC LIMIT 20', u.id) }; };
const book = (uid, n) => { const b = user(uid).pow; run("INSERT INTO ledger(user,at,n,src,ref,bal) VALUES(?,?,?,'admin',NULL,?)", uid, Date.now(), n, b); };

const DO = {
  /* what is going on right now */
  now(u) { const S = (a, b) => one("SELECT coalesce(sum(cents),0) c, count(*) n FROM orders WHERE status IN ('paid','part') AND test=? AND paid>?", a, b), A = activity(), t = Date.now(), T = cfg.testPay ? 1 : 0; return { online: A.n, guests: [...peers.values()].filter(p => p.guest && p.ws).length, rooms: rooms.size, md: A.md, users: one('SELECT count(*) n FROM users').n, today: one('SELECT count(*) n FROM users WHERE created>?', t - DAY).n, seen: one('SELECT count(*) n FROM users WHERE seen>?', t - DAY).n, mode: mode(), sold: [S(T, t - DAY), S(T, t - 7 * DAY), S(T, 0)].map(q => ({ usd: usd(q.c), n: q.n })), reports: one('SELECT count(*) n FROM reports WHERE done=0').n }; },
  me: u => full(user(u.id)),
  /* players */
  find(u, m) { const q = String(m.w || '').trim(); if (!q) return all('SELECT * FROM users ORDER BY seen DESC LIMIT 30').map(small); const e = q.replace(/[\\%_]/g, '\\$&'); return all("SELECT * FROM users WHERE name LIKE ?1 ESCAPE '\\' OR id=?2 OR email=?2 OR parent=?2 ORDER BY seen DESC LIMIT 40", '%' + e + '%', q.toLowerCase()).map(small); },
  player: (u, m) => full(some(m.id)),
  /** give anything to anybody: POW, a rank, one piece, or everything. Also the other way round */
  give(u, m) {
    const x = some(m.id || u.id), w = []; tx(() => {
      if (m.pow !== undefined || m.set !== undefined) { const n = m.set !== undefined ? n0(m.set, 0, 1e8) - x.pow : Math.max(-x.pow, n0(m.pow, -1e8, 1e8)); if (x.pow + n > 1e9) throw new Oops('That is more POW than anybody could ever spend.'); if (n) { run('UPDATE users SET pow=pow+?, paid=min(paid,pow+?) WHERE id=?', n, n, x.id); book(x.id, n); w.push((n > 0 ? '+' : '') + n + ' POW'); } }
      if (m.lvl !== undefined) { const l = n0(m.lvl, 1, 99); let xp = 0; for (let i = 1; i < l; i++) xp += need(i); run('UPDATE users SET xp=?, lvl_paid=max(lvl_paid,?) WHERE id=?', xp, l, x.id); w.push('level ' + l); }
      const put = i => run("INSERT INTO inv(user,item,src,at) VALUES(?,?,'admin',?) ON CONFLICT DO NOTHING", x.id, i, Date.now());
      if (m.item) { if (!IT[m.item] || free(m.item)) throw new Oops('There is no such thing.', 404); if (one('SELECT 1 x FROM inv WHERE user=? AND item=?', x.id, m.item)) { run('DELETE FROM inv WHERE user=? AND item=?', x.id, m.item); w.push('took ' + IT[m.item].n); } else { put(m.item); w.push('gave ' + IT[m.item].n); } }
      if (m.all) { for (const i in IT) if (!free(i)) put(i); w.push('gave every piece there is'); }
      if (w.length) audit(u.id, `${x.name}: ${w.join(', ')}`);
    }); on.me(x.id); if (x.id !== u.id && w.length) { const p = peers.get(x.id); if (p && (m.pow > 0 || m.item || m.all)) say(p, { t: 'note', k: 'given' }); } return full(user(x.id));
  },
  ban(u, m) { const x = some(m.id); if (isOwner(x)) throw new Oops('The owner can\'t be locked out.', 409); run('UPDATE users SET banned=? WHERE id=?', m.on ? 1 : 0, x.id); if (m.on) { logoutAll(x.id); const p = peers.get(x.id); if (p && p.ws) { p.ws.send({ t: 'out', why: 'This account is closed.' }); p.ws.end(4003, 'closed'); } } audit(u.id, (m.on ? 'locked out ' : 'let back in ') + x.name); return full(user(x.id)); },
  /** a new, harmless name for somebody with a bad one */
  name(u, m) { const x = some(m.id); let n = m.n ? goodName(m.n) : 'Skier' + (1000 + Math.floor(Math.random() * 9000)); while (!freeName(n)) { if (m.n) throw new Oops('Somebody already has that name.', 409); n = 'Skier' + Math.floor(Math.random() * 1e6); } run('UPDATE users SET name=? WHERE id=?', n, x.id); audit(u.id, `renamed ${x.name} to ${n}`); on.me(x.id); return full(user(x.id)); },
  /** the owner can share this menu with one more account, or take it back */
  role(u, m) { const x = some(m.id); if (x.id === u.id) throw new Oops('You can\'t take the menu away from yourself.', 409); if (m.on && (!x.pass || x.banned)) throw new Oops('That account needs a password first.', 409); if (m.on && x.name.toLowerCase() !== String(m.sure || '').trim().toLowerCase()) throw new Oops('Type the name exactly to make sure.', 400, 'sure'); run('UPDATE users SET role=? WHERE id=?', m.on ? 'owner' : 'player', x.id); audit(u.id, (m.on ? 'opened the owner menu for ' : 'closed the owner menu for ') + x.name); const p = peers.get(x.id); if (p) p.key = 0; on.me(x.id); return full(user(x.id)); },
  /* selling */
  orders(u, m) { return all("SELECT o.*,u.name n FROM orders o LEFT JOIN users u ON u.id=o.user WHERE o.status NOT IN ('open','expired') OR ?1 ORDER BY o.created DESC LIMIT 100", m.all ? 1 : 0).map(o => ({ id: o.id, uid: o.user, n: o.n || 'deleted account', pow: o.pow, usd: usd(o.cents), cur: o.cur, s: o.status, test: o.test, at: o.created, by: o.payer })); },
  async refund(u, m) { await refund(m.id, u.id); return DO.orders(u, {}); },
  /* reports from players */
  reports: () => all('SELECT r.id,r.why,r.at,r.b,b.name n,b.banned ban,a.name a FROM reports r LEFT JOIN users a ON a.id=r.a LEFT JOIN users b ON b.id=r.b WHERE r.done=0 AND b.id IS NOT NULL ORDER BY r.at DESC LIMIT 100'),
  done(u, m) { run('UPDATE reports SET done=1 WHERE id=?', n0(m.id, 0, 1e12)); return DO.reports(); },
  /* the shop: prices, what is hidden, what is in the window, and what playing pays */
  shop: () => ({ eco: { ...eco() }, over: over(), base: GAME.eco }),
  setShop(u, m) { setEco(m.o && typeof m.o === 'object' ? m.o : {}, u.id); for (const p of peers.values()) say(p, { t: 'eco', o: over() }); return DO.shop(); },
  /* what is still missing, and how the server is doing */
  setup() { let size = 0; try { size = statSync(process.env.DB_FILE || path.join(cfg.data, 'peak.db')).size; } catch {} return { missing: [...missing(), ...(trouble.t ? [['STRIPE', trouble.t]] : [])], mode: mode(), url: cfg.url, hook: cfg.url + '/stripe/hook', google: cfg.url + '/auth/google/back', up: Date.now() - t0, size, mem: process.memoryUsage().rss, node: process.version, secret: cfg.secretSet ? 1 : 0, mail: cfg.mailOn ? 1 : 0, googleOn: cfg.googleOn ? 1 : 0 }; },
  log: () => all('SELECT a.what,a.at,u.name n FROM audit a LEFT JOIN users u ON u.id=a.a ORDER BY a.id DESC LIMIT 120'),
};
/** the only way in */
export async function owner(p, m) {
  const u = p.uid && user(p.uid); if (!isOwner(u)) { log('somebody without the right asked for the owner menu', p.n); throw new Oops('There is nothing here.', 404); }
  if (m.do === 'unlock') return unlock(p, u, m.pass); if (!p.key || p.key < Date.now()) throw new Oops('Type your password to open the owner menu.', 423); p.key = Date.now() + OPEN; const f = Object.hasOwn(DO, m.do) && DO[m.do]; if (!f) throw new Oops('There is nothing here.', 404); return f(u, m);
}
void id; void ST; void state;
