// who is who: accounts, passwords, staying logged in, new passwords, parents, Google
import { scrypt, randomBytes, createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { cfg, log } from './config.mjs';
import { one, all, run, tx, id, audit } from './db.mjs';
import { send } from './mail.mjs';

const kdf = promisify(scrypt), P = { N: 32768, r: 8, p: 1, maxmem: 96 * 1024 * 1024 };
export class Oops extends Error { constructor(msg, code = 400, field = '') { super(msg); this.code = code; this.field = field; } }

/* ---- passwords: never kept, only a slow one-way sum of them with salt */
let busy = 0; const wait = [];
async function slow(f) { if (busy >= 3) await new Promise(r => wait.push(r)); busy++; try { return await f(); } finally { busy--; wait.shift()?.(); } }
export const hashPass = pass => slow(async () => { const s = randomBytes(16); return `s1$${s.toString('base64url')}$${(await kdf(pass.normalize('NFKC'), s, 32, P)).toString('base64url')}`; });
export const checkPass = (pass, h) => slow(async () => { const [v, s, d] = String(h || 's1$AAAAAAAAAAAAAAAAAAAAAA$').split('$'), k = await kdf(String(pass).normalize('NFKC'), Buffer.from(s, 'base64url'), 32, P), w = Buffer.from(d || '', 'base64url'); return v === 's1' && w.length === k.length && timingSafeEqual(w, k); });
const COMMON = new Set('password passwort 12345678 123456789 1234567890 qwertyui qwerty123 11111111 00000000 iloveyou password1 abc12345 letmein1 football baseball princess sunshine superman whatever skiing123 peakpeak'.split(' '));
function goodPass(p, name) { p = String(p || ''); if (p.length < 8) throw new Oops('Use at least 8 characters.', 400, 'pass'); if (p.length > 200) throw new Oops('That is too long.', 400, 'pass'); if (COMMON.has(p.toLowerCase()) || /^(.)\1+$/.test(p) || name && p.toLowerCase() === name.toLowerCase()) throw new Oops('That one is too easy to guess.', 400, 'pass'); return p; }

/* ---- names: short, plain, and nothing nasty. The list is written backwards through the alphabet so nobody has to read it */
const rot = s => s.replace(/[a-z]/g, c => String.fromCharCode((c.charCodeAt(0) - 84) % 26 + 97)), BAD = rot('shpx fuvg phag avttre avttn snttbg qvpx pbpx chffl ovgpu juber fyhg encr ergneq anmv uvgyre crqb cbea frk nany crarf intvan gvggl obbo jnax gjng fcvp xvxr puvax genaal xxx').split(' '),
  RES = new Set('admin administrator mod moderator owner support help peak peakgame system server staff official claude anthropic guest null undefined you'.split(' '));
export const plain = s => s.toLowerCase().replace(/0/g, 'o').replace(/[1!|]/g, 'i').replace(/3/g, 'e').replace(/[4@]/g, 'a').replace(/[5$]/g, 's').replace(/7/g, 't').replace(/[^a-z]/g, '');
export function goodName(n) { n = String(n || '').trim(); if (!/^[A-Za-z0-9](?:[A-Za-z0-9_.-]{1,12})[A-Za-z0-9]$/.test(n)) throw new Oops('3 to 14 letters and numbers. A dot, a dash or _ is fine in the middle.', 400, 'name'); const p = plain(n); if (RES.has(n.toLowerCase()) || BAD.some(b => p.includes(b))) throw new Oops('Please pick another name.', 400, 'name'); return n; }
const goodMail = (m, f = 'email') => { m = String(m || '').trim().toLowerCase(); if (m.length > 200 || !/^[^\s@<>"',;:()]+@[^\s@<>"',;:()]+\.[a-z]{2,}$/.test(m)) throw new Oops('That doesn\'t look like an e-mail address.', 400, f); return m; };
export const freeName = n => !one('SELECT 1 x FROM users WHERE name=?', n);

/* ---- how old somebody can be at most this year. We only ask for the year */
export const ageOf = u => u.born ? new Date().getFullYear() - u.born - 1 : 99, isKid = u => ageOf(u) < 13, isMinor = u => ageOf(u) < 18, waiting = u => isKid(u) && !u.parent_ok;
const goodYear = y => { y = Number(y); const n = new Date().getFullYear(); if (!Number.isInteger(y) || y < n - 110 || y > n - 4) throw new Oops('Which year were you born?', 400, 'born'); if (cfg.minAge && n - y - 1 < cfg.minAge) throw new Oops(`You have to be ${cfg.minAge} for an account. You can still play as a guest.`, 403, 'born'); return y; };

/* ---- staying logged in: a long random key in a cookie that scripts can't read. The database only knows its fingerprint */
const sha = s => createHash('sha256').update(s).digest('base64url'), day = 864e5;
export const user = u => one('SELECT * FROM users WHERE id=?', u);
export function login(u) { const k = randomBytes(32).toString('base64url'), t = Date.now(); run('INSERT INTO sessions(id,user,created,last) VALUES(?,?,?,?)', sha(k), u.id, t, t); run('UPDATE users SET seen=? WHERE id=?', t, u.id); return k; }
export function who(k) { if (!k || k.length > 100) return null; const h = sha(k), s = one('SELECT * FROM sessions WHERE id=?', h); if (!s) return null; const t = Date.now(); if (t - s.last > 60 * day) { run('DELETE FROM sessions WHERE id=?', h); return null; } if (t - s.last > 36e5) run('UPDATE sessions SET last=? WHERE id=?', t, h); const u = user(s.user); return u && !u.banned ? u : null; }
export const logout = k => run('DELETE FROM sessions WHERE id=?', sha(k || ''));
export const logoutAll = uid => run('DELETE FROM sessions WHERE user=?', uid);
/* a guest is only a number in a signed cookie, nothing is stored */
const sig = s => createHmac('sha256', cfg.secret).update(s).digest('base64url').slice(0, 24);
export const guestKey = () => { const g = 'g' + id(10); return g + '.' + sig(g); };
export function guest(k) { const m = /^(g[a-z2-9]{10})\.([\w-]{24})$/.exec(k || ''); return m && timingSafeEqual(Buffer.from(sig(m[1])), Buffer.from(m[2])) ? { id: m[1], guest: 1, name: 'Guest ' + (parseInt(createHash('sha1').update(m[1]).digest('hex').slice(0, 6), 16) % 9000 + 1000), xp: 0 } : null; }

/* ---- links in e-mails work once and not for long */
export function token(kind, uid, data, ms) { const k = randomBytes(32).toString('base64url'); run('INSERT INTO tokens(id,user,kind,data,exp) VALUES(?,?,?,?,?)', sha(k), uid, kind, data ? JSON.stringify(data) : null, Date.now() + ms); return k; }
export function useToken(k, kind, keep) { const t = one('SELECT * FROM tokens WHERE id=? AND kind=?', sha(String(k || '')), kind); if (!t || t.used || t.exp < Date.now()) throw new Oops('This link is too old or was already used.', 410); if (!keep) run('UPDATE tokens SET used=1 WHERE id=?', t.id); return { ...t, data: t.data ? JSON.parse(t.data) : null }; }

export const START = ['o0', 's0', 't0', 'h2'];
function create(o) { const u = { id: id(), t: Date.now() }; try { run('INSERT INTO users(id,name,email,email_ok,pass,google,born,parent,created,seen,role) VALUES(?,?,?,?,?,?,?,?,?,?,?)', u.id, o.name, o.email ?? null, o.email_ok ? 1 : 0, o.pass ?? null, o.google ?? null, o.born, o.parent ?? null, u.t, u.t, 'player'); } catch (e) { if (/users\.name/.test(e.message)) throw new Oops('Somebody already has that name.', 409, 'name'); if (/users\.email/.test(e.message)) throw new Oops('There is already an account with this e-mail. Log in instead?', 409, 'email'); throw e; } return user(u.id); }
/* the owner's e-mail makes an account the owner, but only once that e-mail is confirmed */
export const makeOwner = u => { if (cfg.owner && u.email && u.email.toLowerCase() === cfg.owner && u.email_ok && u.role !== 'owner') { run("UPDATE users SET role='owner' WHERE id=?", u.id); audit(u.id, 'became the owner through OWNER_EMAIL'); } };

export async function signup(b) {
  const name = goodName(b.name), born = goodYear(b.born), kid = isKid({ born }), pass = goodPass(b.pass, name);
  if (!freeName(name)) throw new Oops('Somebody already has that name.', 409, 'name');
  // under 13 we don't ask for the child's own e-mail at all, only for a parent's
  const email = kid ? null : goodMail(b.email), parent = kid ? goodMail(b.parent, 'parent') : null;
  const u = create({ name, born, email, parent, pass: await hashPass(pass) });
  log('new account', u.name, kid ? '(waiting for a parent)' : ''); if (kid) askParent(u); else confirmMail(u); return u;
}
export function confirmMail(u) { if (!u.email || u.email_ok) return; const k = token('verify', u.id, { email: u.email }, 3 * day); send({ to: u.email, subject: 'Confirm your e-mail for PEAK', lines: [`Hi ${u.name}, one tap and your account is safe.`, 'After that you can get a new password if you ever forget yours, send gifts and more.'], button: ['Confirm my e-mail', `${cfg.url}/go/verify?t=${k}`], after: ['You didn\'t make this account? Then you can ignore this e-mail.'] }); }
export function verify(k) { const t = useToken(k, 'verify'); const u = user(t.user); if (!u || u.email !== t.data.email) throw new Oops('This link is too old or was already used.', 410); run('UPDATE users SET email_ok=1 WHERE id=?', u.id); makeOwner(user(u.id)); return user(u.id); }

/* ---- a parent says yes first, and hears about it once more afterwards */
export function askParent(u) { const k = token('parent', u.id, null, 14 * day); send({ to: u.parent, subject: `${u.name} wants to play PEAK`, lines: ['Hello,', `a child who says you are the parent made an account called "${u.name}" on PEAK, a skiing game. Because the player is under 13, the account stays limited until you say yes.`, 'What we keep: the player name, the year of birth, this e-mail address, a password nobody can read, and how the game goes (scores, clothes, friends in the game). We don\'t show ads and we don\'t sell or share any of it. Players can\'t write messages to each other, only tap a few fixed words like "Nice!".', 'Nothing can be bought without you.'], button: ['Look at it and decide', `${cfg.url}/go/parent?t=${k}`], after: ['If you do nothing, the account and this address are deleted after 14 days.'] }); }
export function parentSays(k, yes) { const t = useToken(k, 'parent'), u = user(t.user); if (!u) throw new Oops('That account is gone.', 410); if (!yes) { run('DELETE FROM users WHERE id=?', u.id); log('a parent said no', u.name); return null; } run('UPDATE users SET parent_ok=1 WHERE id=?', u.id); audit(u.id, 'parent said yes'); send({ to: u.parent, subject: `${u.name} can play PEAK now`, lines: [`You said yes to the account "${u.name}". Thank you.`, 'If that wasn\'t you, or if you change your mind, use the button. It deletes the account and everything in it.'], button: ['Delete the account', `${cfg.url}/go/remove?t=${token('remove', u.id, null, 365 * day)}`] }); return user(u.id); }

const nope = () => new Oops('That name and password don\'t fit together.', 401, 'pass');
export async function signin(b) { const w = String(b.who || '').trim(), u = w && one('SELECT * FROM users WHERE name=? OR email=?', w, w.toLowerCase()); const ok = await checkPass(b.pass || '', u && u.pass); if (!u || !u.pass || !ok) throw nope(); if (u.banned) throw new Oops('This account is closed. Write to the owner of the website if you think that is a mistake.', 403); return u; }
/* always the same answer, so nobody can find out who has an account */
export function forgot(b) { const w = String(b.who || '').trim(), u = w && one('SELECT * FROM users WHERE name=? OR email=?', w, w.toLowerCase()); if (!u) return; const to = u.email || u.parent; if (!to) return; const k = token('reset', u.id, null, 36e5); send({ to, subject: 'A new password for PEAK', lines: [`Somebody, hopefully you, wants a new password for the account ${u.name}.`, 'The link works for one hour.'], button: ['Pick a new password', `${cfg.url}/play/?reset=${k}`], after: ['That wasn\'t you? Then nothing changes, you can ignore this e-mail.'] }); }
export async function reset(b) { const t = useToken(b.token, 'reset', 1), u = user(t.user); if (!u) throw new Oops('That account is gone.', 410); const h = await hashPass(goodPass(b.pass, u.name)); useToken(b.token, 'reset'); tx(() => { run('UPDATE users SET pass=?, email_ok=CASE WHEN email IS NOT NULL THEN 1 ELSE email_ok END WHERE id=?', h, u.id); logoutAll(u.id); }); makeOwner(user(u.id)); audit(u.id, 'new password by e-mail'); return user(u.id); }
export async function newPass(u, b) { if (u.pass && !await checkPass(b.old || '', u.pass)) throw new Oops('That isn\'t your password now.', 401, 'old'); const h = await hashPass(goodPass(b.pass, u.name)); run('UPDATE users SET pass=? WHERE id=?', h, u.id); logoutAll(u.id); audit(u.id, 'changed the password'); }
export async function remove(u, b) { if (u.pass && !await checkPass(b.pass || '', u.pass)) throw new Oops('That isn\'t your password.', 401, 'pass'); if (!u.pass && b.name !== u.name) throw new Oops('Type your username to delete the account.', 400, 'name'); run('DELETE FROM users WHERE id=?', u.id); log('account deleted'); }

/* ---- Google: we only learn a number for the account and the e-mail. The answer comes straight from Google's own server over https */
export function googleStart() { const st = randomBytes(18).toString('base64url'), v = randomBytes(32).toString('base64url'); return { st, v, url: 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({ client_id: cfg.google.id, redirect_uri: cfg.url + '/auth/google/back', response_type: 'code', scope: 'openid email', state: st, code_challenge: createHash('sha256').update(v).digest('base64url'), code_challenge_method: 'S256', prompt: 'select_account' }) }; }
export async function googleBack(code, v) {
  const r = await fetch(process.env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ code, client_id: cfg.google.id, client_secret: cfg.google.secret, redirect_uri: cfg.url + '/auth/google/back', grant_type: 'authorization_code', code_verifier: v }), signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Oops('Google didn\'t let us in. Try again.', 502);
  const j = await r.json(), c = JSON.parse(Buffer.from(String(j.id_token || '').split('.')[1] || '', 'base64url').toString() || '{}');
  if (c.aud !== cfg.google.id || !/^(https:\/\/)?accounts\.google\.com$/.test(c.iss || '') || !(c.exp * 1000 > Date.now()) || !c.sub) throw new Oops('Google\'s answer didn\'t fit. Try again.', 502);
  const u = one('SELECT * FROM users WHERE google=?', c.sub); if (u) { if (u.banned) throw new Oops('This account is closed.', 403); return { u }; }
  const email = c.email && c.email_verified ? String(c.email).toLowerCase() : null, same = email && one('SELECT * FROM users WHERE email=?', email);
  // the same confirmed e-mail means the same person
  if (same) { if (same.banned) throw new Oops('This account is closed.', 403); if (!same.email_ok) run('UPDATE users SET pass=NULL WHERE id=?', same.id); run('UPDATE users SET google=?, email_ok=1 WHERE id=?', c.sub, same.id); makeOwner(user(same.id)); return { u: user(same.id) }; }
  return { fresh: token('google', null, { sub: c.sub, email }, 36e5) };
}
export function googleFinish(b) { const t = useToken(b.token, 'google', 1), name = goodName(b.name), born = goodYear(b.born), kid = isKid({ born }), parent = kid ? goodMail(b.parent, 'parent') : null; const u = create({ name, born, google: t.data.sub, email: kid ? null : t.data.email, email_ok: !kid && !!t.data.email, parent }); useToken(b.token, 'google'); makeOwner(user(u.id)); if (kid) askParent(u); return user(u.id); }

/** everything we know about somebody, for them to keep */
export function exportAll(u) { const { pass, google, ...me } = u; return { made: new Date().toISOString(), account: { ...me, wear: JSON.parse(me.wear), prefs: JSON.parse(me.prefs), stats: JSON.parse(me.stats) }, items: all('SELECT item,src,at FROM inv WHERE user=?', u.id), pow: all('SELECT at,n,src,ref,bal FROM ledger WHERE user=? ORDER BY id', u.id), orders: all('SELECT id,sku,pow,cents,cur,status,test,created,paid,back FROM orders WHERE user=?', u.id), bests: all('SELECT map,score,trick,at FROM bests WHERE user=?', u.id), gifts: all('SELECT id,item,pow,at,CASE WHEN a=?1 THEN \'sent\' ELSE \'got\' END way FROM gifts WHERE a=?1 OR b=?1', u.id), friends: all('SELECT u.name FROM friends f JOIN users u ON u.id=CASE WHEN f.a=?1 THEN f.b ELSE f.a END WHERE f.a=?1 OR f.b=?1', u.id) }; }
/** accounts of children whose parent never answered */
export const sweepKids = () => run('DELETE FROM users WHERE parent IS NOT NULL AND parent_ok=0 AND created<?', Date.now() - 14 * day);
