// Creates the "forward emails with Visa in the subject" rule in the person's
// own mailbox, after they say yes on the provider's permission screen.
//
// Outlook.com / Microsoft 365: permission MailboxSettings.ReadWrite (mailbox
//   settings only, no access to email). One inbox rule: subject contains
//   "visa" -> forward to the tracker. The token is used once and discarded.
//
// Gmail: permission gmail.settings.basic (settings and filters, no access to
//   email). Google does not let any outside app add a forwarding address to a
//   personal Gmail account, so the person adds the tracker's address once in
//   Gmail settings. The tracker confirms Google's verification email by itself
//   and then creates the filter. The refresh token is kept, encrypted, only
//   until the filter exists, then revoked and deleted.
const crypto = require('crypto');

const GOOGLE_SCOPE = 'https://www.googleapis.com/auth/gmail.settings.basic openid email';
const MS_SCOPE = 'MailboxSettings.ReadWrite offline_access openid email';

function seal(key, text) {
  const k = crypto.createHash('sha256').update(key).digest();
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', k, iv);
  const enc = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64');
}
function unseal(key, b64) {
  const k = crypto.createHash('sha256').update(key).digest(), raw = Buffer.from(b64, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', k, raw.subarray(0, 12)); d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
}
function signState(key, data) {
  const body = Buffer.from(JSON.stringify(data)).toString('base64url');
  return body + '.' + crypto.createHmac('sha256', key).update(body).digest('base64url');
}
function readState(key, s) {
  const [body, mac] = String(s || '').split('.');
  const ok = mac && crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(crypto.createHmac('sha256', key).update(body).digest('base64url')));
  if (!ok) throw new Error('Bad sign-in state.');
  const d = JSON.parse(Buffer.from(body, 'base64url').toString());
  if (d.exp < Date.now()) throw new Error('The permission page took too long. Please try again.');
  return d;
}

function createForwarding({ env, http }) {
  http = http || fetch;
  const base = (env.BASE_URL || 'http://localhost:8888').replace(/\/$/, '');
  const key = env.ENC_KEY || 'dev-only-key-change-me';
  const json = async (r) => { const t = await r.text(); let j = {}; try { j = JSON.parse(t); } catch (e) { j = { raw: t }; } if (!r.ok) { const e = new Error((j.error && (j.error.message || j.error_description || j.error)) || ('HTTP ' + r.status)); e.status = r.status; throw e; } return j; };
  const form = (o) => new URLSearchParams(o).toString();

  function authUrl(provider, accountId) {
    const state = signState(key, { a: accountId, p: provider, exp: Date.now() + 15 * 60000 });
    const redirect = base + '/api/connect/' + provider + '/callback';
    if (provider === 'google') {
      if (!env.GOOGLE_CLIENT_ID) throw new Error('Gmail connection is not configured yet.');
      return 'https://accounts.google.com/o/oauth2/v2/auth?' + form({ client_id: env.GOOGLE_CLIENT_ID, redirect_uri: redirect,
        response_type: 'code', scope: GOOGLE_SCOPE, access_type: 'offline', prompt: 'consent', include_granted_scopes: 'false', state });
    }
    if (provider === 'microsoft') {
      if (!env.MS_CLIENT_ID) throw new Error('Outlook connection is not configured yet.');
      return 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize?' + form({ client_id: env.MS_CLIENT_ID, redirect_uri: redirect,
        response_type: 'code', scope: MS_SCOPE, response_mode: 'query', prompt: 'select_account', state });
    }
    throw new Error('Unknown provider');
  }

  async function exchange(provider, code) {
    const redirect = base + '/api/connect/' + provider + '/callback';
    if (provider === 'google') {
      return json(await http('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form({ code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: redirect, grant_type: 'authorization_code' }) }));
    }
    return json(await http('https://login.microsoftonline.com/common/oauth2/v2.0/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form({ code, client_id: env.MS_CLIENT_ID, client_secret: env.MS_CLIENT_SECRET, redirect_uri: redirect, grant_type: 'authorization_code', scope: MS_SCOPE }) }));
  }

  async function googleAccess(refresh) {
    return (await json(await http('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form({ refresh_token: refresh, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, grant_type: 'refresh_token' }) }))).access_token;
  }
  const G = 'https://gmail.googleapis.com/gmail/v1/users/me/settings';

  /** Gmail: create the filter if the forwarding address is verified. Returns status. */
  async function gmailTry(access, inbound) {
    const h = { Authorization: 'Bearer ' + access, 'Content-Type': 'application/json' };
    const fw = (await json(await http(G + '/forwardingAddresses', { headers: h }))).forwardingAddresses || [];
    const mine = fw.find(x => String(x.forwardingEmail).toLowerCase() === inbound.toLowerCase());
    if (!mine) return 'add-address';
    if (mine.verificationStatus !== 'accepted') return 'awaiting-confirmation';
    const filters = (await json(await http(G + '/filters', { headers: h }))).filter || [];
    if (!filters.some(f => f.action && String(f.action.forward || '').toLowerCase() === inbound.toLowerCase())) {
      await json(await http(G + '/filters', { method: 'POST', headers: h,
        body: JSON.stringify({ criteria: { subject: 'visa' }, action: { forward: inbound } }) }));
    }
    return 'done';
  }

  async function googleRevoke(token) {
    try { await http('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(token), { method: 'POST' }); } catch (e) { /* best effort */ }
  }

  /** OAuth callback. Mutates the account's forwarding status; returns it. */
  async function callback(provider, code, a, inbound) {
    const t = await exchange(provider, code);
    if (provider === 'microsoft') {
      const h = { Authorization: 'Bearer ' + t.access_token, 'Content-Type': 'application/json' };
      const me = await json(await http('https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName', { headers: h }));
      const rules = (await json(await http('https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messageRules', { headers: h }))).value || [];
      if (!rules.some(r => JSON.stringify(r.actions || {}).toLowerCase().includes(inbound.toLowerCase()))) {
        await json(await http('https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messageRules', { method: 'POST', headers: h, body: JSON.stringify({
          displayName: 'Forward Visa emails to my deadline tracker', sequence: 1, isEnabled: true,
          conditions: { subjectContains: ['visa'] },
          actions: { forwardTo: [{ emailAddress: { address: inbound, name: 'Deadline tracker' } }], stopProcessingRules: false } }) }));
      }
      a.forwarding = { provider, mailbox: me.mail || me.userPrincipalName || '', status: 'done', at: new Date().toISOString() };
      return a.forwarding; // token not kept
    }
    const status = await gmailTry(t.access_token, inbound);
    a.forwarding = { provider, status, at: new Date().toISOString() };
    if (status === 'done') { await googleRevoke(t.refresh_token || t.access_token); }
    else if (t.refresh_token) a.forwarding.sealed = seal(key, t.refresh_token);
    return a.forwarding;
  }

  /** Gmail follow-up after the address is confirmed: create the filter, then drop the token. */
  async function gmailContinue(a, inbound) {
    if (!a.forwarding || a.forwarding.provider !== 'google' || !a.forwarding.sealed) return a.forwarding;
    const refresh = unseal(key, a.forwarding.sealed);
    const status = await gmailTry(await googleAccess(refresh), inbound);
    a.forwarding.status = status;
    if (status === 'done') { await googleRevoke(refresh); delete a.forwarding.sealed; }
    return a.forwarding;
  }

  /** Google's "Gmail Forwarding Confirmation" email to the tracker address: open the link and confirm. */
  async function confirmGmailLink(text) {
    const m = String(text || '').match(/https:\/\/mail(?:-settings)?\.google\.com\/mail\/[^\s<>"]+/);
    if (!m) return { ok: false, link: null };
    const link = m[0];
    try {
      const r = await http(link, { redirect: 'follow' });
      const html = await r.text();
      const f = html.match(/<form[^>]*action="([^"]+)"[^>]*>([\s\S]*?)<\/form>/i);
      if (f) {
        const fields = {}; (f[2].match(/<input[^>]+>/gi) || []).forEach(i => {
          const n = (i.match(/name="([^"]+)"/) || [])[1], v = (i.match(/value="([^"]*)"/) || [])[1];
          if (n) fields[n] = (v || '').replace(/&amp;/g, '&');
        });
        const action = new URL(f[1].replace(/&amp;/g, '&'), link).toString();
        const r2 = await http(action, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form(fields) });
        return { ok: r2.ok, link };
      }
      return { ok: r.ok, link };
    } catch (e) { return { ok: false, link }; }
  }

  return { authUrl, readState: (s) => readState(key, s), callback, gmailContinue, confirmGmailLink };
}

module.exports = { createForwarding, GOOGLE_SCOPE, MS_SCOPE, seal, unseal, signState, readState };
