// Resend: outbound email, and turning a Resend "email.received" webhook into
// the inbound payload shape the app already reads (Postmark-style fields).
// The webhook carries only an email id; the email is fetched back from the
// Resend API with our own key, so a forged webhook cannot inject mail.
const API = 'https://api.resend.com';

async function resendSend(key, from, msg) {
  const body = { from: msg.fromName ? '"' + msg.fromName.replace(/"/g, '') + '" <' + from + '>' : from,
                 to: [msg.to], subject: msg.subject, text: msg.text };
  if (msg.html) body.html = msg.html;
  if (msg.replyTo) body.reply_to = msg.replyTo;
  if (msg.attachments) body.attachments = msg.attachments.map(a => ({ filename: a.name, content: Buffer.from(a.content).toString('base64') }));
  const r = await fetch(API + '/emails', { method: 'POST',
    headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error('Resend ' + r.status + ': ' + (await r.text()).slice(0, 300));
}

function parseAddr(s) {
  const m = String(s || '').match(/<([^>]+)>/);
  return { Email: (m ? m[1] : String(s || '')).trim(), Name: m ? String(s).replace(/<[^>]+>/, '').replace(/"/g, '').trim() : '' };
}

/** Fetches a received email and returns it as { From, FromFull, ToFull, CcFull,
 *  OriginalRecipient, MailboxHash, Subject, TextBody, HtmlBody, Headers,
 *  Attachments[{Name, ContentType, ContentLength, Content(base64)}], MessageID, Date }.
 *  Only PDF and text attachments under 4 MB are downloaded. */
async function fetchReceived(key, emailId, fetchImpl) {
  const f = fetchImpl || fetch;
  const auth = { headers: { 'Authorization': 'Bearer ' + key } };
  const r = await f(API + '/emails/receiving/' + encodeURIComponent(emailId), auth);
  if (!r.ok) throw Object.assign(new Error('Resend ' + r.status), { status: r.status });
  const e = await r.json();
  const hdrs = Array.isArray(e.headers) ? e.headers.map(h => ({ Name: h.name || h.Name, Value: h.value || h.Value }))
    : Object.entries(e.headers || {}).map(([Name, Value]) => ({ Name, Value: Array.isArray(Value) ? Value.join(', ') : String(Value) }));
  const to = [].concat(e.to || []), cc = [].concat(e.cc || []);
  const rcpt = [].concat(e.received_for || [], to).map(x => parseAddr(x).Email).find(x => /\+[a-z0-9]+@/i.test(x)) || parseAddr(to[0]).Email;
  const attachments = [];
  if ((e.attachments || []).length) {
    const lr = await f(API + '/emails/receiving/' + encodeURIComponent(emailId) + '/attachments?limit=20', auth);
    const list = lr.ok ? ((await lr.json()).data || []) : [];
    for (const x of list) {
      const type = x.content_type || '';
      if (!(/pdf/i.test(type) || /^text\//i.test(type)) || (x.size || 0) >= 4e6 || !x.download_url) continue;
      const d = await f(x.download_url);
      if (!d.ok) continue;
      const buf = Buffer.from(await d.arrayBuffer());
      attachments.push({ Name: x.filename, ContentType: type, ContentLength: buf.length, Content: buf.toString('base64') });
    }
  }
  const from = parseAddr((hdrs.find(h => /^from$/i.test(h.Name)) || {}).Value || e.from);
  return {
    From: from.Email, FromFull: from, ToFull: to.map(parseAddr), CcFull: cc.map(parseAddr),
    To: to.join(', '), OriginalRecipient: rcpt, MailboxHash: ((rcpt.match(/\+([a-z0-9]+)@/i) || [])[1] || ''),
    Subject: e.subject || '', TextBody: e.text || '', HtmlBody: e.html || '', Headers: hdrs,
    Attachments: attachments, MessageID: e.message_id || e.id, Date: e.created_at
  };
}

module.exports = { resendSend, fetchReceived, parseAddr };
