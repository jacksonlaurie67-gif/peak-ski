// everything that differs from one place to another comes from the environment. Nothing secret is ever written in the code
import { randomBytes } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';

// a .env file next to package.json works too, for trying it out on your own computer
const root = path.resolve(import.meta.dirname, '..');
const envFile = path.join(root, '.env');
if (existsSync(envFile)) for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
}
// "later" or a dash in a box means: not yet
for (const k of ['PUBLIC_URL', 'APP_SECRET', 'OWNER_EMAIL', 'CONTACT_EMAIL', 'OPERATOR_NAME', 'RESEND_API_KEY', 'MAIL_FROM', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET']) { const v = (process.env[k] || '').trim(); process.env[k] = /^(?:-+|\.+|x|none|later|todo|empty)$/i.test(v) ? '' : v; }
const e = process.env, on = v => /^(1|true|yes|on)$/i.test(v || '');

export const cfg = {
  root,
  port: Number(e.PORT) || 8080,
  // where the database lives. On a host this must be a disk that survives restarts
  data: path.resolve(root, e.DATA_DIR || 'data'),
  // the address people type, for links in e-mails and for coming back from the payment page
  url: (e.PUBLIC_URL || e.RENDER_EXTERNAL_URL || `http://localhost:${Number(e.PORT) || 8080}`).replace(/\/+$/, ''),
  secret: e.APP_SECRET || randomBytes(32).toString('hex'),
  secretSet: !!e.APP_SECRET,
  owner: (e.OWNER_EMAIL || '').trim().toLowerCase(),
  mail: { key: e.RESEND_API_KEY || '', from: e.MAIL_FROM || '', url: e.MAIL_API_URL || 'https://api.resend.com/emails' },
  google: { id: e.GOOGLE_CLIENT_ID || '', secret: e.GOOGLE_CLIENT_SECRET || '' },
  stripe: { key: e.STRIPE_SECRET_KEY || '', hook: e.STRIPE_WEBHOOK_SECRET || '', url: (e.STRIPE_API_URL || 'https://api.stripe.com').replace(/\/+$/, '') },
  // real money only ever moves when somebody switched it on by hand, on top of having a live key
  live: on(e.PAYMENTS_LIVE),
  proxy: e.TRUST_PROXY === undefined ? !!(e.RENDER || e.RAILWAY_ENVIRONMENT || e.FLY_APP_NAME) : on(e.TRUST_PROXY),
  // how old somebody has to be for an account. Under 13 is only possible with a parent's yes, or not at all with MIN_AGE=13
  minAge: Math.min(18, Math.max(0, Number(e.MIN_AGE) || 0)),
  dev: e.NODE_ENV !== 'production',
  quiet: on(e.QUIET),
};
cfg.https = cfg.url.startsWith('https://');
cfg.testPay = /^(sk|rk)_test_/.test(cfg.stripe.key);
// payments work with a test key at once. A live key alone is not enough
cfg.pay = !!(cfg.stripe.key && cfg.stripe.hook) && (cfg.testPay || cfg.live);
cfg.mailOn = !!(cfg.mail.key && cfg.mail.from);
cfg.googleOn = !!(cfg.google.id && cfg.google.secret);

/** what is still missing, in words for the owner's page and the log */
export function missing() {
  const L = [];
  if (!cfg.secretSet) L.push(['APP_SECRET', 'A long random text. Without it everybody is logged out at every restart.']);
  if (!cfg.https) L.push(['PUBLIC_URL', 'The https:// address of the website, for links in e-mails and for coming back from the payment page.']);
  if (!cfg.owner) L.push(['OWNER_EMAIL', 'The e-mail of the grown-up who runs the website. That account gets the owner page.']);
  if (!cfg.mailOn) L.push(['RESEND_API_KEY and MAIL_FROM', 'Needed for confirming e-mails, new passwords and asking parents. Until then the links are only written to the server log.']);
  if (!cfg.googleOn) L.push(['GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET', 'Only if you want the "Continue with Google" button.']);
  if (!cfg.stripe.key) L.push(['STRIPE_SECRET_KEY', 'Needed to sell POW. Start with the test key, which begins with sk_test_.']);
  if (!cfg.stripe.hook) L.push(['STRIPE_WEBHOOK_SECRET', 'Stripe uses it to prove that a payment is real. Begins with whsec_.']);
  if (cfg.stripe.key && !cfg.testPay && !cfg.live) L.push(['PAYMENTS_LIVE', 'You added a live key. Set this to 1 when you really want to take money.']);
  return L;
}
export const log = (...a) => { if (!cfg.quiet) console.log(new Date().toISOString().slice(0, 19).replace('T', ' '), ...a); };
