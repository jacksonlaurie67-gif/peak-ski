// one file on disk holds everything. SQLite is part of Node, so there is nothing to install
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, rmSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { cfg, log } from './config.mjs';

mkdirSync(cfg.data, { recursive: true });
export const db = new DatabaseSync(process.env.DB_FILE || path.join(cfg.data, 'peak.db'));
db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=4000;
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, email TEXT UNIQUE COLLATE NOCASE, email_ok INTEGER NOT NULL DEFAULT 0, pass TEXT, google TEXT UNIQUE,
  born INTEGER, parent TEXT, parent_ok INTEGER NOT NULL DEFAULT 0, role TEXT NOT NULL DEFAULT 'player', banned INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, seen INTEGER NOT NULL DEFAULT 0,
  xp INTEGER NOT NULL DEFAULT 0, pow INTEGER NOT NULL DEFAULT 0 CHECK(pow>=0), paid INTEGER NOT NULL DEFAULT 0 CHECK(paid>=0), lvl_paid INTEGER NOT NULL DEFAULT 1, wear TEXT NOT NULL DEFAULT '{}', prefs TEXT NOT NULL DEFAULT '{}', stats TEXT NOT NULL DEFAULT '{}', pass_s TEXT NOT NULL DEFAULT '', tour INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, user TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, created INTEGER NOT NULL, last INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user);
CREATE TABLE IF NOT EXISTS tokens(id TEXT PRIMARY KEY, user TEXT REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL, data TEXT, exp INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS inv(user TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, item TEXT NOT NULL, src TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(user,item)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS ledger(id INTEGER PRIMARY KEY, user TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, at INTEGER NOT NULL, n INTEGER NOT NULL, src TEXT NOT NULL, ref TEXT, bal INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS ledger_user ON ledger(user,id);
CREATE UNIQUE INDEX IF NOT EXISTS ledger_once ON ledger(user,src,ref) WHERE ref IS NOT NULL;
CREATE TABLE IF NOT EXISTS friends(a TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, b TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, at INTEGER NOT NULL, PRIMARY KEY(a,b)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS friends_b ON friends(b);
CREATE TABLE IF NOT EXISTS asks(a TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, b TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, at INTEGER NOT NULL, PRIMARY KEY(a,b)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS asks_b ON asks(b);
CREATE TABLE IF NOT EXISTS blocks(a TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, b TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, at INTEGER NOT NULL, PRIMARY KEY(a,b)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS gifts(id TEXT PRIMARY KEY, a TEXT REFERENCES users(id) ON DELETE SET NULL, b TEXT REFERENCES users(id) ON DELETE SET NULL, item TEXT NOT NULL, pow INTEGER NOT NULL, at INTEGER NOT NULL, seen INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS gifts_b ON gifts(b,seen); CREATE INDEX IF NOT EXISTS gifts_a ON gifts(a,at);
CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY, user TEXT REFERENCES users(id) ON DELETE SET NULL, sku TEXT NOT NULL, pow INTEGER NOT NULL, cents INTEGER NOT NULL, cur TEXT NOT NULL, status TEXT NOT NULL, test INTEGER NOT NULL, stripe TEXT UNIQUE, intent TEXT, payer TEXT NOT NULL DEFAULT 'self', created INTEGER NOT NULL, paid INTEGER, back INTEGER, taken INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS orders_user ON orders(user,created); CREATE INDEX IF NOT EXISTS orders_intent ON orders(intent);
CREATE TABLE IF NOT EXISTS hooks(id TEXT PRIMARY KEY, kind TEXT NOT NULL, at INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS bests(user TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, map TEXT NOT NULL, score INTEGER NOT NULL, trick TEXT, pts INTEGER, at INTEGER NOT NULL, rec TEXT, PRIMARY KEY(user,map)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS bests_map ON bests(map,score);
CREATE TABLE IF NOT EXISTS matches(id INTEGER PRIMARY KEY, md TEXT NOT NULL, map TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS played(match INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE, user TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, score INTEGER NOT NULL, place INTEGER NOT NULL, won INTEGER NOT NULL, team INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(match,user)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS played_user ON played(user,match);
CREATE TABLE IF NOT EXISTS goals(user TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, per TEXT NOT NULL, i INTEGER NOT NULL, v INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(user,per,i)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS rides(id TEXT PRIMARY KEY, at INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS reports(id INTEGER PRIMARY KEY, a TEXT, b TEXT, why TEXT NOT NULL, at INTEGER NOT NULL, done INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, a TEXT, what TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID;`);

const cache = new Map();
/** a prepared statement, made once */
export const q = sql => { let s = cache.get(sql); if (!s) cache.set(sql, s = db.prepare(sql)); return s; };
export const one = (sql, ...a) => q(sql).get(...a), all = (sql, ...a) => q(sql).all(...a), run = (sql, ...a) => q(sql).run(...a);
let depth = 0;
/** all of it or none of it */
export function tx(f) {
  if (depth) return f();
  db.exec('BEGIN IMMEDIATE'); depth++;
  try { const r = f(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } finally { depth--; }
}
export const id = (n = 12) => { const A = 'abcdefghijkmnpqrstuvwxyz23456789'; return [...randomBytes(n)].map(b => A[b & 31]).join(''); };
export const setting = (k, d = null) => { const r = one('SELECT v FROM settings WHERE k=?', k); try { return r ? JSON.parse(r.v) : d; } catch { return d; } };
export const setSetting = (k, v) => run('INSERT INTO settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', k, JSON.stringify(v));
export const audit = (a, what) => run('INSERT INTO audit(a,what,at) VALUES(?,?,?)', a, String(what).slice(0, 400), Date.now());

/** a copy of the whole database for every day of the week, on the same disk */
export function backup() {
  const f = path.join(cfg.data, `backup-${new Date().getUTCDay()}.db`);
  try { rmSync(f, { force: true }); db.exec(`VACUUM INTO '${f.replace(/'/g, "''")}'`); log('backup written', path.basename(f)); } catch (e) { log('backup failed', e.message); }
}
/** what nobody needs any more */
export function sweep() {
  const t = Date.now();
  run('DELETE FROM tokens WHERE exp<?', t - 864e5); run('DELETE FROM sessions WHERE last<?', t - 60 * 864e5); run('DELETE FROM hooks WHERE at<?', t - 90 * 864e5); run('DELETE FROM rides WHERE at<?', t - 7 * 864e5); run("DELETE FROM goals WHERE replace(per,'w','')<?", new Date(t - 30 * 864e5).toISOString().slice(0, 10));
  run("UPDATE orders SET status='expired' WHERE status='open' AND created<?", t - 864e5);
}
