// Postmark inbound webhook. Configure the webhook URL with basic auth:
//   https://inbound:<INBOUND_SECRET>@<site>/.netlify/functions/inbound
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { getApp, getSim } = require('../../lib/runtime.js');

export default async (req, context) => {
  const want = 'Basic ' + Buffer.from('inbound:' + (process.env.INBOUND_SECRET || '')).toString('base64');
  if (!process.env.INBOUND_SECRET || req.headers.get('authorization') !== want) return new Response('Unauthorized', { status: 401 });
  const payload = await req.json();
  // Replies to the simulation's fictional senders (sim-<role>+<token>@...) stay inside the simulation.
  const rcpt = String(payload.OriginalRecipient || (payload.ToFull && payload.ToFull[0] && payload.ToFull[0].Email) || '').toLowerCase();
  const m = rcpt.match(/^sim-([a-z]+)\+([a-z0-9]+)@/);
  const r = m ? await getSim().reply(m[1], m[2], payload) : await getApp().inbound(payload);
  // Read it for step changes (Claude API) after answering, so Postmark is not kept waiting.
  if (r && r.queued && r.accountId) {
    const job = getApp().processPendingById(r.accountId).catch(() => {});
    if (context && context.waitUntil) context.waitUntil(job); else await job;
  }
  // Always 200 so Postmark does not retry mail we chose to ignore.
  return new Response(JSON.stringify(r), { status: 200, headers: { 'Content-Type': 'application/json' } });
};
