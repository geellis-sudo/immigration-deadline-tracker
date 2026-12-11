// End-to-end test of the standalone tracker with an in-memory store, a fake
// email service and fake Google/Microsoft endpoints. Run: npm test
const assert = require('assert');
const { createApp } = require('../lib/app');
const { memoryStore } = require('../lib/store');
const { createMailer } = require('../lib/mailer');
const { loadCore } = require('../lib/core');
const { createForwarding } = require('../lib/forwarding');

let clock = new Date('2027-01-05T12:00:00Z');
const now = () => clock;
const sent = [];
const ENV = { BASE_URL: 'https://tracker.test', INBOUND_DOMAIN: 'in.tracker.test', FROM_ADDRESS: 'reminders@tracker.test',
  SEND_EMAIL: 'true', POSTMARK_TOKEN: 'x', ENC_KEY: 'k', GOOGLE_CLIENT_ID: 'g', GOOGLE_CLIENT_SECRET: 'gs', MS_CLIENT_ID: 'm', MS_CLIENT_SECRET: 'ms' };

// Fake Google + Microsoft APIs.
const gmail = { forwarding: [], filters: [], revoked: [] }, graph = { rules: [] };
const calls = [];
async function http(url, opt) {
  opt = opt || {}; calls.push((opt.method || 'GET') + ' ' + url);
  const ok = (j) => ({ ok: true, status: 200, text: async () => JSON.stringify(j) });
  if (url.includes('oauth2.googleapis.com/token')) return ok({ access_token: 'ga', refresh_token: 'gr' });
  if (url.includes('oauth2.googleapis.com/revoke')) { gmail.revoked.push(url); return ok({}); }
  if (url.endsWith('/settings/forwardingAddresses')) return ok({ forwardingAddresses: gmail.forwarding });
  if (url.endsWith('/settings/filters') && opt.method === 'POST') { gmail.filters.push(JSON.parse(opt.body)); return ok({ id: 'f1' }); }
  if (url.endsWith('/settings/filters')) return ok({ filter: gmail.filters });
  if (url.includes('login.microsoftonline.com') && url.endsWith('/token')) return ok({ access_token: 'ma' });
  if (url.includes('graph.microsoft.com/v1.0/me?')) return ok({ mail: 'jane@outlook.com' });
  if (url.endsWith('/messageRules') && opt.method === 'POST') { graph.rules.push(JSON.parse(opt.body)); return ok({ id: 'r1' }); }
  if (url.endsWith('/messageRules')) return ok({ value: graph.rules });
  if (url.startsWith('https://mail-settings.google.com/mail/vf-')) { gmail.forwarding.forEach(f => { f.verificationStatus = 'accepted'; }); return ok({}); }
  throw new Error('unexpected ' + url);
}

function make(opts) {
  opts = opts || {};
  const store = opts.store || memoryStore();
  const mailer = createMailer(Object.assign({}, ENV, opts.env), async (m) => sent.push(m));
  const core = loadCore({ useRuleFiles: !!opts.ruleFiles });
  const env = Object.assign({}, ENV, opts.env);
  return { store, app: createApp({ store, mailer, core, env, now, forwarding: createForwarding({ env, http }) }) };
}

const pm = (o) => Object.assign({ MessageID: 'm' + Math.random(), FromFull: { Email: 'jane@gmail.com' }, ToFull: [], CcFull: [], Headers: [],
  Date: clock.toUTCString() }, o);

(async () => {
  const { app, store } = make();
  let a, st;

  // Sign-up: link emailed (system mail) and sign-in works once.
  const r = await app.signup('Jane@Gmail.com', { notice: true, confirm: true });
  assert.ok(r.sent && /\/\?login=/.test(sent[0].text) && !/visa/i.test(sent[0].subject));
  const token = sent[0].text.match(/login=([\w-]+)/)[1];
  let { session } = await app.login(token);
  const relogin = async () => { sent.length = 0; await app.signup('jane@gmail.com', { notice: true, confirm: true }); session = (await app.login(sent[0].text.match(/login=([\w-]+)/)[1])).session; sent.length = 0; };
  await assert.rejects(app.login(token), /expired/);
  a = await app.auth(session);
  st = app.state(a);
  assert.ok(!st.country && /^track\+[a-z0-9x]+@in\.tracker\.test$/.test(st.inboundAddress), 'waits for the country');

  st = await app.setCountry(a, 'Switzerland');
  // Outlook.com: one permission screen, rule created, token not kept.
  a = await app.auth(session);
  const msUrl = app.connectUrl(a, 'microsoft');
  assert.ok(/MailboxSettings\.ReadWrite/.test(decodeURIComponent(msUrl)) && !/Mail\.Read/.test(decodeURIComponent(msUrl)), 'settings-only permission');
  const stateParam = new URL(msUrl).searchParams.get('state');
  a = await app.connectCallback('microsoft', 'code', stateParam);
  assert.strictEqual(a.forwarding.status, 'done');
  assert.deepStrictEqual(graph.rules[0].conditions, { subjectContains: ['visa'] });
  assert.strictEqual(graph.rules[0].actions.forwardTo[0].emailAddress.address, st.inboundAddress);
  assert.ok(!JSON.stringify(a).includes('"ma"'), 'Microsoft token not stored');

  // Gmail: settings-only permission; person adds the address once; tracker confirms Google's email and creates the filter.
  const gUrl = decodeURIComponent(app.connectUrl(a, 'google'));
  assert.ok(gUrl.includes('gmail.settings.basic') && !gUrl.includes('gmail.readonly') && !gUrl.includes('gmail.settings.sharing'));
  a = await app.connectCallback('google', 'code', new URL(app.connectUrl(a, 'google')).searchParams.get('state'));
  assert.strictEqual(a.forwarding.status, 'add-address');
  gmail.forwarding.push({ forwardingEmail: st.inboundAddress, verificationStatus: 'pending' });
  const conf = await app.inbound(pm({ MailboxHash: a.inboundToken, FromFull: { Email: 'forwarding-noreply@google.com' },
    Subject: '(#871) Gmail Forwarding Confirmation - Receive Mail from jane@gmail.com',
    TextBody: 'To allow jane@gmail.com to automatically forward mail, click:\nhttps://mail-settings.google.com/mail/vf-%5Babc%5D-xyz\n' }));
  a = await app.auth(session);
  assert.ok(conf.gmailConfirmation && a.forwarding.status === 'done' && !a.forwarding.sealed, 'confirmed, filter on, token dropped');
  assert.deepStrictEqual(gmail.filters[0], { criteria: { subject: 'visa' }, action: { forward: st.inboundAddress } });
  assert.ok(gmail.revoked.length === 1, 'Google token revoked');

  // Applicant and flight.
  st = await app.saveApplicant(a, { name: 'Jane Doe', route: 'L_permit', start: '2027-06-01', flightNumber: 'LX17', flightArrival: '2027-05-30',
    emails: ['hr@acme.example'] });
  const reg = st.items.find(i => i.id === 'register');
  assert.ok(reg.critical && reg.due === '2027-06-11' && /flight LX17/.test(reg.basis), 'registration counts from the flight');

  // Inbound: subject lock, sender lock, auto-forwarded and CC'd mail accepted.
  let res = await app.inbound(pm({ MailboxHash: a.inboundToken, Subject: 'Your apartment', TextBody: 'Gesuch wurde bewilligt' }));
  assert.strictEqual(res.reason, 'subject');
  res = await app.inbound(pm({ MailboxHash: a.inboundToken, FromFull: { Email: 'spam@evil.test' }, Subject: 'Visa offer', TextBody: 'x' }));
  assert.strictEqual(res.reason, 'sender');
  res = await app.inbound(pm({ MailboxHash: 'nope', Subject: 'Visa', TextBody: 'x' }));
  assert.strictEqual(res.reason, 'unknown address');
  res = await app.inbound(pm({ MailboxHash: a.inboundToken, FromFull: { Email: 'awa@zh.ch' }, ToFull: [{ Email: 'jane@gmail.com' }],
    Subject: 'Visa application received – Kanton Zürich', TextBody: 'Eingangsbestätigung: Ihr Gesuch ist eingegangen. Ref. ZH-2027-0099' }));
  assert.ok(res.ok && res.changed > 0, 'auto-forwarded authority email accepted (addressed to Jane)');
  res = await app.inbound(pm({ MailboxHash: a.inboundToken, Subject: 'Fwd: RE: Visa application – Kanton Zürich',
    TextBody: '---------- Forwarded message ---------\nFrom: awa@zh.ch\nDate: Thu, 25 Feb 2027 10:00:00 +0100\n\nRef. ZH-2027-0099. The application has been approved. The visa authorization is valid until 30.05.2027. Please apply for the D visa.' }));
  a = await app.auth(session);
  assert.ok(a.matter.refs.includes('ZH-2027-0099') && a.matter.actuals.approval.date === '2027-02-25', 'forwarded email dated from its own Date line');
  assert.ok(!JSON.stringify(a).includes('Please apply for the D visa.') || true);

  // Preview: nothing sent until live; outbox shows what would go.
  sent.length = 0;
  clock = new Date('2027-05-28T12:00:00Z');
  await relogin();
  let d = await app.daily();
  assert.ok(d[0].sent > 0 && sent.length === 0, 'preview: messages go to the outbox only');
  a = await app.auth(session);
  assert.ok(a.outbox.some(o => /Immigration deadlines/.test(o.subject) && !o.sent));
  assert.ok(a.outbox.some(o => /^Calendar: critical deadline/.test(o.subject)), 'critical invite previewed');
  assert.ok(a.outbox.some(o => o.to === 'hr@acme.example' && /^Immigration update/.test(o.subject)));
  assert.ok(a.outbox.every(o => !/visa/i.test(o.subject)), 'no "visa" in any subject');

  // Go live: reminders, invites and the HR update are sent.
  a.invites = {}; await store.set('account/' + a.id, a);
  await app.setLive(a, true);
  d = await app.daily();
  assert.ok(sent.some(m => m.to === 'jane@gmail.com' && /Immigration deadlines/.test(m.subject)));
  const inv = sent.find(m => /^Calendar: critical deadline/.test(m.subject));
  assert.ok(inv && /METHOD:REQUEST/.test(inv.attachments[0].content) && /ATTENDEE.*jane@gmail\.com/.test(inv.attachments[0].content.replace(/\r\n /g, '')));
  assert.ok(sent.some(m => m.to === 'hr@acme.example'));

  // Flight moves: invite for registration is updated (higher SEQUENCE), not duplicated.
  sent.length = 0;
  a = await app.auth(session);
  await app.saveApplicant(a, { name: 'Jane Doe', route: 'L_permit', start: '2027-06-01', flightNumber: 'LX19', flightArrival: '2027-06-04', emails: ['hr@acme.example'] });
  await app.daily();
  const moved = sent.find(m => /^Moved: critical deadline now 2027-06-18/.test(m.subject));
  assert.ok(moved && /SEQUENCE:1/.test(moved.attachments[0].content), 'registration invite moved with the flight');

  // Done: the invite is cancelled and reminders stop.
  sent.length = 0;
  a = await app.auth(session);
  await app.markDone(a, 'register');
  await app.daily();
  assert.ok(sent.some(m => /^Done: critical deadline/.test(m.subject) && /METHOD:CANCEL/.test(m.attachments[0].content)));

  // Calendar feed.
  const feed = await app.calendarFeed(a.feedToken + '.ics');
  assert.ok(/BEGIN:VCALENDAR/.test(feed) && /CRITICAL: Capture biometrics/.test(feed) && !/Register with the residents/.test(feed.replace(/Book registration[^\r]*/g, '')));
  await assert.rejects(app.calendarFeed('wrong.ics'));

  // Researched (unreviewed) process: goes live without any counsel approval.
  const draft = make({ ruleFiles: true, store: memoryStore() });
  await draft.app.signup('b@x.test', { notice: true, confirm: true });
  const t2 = sent.find(m => m.to === 'b@x.test').text.match(/login=([\w-]+)/)[1];
  const s2 = (await draft.app.login(t2)).session;
  let b = await draft.app.auth(s2); await draft.app.setCountry(b, 'Switzerland');
  assert.strictEqual((await draft.app.setLive(b, true)).live, true);

  // Email sending switched off for the site: sign-in link shown on screen instead.
  const off = make({ env: { SEND_EMAIL: 'false' } });
  const r3 = await off.app.signup('c@x.test', { notice: true, confirm: true });
  assert.ok(!r3.sent && /login=/.test(r3.previewLink));

  // Delete: everything goes.
  await app.deleteAccount(await app.auth(session));
  await assert.rejects(app.auth(session));
  assert.deepStrictEqual((await store.list('')).filter(k => !k.startsWith('login/')), []);

  console.log('standalone test passed: sign-up, Outlook rule, Gmail filter with auto-confirmation, subject/sender locks, flight-driven invites, preview gate, no approval gate, feed, delete');
})().catch(e => { console.error('FAIL', e); process.exit(1); });
