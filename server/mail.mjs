// e-mails: confirming an address, a new password, asking a parent. They go out through Resend's HTTPS interface
import { cfg, log } from './config.mjs';
export const outbox = []; // the last few, for the tests
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export async function send({ to, subject, lines, button, after = [] }) {
  const m = { to, subject, lines, button, after }; outbox.push(m); if (outbox.length > 50) outbox.shift();
  if (!cfg.mailOn) { log(`E-MAIL IS NOT SET UP. This would have gone to ${to}: "${subject}"${button ? ' ' + button[1] : ''}`); return false; }
  const html = `<div style="font:16px/1.5 Helvetica,Arial,sans-serif;color:#16191d;max-width:480px;margin:0 auto;padding:28px 20px"><p style="font:700 34px/1 'Arial Narrow',Helvetica,Arial,sans-serif;letter-spacing:-.02em;margin:0 0 22px">PEAK</p>${lines.map(l => `<p>${esc(l)}</p>`).join('')}${button ? `<p style="margin:26px 0"><a href="${esc(button[1])}" style="background:#16191d;color:#fff;text-decoration:none;font-weight:700;padding:14px 22px;border-radius:3px;display:inline-block">${esc(button[0])}</a></p><p style="font-size:13px;color:#66707a">If the button doesn't work, copy this address: ${esc(button[1])}</p>` : ''}${after.map(l => `<p style="font-size:13px;color:#66707a">${esc(l)}</p>`).join('')}</div>`,
    text = [...lines, ...(button ? [`${button[0]}: ${button[1]}`] : []), ...after].join('\n\n');
  try {
    const r = await fetch(cfg.mail.url, { method: 'POST', headers: { Authorization: 'Bearer ' + cfg.mail.key, 'Content-Type': 'application/json' }, body: JSON.stringify({ from: cfg.mail.from, to: [to], subject, html, text }), signal: AbortSignal.timeout(15000) });
    if (!r.ok) { log('e-mail refused', r.status, (await r.text()).slice(0, 200)); return false; }
    return true;
  } catch (e) { log('e-mail failed', e.message); return false; }
}
