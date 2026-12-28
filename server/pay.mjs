// selling POW through Stripe. No card number ever comes near this server: people pay on Stripe's own page, and POW is only added after Stripe has told us, signed, that the money is there
import { createHmac, timingSafeEqual } from 'node:crypto';
import { cfg, log } from './config.mjs';
import { one, all, run, tx, id, audit } from './db.mjs';
import { Oops, user, isMinor, isKid, waiting, token, useToken } from './auth.mjs';
import { eco, grant } from './game.mjs';
import { send } from './mail.mjs';
import { on, say, peers } from './rooms.mjs';

const CUR = 'usd', DAY = 864e5, MAXDAY = 100; // dollars one account can spend in a day
export const mode = () => cfg.pay ? cfg.testPay ? 'test' : 'live' : 'off';
export const packs = () => eco().packs.filter(k => k.pow > 0 && k.usd >= .5);
const pack = sku => { const k = packs().find(q => q.id === sku); if (!k) throw new Oops('That pack isn\'t for sale.', 404); return k; };
const mask = m => m ? m.replace(/^(.).*(@.*)$/, '$1•••$2') : '', WORD = { open: 'not paid', waiting: 'waiting for the bank', paid: 'paid', part: 'partly refunded', refunded: 'refunded', failed: 'didn\'t go through', expired: 'not paid', disputed: 'given back', check: 'being checked' }, NAME = { }; for (const k of ['pow-s', 'pow-m', 'pow-l', 'pow-u']) NAME[k] = k;
const nameOf = o => (eco().packs.find(k => k.id === o.sku) || { n: 'POW pack' }).n;
/** the page where you get POW */
export function store(u) { return { mode: mode(), cur: CUR, packs: mode() === 'off' ? [] : packs(), who: isMinor(u) ? 'parent' : 'self', parent: mask(u.parent), kid: isKid(u) ? 1 : 0, orders: all("SELECT * FROM orders WHERE user=? AND status NOT IN ('open','expired') ORDER BY created DESC LIMIT 30", u.id).map(o => ({ id: o.id, n: nameOf(o) + ', ' + o.pow.toLocaleString('en-US') + ' POW', at: o.created, usd: o.cents / 100, cur: o.cur, s: (WORD[o.status] || o.status) + (o.test ? ', test' : '') })) }; }

async function stripe(path, body, key) {
  let r; try { r = await fetch(cfg.stripe.url + path, { method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + cfg.stripe.key, ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}), ...(key ? { 'Idempotency-Key': key } : {}) }, body: body ? new URLSearchParams(body).toString() : undefined, signal: AbortSignal.timeout(20000) }); } catch (e) { log('payment company not reachable', e.message); throw new Oops('The payment page isn\'t reachable right now. Nothing was charged. Try again in a minute.', 502); }
  const j = await r.json().catch(() => ({})); if (!r.ok) { log('payment company said no', r.status, j.error?.type, j.error?.message); throw new Oops('The payment page couldn\'t be opened. Nothing was charged.', 502); } return j;
}
function check(u) { if (mode() === 'off') throw new Oops('Buying POW isn\'t switched on yet.', 503); if (waiting(u)) throw new Oops('Your parent has to say yes to your account first.', 403); if (one("SELECT count(*) n FROM orders WHERE user=? AND created>?", u.id, Date.now() - 36e5).n >= 12) throw new Oops('That was a lot of tries. Take a break and come back in an hour.', 429); }
/** makes the order and Stripe's page for it */
async function begin(u, k, payer) {
  const today = one("SELECT coalesce(sum(cents),0) c FROM orders WHERE user=? AND status IN ('paid','waiting') AND created>?", u.id, Date.now() - DAY).c; if (today / 100 + k.usd > MAXDAY) throw new Oops(`That would be more than $${MAXDAY} in one day. Come back tomorrow.`, 429);
  const o = 'o' + id(14), c = Math.round(k.usd * 100), n = Math.round(k.pow); run('INSERT INTO orders(id,user,sku,pow,cents,cur,status,test,payer,created) VALUES(?,?,?,?,?,?,?,?,?,?)', o, u.id, k.id, n, c, CUR, 'open', cfg.testPay ? 1 : 0, payer, Date.now());
  const back = payer === 'parent' ? [`${cfg.url}/go/paid?o=${o}`, `${cfg.url}/go/paid?o=${o}&no=1`] : [`${cfg.url}/play/?paid=${o}`, `${cfg.url}/play/?nopay=${o}`];
  let s; try { s = await stripe('/v1/checkout/sessions', { mode: 'payment', 'line_items[0][price_data][currency]': CUR, 'line_items[0][price_data][unit_amount]': c, 'line_items[0][price_data][product_data][name]': n.toLocaleString('en-US') + ' POW', 'line_items[0][price_data][product_data][description]': `${k.n} for the player ${u.name} in PEAK`, 'line_items[0][quantity]': 1, success_url: back[0], cancel_url: back[1], client_reference_id: o, 'metadata[order]': o, 'payment_intent_data[metadata][order]': o, 'payment_intent_data[description]': `PEAK, ${n} POW for ${u.name}`, expires_at: Math.floor(Date.now() / 1000) + 1860, 'custom_text[submit][message]': 'The POW is in the game right after you pay. It is only for clothes and gear in PEAK and can\'t be turned back into money.' }, 'co-' + o); } catch (e) { run("UPDATE orders SET status='failed' WHERE id=?", o); throw e; }
  if (!/^https?:\/\//.test(s.url || '') || !s.id) throw new Oops('The payment page couldn\'t be opened. Nothing was charged.', 502); run('UPDATE orders SET stripe=? WHERE id=?', s.id, o); return { url: s.url, id: o };
}
/** grown-ups pay themselves. For everybody else a parent gets an e-mail and decides */
export async function checkout(u, sku, mail) {
  check(u); const k = pack(sku); if (!isMinor(u)) return begin(u, k, 'self');
  let p = u.parent; if (!p) { p = String(mail || '').trim().toLowerCase(); if (!/^[^\s@<>"',;:()]+@[^\s@<>"',;:()]+\.[a-z]{2,}$/.test(p) || p.length > 200) return { ask: 1 }; if (u.email && p === u.email.toLowerCase()) throw new Oops('That\'s your own e-mail. It has to be your parent\'s.', 400, 'email'); run('UPDATE users SET parent=?, parent_ok=1 WHERE id=?', p, u.id); }
  if (!cfg.mailOn && !cfg.dev) throw new Oops('Asking a parent needs e-mail, and the website\'s e-mail isn\'t set up yet.', 503);
  if (one("SELECT count(*) n FROM tokens WHERE user=? AND kind='pay' AND exp>?", u.id, Date.now() + 2 * DAY).n >= 3) throw new Oops('Your parent already has your last requests. Ask them about it.', 429);
  const t = token('pay', u.id, { sku: k.id }, 3 * DAY); send({ to: p, subject: `${u.name} would like ${k.pow.toLocaleString('en-US')} POW in PEAK`, lines: ['Hello,', `${u.name} asks you for the ${k.n} in the skiing game PEAK: ${k.pow.toLocaleString('en-US')} POW for $${k.usd.toFixed(2)}.`, 'POW only buys clothes and gear in the game. Nobody skis better because of it, and everything can also be earned by playing.', 'If that is fine with you, the button opens a page where you can pay. If not, you don\'t have to do anything.'], button: ['Look at it', `${cfg.url}/go/pay?t=${t}`], after: ['The link works for three days.'] }); return { asked: mask(p) };
}
/** what the parent's page shows, and what happens when they press the button there */
export function asked(k) { const t = useToken(k, 'pay', 1), u = user(t.user); if (!u) throw new Oops('That account is gone.', 410); return { u, k: pack(t.data.sku) }; }
export async function parentPays(k) { const a = asked(k); check(a.u); const r = await begin(a.u, a.k, 'parent'); return r; }

/* ---- what Stripe tells us ---- */
/** is this message really from Stripe, and is it fresh? */
export function signed(raw, head, now = Date.now() / 1000) { const P = String(head || '').split(',').map(q => q.trim().split('=')), t = Number((P.find(q => q[0] === 't') || [])[1]), V = P.filter(q => q[0] === 'v1').map(q => q[1]); if (!t || !V.length || Math.abs(now - t) > 300) return false; const w = createHmac('sha256', cfg.stripe.hook).update(t + '.').update(raw).digest(); return V.some(v => { const b = Buffer.from(String(v), 'hex'); return b.length === w.length && timingSafeEqual(b, w); }); }
const tell = (uid, o) => { if (!uid) return; on.me(uid); const p = peers.get(uid); if (p) say(p, { t: 'note', ...o }); };
/** the money is there: the POW comes, once */
function paid(s) {
  const o = one('SELECT * FROM orders WHERE id=?', s.client_reference_id || s.metadata?.order || ''); if (!o) { log('payment for an order we don\'t know', s.id); return ''; } if (o.stripe !== s.id) { log('payment page doesn\'t belong to the order', o.id); return ''; } if (!['open', 'waiting', 'expired', 'failed'].includes(o.status)) return o.status;
  if (s.payment_status === 'unpaid') { run("UPDATE orders SET status='waiting', intent=? WHERE id=?", s.payment_intent ?? null, o.id); return 'waiting'; }
  if (s.amount_total !== o.cents || s.currency !== o.cur) { run("UPDATE orders SET status='check', intent=? WHERE id=?", s.payment_intent ?? null, o.id); audit(null, `Order ${o.id}: paid ${s.amount_total} ${s.currency}, but it should have been ${o.cents} ${o.cur}. No POW was given.`); return 'check'; }
  run("UPDATE orders SET status='paid', paid=?, intent=? WHERE id=?", Date.now(), typeof s.payment_intent === 'string' ? s.payment_intent : null, o.id); if (o.user) { grant(o.user, o.pow, 'pack', o.id, 1); setImmediate(() => tell(o.user, { k: 'paid', pow: o.pow })); } log('paid', o.id, o.cents, o.cur, o.test ? '(test)' : ''); return 'paid';
}
/** money went back: the POW goes too, as far as it is still there */
function back(intent, part, status) {
  const o = intent && one('SELECT * FROM orders WHERE intent=?', intent); if (!o || o.status === 'refunded') return ''; const want = Math.min(o.pow, Math.ceil(o.pow * part)) - o.taken, u = o.user && user(o.user), n = u ? Math.max(0, Math.min(want, u.pow)) : 0;
  if (n > 0) { run('UPDATE users SET pow=pow-?, paid=max(0,paid-?) WHERE id=?', n, n, u.id); run("INSERT INTO ledger(user,at,n,src,ref,bal) VALUES(?,?,?,'refund',?,?) ON CONFLICT DO NOTHING", u.id, Date.now(), -n, o.id + '-' + (o.taken + n), u.pow - n); }
  run('UPDATE orders SET status=?, back=?, taken=taken+? WHERE id=?', part >= 1 ? status : 'part', Date.now(), Math.max(0, want), o.id); if (u) setImmediate(() => tell(u.id, { k: 'back' })); log(status, o.id); return status;
}
/** every message counts once, even when Stripe sends it again. If something goes wrong nothing is kept, and Stripe tries again later */
/** what went wrong with Stripe's messages, for the owner's page */
export const trouble = { t: '' };
export function hook(raw) {
  const e = JSON.parse(raw.toString('utf8')), x = e.data?.object || {}; if (/^v2\./.test(e.object || '')) { trouble.t = 'Stripe sends its short messages ("thin"). Make the event destination again and pick "Snapshot" as the payload format.'; log(trouble.t); throw new Oops(trouble.t); } if (typeof e.id !== 'string' || typeof e.type !== 'string') throw new Oops('Not a message from Stripe.'); if (!!e.livemode === cfg.testPay) { trouble.t = 'Stripe\'s messages come from ' + (e.livemode ? 'live' : 'test') + ' mode, but the key belongs to the other one.'; log(trouble.t); return 'mode'; } trouble.t = '';
  return tx(() => {
    if (!run('INSERT INTO hooks(id,kind,at) VALUES(?,?,?) ON CONFLICT DO NOTHING', e.id, e.type, Date.now()).changes) return 'again';
    if (e.type === 'checkout.session.completed' || e.type === 'checkout.session.async_payment_succeeded') return paid(x);
    if (e.type === 'checkout.session.async_payment_failed') { run("UPDATE orders SET status='failed' WHERE stripe=? AND status IN ('open','waiting')", x.id); const o = one('SELECT user FROM orders WHERE stripe=?', x.id); if (o) setImmediate(() => tell(o.user, { k: 'nopay' })); return 'failed'; }
    if (e.type === 'checkout.session.expired') { run("UPDATE orders SET status='expired' WHERE stripe=? AND status='open'", x.id); return 'expired'; }
    if (e.type === 'charge.refunded') return back(x.payment_intent, x.amount ? x.amount_refunded / x.amount : 1, 'refunded');
    if (e.type === 'charge.dispute.created') return back(x.payment_intent, 1, 'disputed');
    return 'ignored';
  });
}
/** somebody is back from the payment page before the message is here: we ask Stripe ourselves */
export async function look(oid, uid) { const o = one('SELECT * FROM orders WHERE id=?', String(oid || '')); if (!o || uid && o.user !== uid) throw new Oops('That order doesn\'t exist.', 404); if (o.status === 'open' && o.stripe && cfg.pay) { const s = await stripe('/v1/checkout/sessions/' + encodeURIComponent(o.stripe)); if (s.payment_status && s.payment_status !== 'unpaid') tx(() => paid(s)); } const q = one('SELECT * FROM orders WHERE id=?', o.id); return { s: q.status, pow: q.pow, n: nameOf(q), test: q.test }; }
/** the owner gives money back */
export async function refund(oid, by) { const o = one('SELECT * FROM orders WHERE id=?', String(oid || '')); if (!o || !['paid', 'part'].includes(o.status) || !o.intent) throw new Oops('That order can\'t be refunded.', 409); await stripe('/v1/refunds', { payment_intent: o.intent, reason: 'requested_by_customer' }, 'rf-' + o.id); tx(() => back(o.intent, 1, 'refunded')); audit(by, `refunded order ${o.id}, ${(o.cents / 100).toFixed(2)} ${o.cur}`); return { ok: 1 }; }
