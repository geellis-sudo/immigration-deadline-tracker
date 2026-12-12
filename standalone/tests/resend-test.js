// Resend adapter: received email -> inbound payload; sending body shape.
const assert = require('assert');
const { fetchReceived } = require('../lib/resend.js');
(async () => {
  const calls = [];
  const fake = async (url) => { calls.push(url);
    if (url.endsWith('/emails/receiving/e1')) return { ok: true, json: async () => ({ id: 'e1', from: 'me@x.com', to: ['track+abc123@inbound.t.test'],
      cc: [], subject: 'Fwd: Visa appointment', text: 'Date: 2026-12-01', html: '', message_id: '<m1>', created_at: '2026-12-12T00:00:00Z',
      headers: { from: 'Me <me@x.com>', 'x-forwarded-for': 'me@x.com' }, attachments: [{ id: 'a1' }, { id: 'a2' }] }) };
    if (url.includes('/attachments')) return { ok: true, json: async () => ({ data: [
      { filename: 'l.pdf', content_type: 'application/pdf', size: 10, download_url: 'https://cdn.test/l.pdf' },
      { filename: 'p.png', content_type: 'image/png', size: 10, download_url: 'https://cdn.test/p.png' }] }) };
    if (url === 'https://cdn.test/l.pdf') return { ok: true, arrayBuffer: async () => new TextEncoder().encode('%PDF').buffer };
    return { ok: false, status: 404 };
  };
  const p = await fetchReceived('k', 'e1', fake);
  assert.strictEqual(p.MailboxHash, 'abc123');
  assert.strictEqual(p.FromFull.Email, 'me@x.com');
  assert.strictEqual(p.Subject, 'Fwd: Visa appointment');
  assert.strictEqual(p.Attachments.length, 1);
  assert.strictEqual(Buffer.from(p.Attachments[0].Content, 'base64').toString(), '%PDF');
  assert.ok(p.Headers.some(h => h.Name === 'x-forwarded-for'));
  assert.ok(!calls.includes('https://cdn.test/p.png'));
  await assert.rejects(fetchReceived('k', 'nope', fake), e => e.status === 404);
  console.log('resend-test ok');
})().catch(e => { console.error(e); process.exit(1); });
