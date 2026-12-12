// Outbound email through Resend (RESEND_API_KEY) or Postmark (POSTMARK_TOKEN). Unless sending is switched on (env
// SEND_EMAIL=true AND the account has gone live), nothing is sent: messages
// are kept in the account's outbox, visible in the web page as a preview.
async function postmarkSend(token, from, msg) {
  const body = { From: msg.fromName ? '"' + msg.fromName.replace(/"/g, '') + '" <' + from + '>' : from, To: msg.to, Subject: msg.subject, TextBody: msg.text, MessageStream: 'outbound' };
  if (msg.html) body.HtmlBody = msg.html;
  if (msg.replyTo) body.ReplyTo = msg.replyTo;
  if (msg.attachments) body.Attachments = msg.attachments.map(a => ({ Name: a.name, Content: Buffer.from(a.content).toString('base64'), ContentType: a.type }));
  const r = await fetch('https://api.postmarkapp.com/email', {
    method: 'POST', headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'X-Postmark-Server-Token': token },
    body: JSON.stringify(body)
  });
  if (!r.ok) throw new Error('Postmark ' + r.status + ': ' + (await r.text()).slice(0, 300));
}

function createMailer(env, sendImpl) {
  const enabled = env.SEND_EMAIL === 'true' && !!(env.RESEND_API_KEY || env.POSTMARK_TOKEN) && !!env.FROM_ADDRESS;
  const send = sendImpl || (env.RESEND_API_KEY
    ? ((m) => require('./resend.js').resendSend(env.RESEND_API_KEY, env.FROM_ADDRESS, m))
    : ((m) => postmarkSend(env.POSTMARK_TOKEN, env.FROM_ADDRESS, m)));
  return {
    enabled,
    /** Sends if allowed, else records to the outbox. Subjects never contain "visa". */
    async deliver(account, msg, { system } = {}) {
      if (/visa/i.test(msg.subject) && !msg.simulationScript) throw new Error('Outgoing subjects must not contain "visa" (loop guard).');
      const live = enabled && (system || account.live);
      const rec = { at: new Date().toISOString(), to: msg.to, from: msg.fromName || '', subject: msg.subject, text: msg.text,
                    attachments: (msg.attachments || []).map(a => a.name), sent: live };
      account.outbox = (account.outbox || []).concat(rec).slice(-30);
      if (live) await send(msg);
      return rec;
    }
  };
}
module.exports = { createMailer };
