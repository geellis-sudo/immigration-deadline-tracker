// Inbound email webhook.
// - Resend: an "email.received" event; the email is fetched back from the
//   Resend API with RESEND_API_KEY, so the event itself is not trusted.
// - Postmark: configure the webhook URL with basic auth:
//   https://inbound:<INBOUND_SECRET>@<site>/.netlify/functions/inbound
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { getApp, getSim } = require('../../lib/runtime.js');

export default async (req, context) => {
  let payload = await req.json().catch(() => null);
  if (!payload) return new Response('Bad request', { status: 400 });
  if (payload.type === 'email.received' && payload.data && payload.data.email_id) {
    if (!process.env.RESEND_API_KEY) return new Response('Not configured', { status: 503 });
    try { payload = await require('../../lib/resend.js').fetchReceived(process.env.RESEND_API_KEY, payload.data.email_id); }
    catch (e) { return new Response('Unknown email', { status: e.status === 404 ? 404 : 502 }); }
  } else if (payload.type) {
    return new Response('{}', { status: 200 }); // other Resend events: ignore
  } else {
    const want = 'Basic ' + Buffer.from('inbound:' + (process.env.INBOUND_SECRET || '')).toString('base64');
    if (!process.env.INBOUND_SECRET || req.headers.get('authorization') !== want) return new Response('Unauthorized', { status: 401 });
  }
  // Replies to the simulation's fictional senders (sim-<role>+<token>@...) stay inside the simulation.
  const rcpt = String(payload.OriginalRecipient || (payload.ToFull && payload.ToFull[0] && payload.ToFull[0].Email) || '').toLowerCase();
  const m = rcpt.match(/^sim-([a-z]+)\+([a-z0-9]+)@/);
  const r = m ? await getSim().reply(m[1], m[2], payload) : await getApp().inbound(payload);
  // Read it for step changes (Claude API) after answering, so the email service is not kept waiting.
  if (r && r.queued && r.accountId) {
    const job = getApp().processPendingById(r.accountId).catch(() => {});
    if (context && context.waitUntil) context.waitUntil(job); else await job;
  }
  // Always 200 so the email service does not retry mail we chose to ignore.
  return new Response(JSON.stringify(r), { status: 200, headers: { 'Content-Type': 'application/json' } });
};
