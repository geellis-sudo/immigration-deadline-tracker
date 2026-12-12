// Steps summary after choosing the country, and deadlines written straight
// into the person's Google or Outlook calendar (fake APIs). Run: npm test
const assert = require('assert');
const { createApp } = require('../lib/app');
const { memoryStore } = require('../lib/store');
const { createMailer } = require('../lib/mailer');
const { loadCore } = require('../lib/core');
const { createCalendarSync } = require('../lib/calendar-sync');

let clock = new Date('2027-01-05T12:00:00Z');
const now = () => clock;
const sent = [];
const ENV = { BASE_URL: 'https://tracker.test', INBOUND_DOMAIN: 'in.tracker.test', FROM_ADDRESS: 'reminders@tracker.test',
  SEND_EMAIL: 'true', POSTMARK_TOKEN: 'x', ENC_KEY: 'k', GOOGLE_CLIENT_ID: 'g', GOOGLE_CLIENT_SECRET: 'gs', MS_CLIENT_ID: 'm', MS_CLIENT_SECRET: 'ms' };

// Fake calendar services: calendars -> events.
const fake = { google: {}, microsoft: {}, revoked: 0, n: 0 };
async function http(url, opt) {
  opt = opt || {};
  const m = opt.method || 'GET', body = opt.body && typeof opt.body === 'string' && opt.body[0] === '{' ? JSON.parse(opt.body) : null;
  const ok = (j, status) => ({ ok: true, status: status || 200, text: async () => JSON.stringify(j || {}) });
  const nf = () => ({ ok: false, status: 404, text: async () => '{"error":{"message":"not found"}}' });
  if (url.includes('oauth2.googleapis.com/token')) return ok({ access_token: 'ga', refresh_token: 'gr' });
  if (url.includes('oauth2.googleapis.com/revoke')) { fake.revoked++; return ok({}); }
  if (url.includes('login.microsoftonline.com')) return ok({ access_token: 'ma', refresh_token: 'mr' + (++fake.n) });
  let g = url.match(/^https:\/\/www\.googleapis\.com\/calendar\/v3\/calendars(?:\/([^/]+))?(?:\/events(?:\/([^/]+))?)?$/);
  if (g) {
    const [, cal, ev] = g.map(x => x && decodeURIComponent(x));
    if (!cal && m === 'POST') { const id = 'gcal' + (++fake.n); fake.google[id] = { summary: body.summary, events: {} }; return ok({ id }); }
    if (cal && !url.includes('/events') && m === 'DELETE') { delete fake.google[cal]; return ok(null, 204); }
    const c = fake.google[cal]; if (!c) return nf();
    if (!ev && m === 'POST') { const id = 'ge' + (++fake.n); c.events[id] = body; return ok({ id }); }
    if (!c.events[ev]) return nf();
    if (m === 'PUT') { c.events[ev] = body; return ok({ id: ev }); }
    if (m === 'DELETE') { delete c.events[ev]; return ok(null, 204); }
  }
  let mg = url.match(/^https:\/\/graph\.microsoft\.com\/v1\.0\/me\/(calendars|events)(?:\/([^/]+))?(\/events)?$/);
  if (mg) {
    const [, kind, id, evs] = mg;
    if (kind === 'calendars' && !id && m === 'POST') { const cid = 'mcal' + (++fake.n); fake.microsoft[cid] = { name: body.name, events: {} }; return ok({ id: cid }); }
    if (kind === 'calendars' && !evs && m === 'DELETE') { delete fake.microsoft[id]; return ok(null, 204); }
    if (kind === 'calendars' && evs && m === 'POST') { const eid = 'me' + (++fake.n); fake.microsoft[id].events[eid] = body; return ok({ id: eid }); }
    if (kind === 'events') {
      const c = Object.values(fake.microsoft).find(x => x.events[id]); if (!c) return nf();
      if (m === 'PATCH') { Object.assign(c.events[id], body); return ok({ id }); }
      if (m === 'DELETE') { delete c.events[id]; return ok(null, 204); }
    }
  }
  throw new Error('unexpected ' + m + ' ' + url);
}

function make(ruleFiles) {
  const store = memoryStore(), env = Object.assign({}, ENV);
  const mailer = createMailer(env, async (msg) => sent.push(msg));
  return createApp({ store, mailer, core: loadCore({ useRuleFiles: ruleFiles }), env, now, calendar: createCalendarSync({ env, http }) });
}
async function signedIn(app, email) {
  sent.length = 0; await app.signup(email, { notice: true, confirm: true });
  const s = (await app.login(sent[0].text.match(/login=([\w-]+)/)[1])).session; sent.length = 0;
  return () => app.auth(s);
}
const events = (provider, cal) => Object.values((provider === 'google' ? fake.google : fake.microsoft)[cal].events);

(async () => {
  // ---- Notice: both acknowledgments required, and recorded ----------------
  const gate = make(false);
  await assert.rejects(gate.signup('x@example.com'), /notice/);
  await assert.rejects(gate.signup('x@example.com', { notice: '2027-01-05T11:59:00Z' }), /notice/);
  sent.length = 0;
  await gate.signup('x@example.com', { notice: '2027-01-05T11:59:00Z', confirm: '2027-01-05T11:59:30Z' });
  const xs = (await gate.login(sent[0].text.match(/login=([\w-]+)/)[1])).session;
  const ack = gate.state(await gate.auth(xs)).acknowledged;
  assert.ok(ack && ack.noticeAgreedAt === '2027-01-05T11:59:00.000Z' && ack.confirmedAt === '2027-01-05T11:59:30.000Z' && ack.recordedAt && ack.version);

  // ---- Steps summary right after the country is chosen -------------------
  const app = make(false);
  const me = await signedIn(app, 'jane@gmail.com');
  let st = await app.setCountry(await me(), 'Switzerland');
  assert.strictEqual(sent.length, 1, 'summary emailed once');
  assert.strictEqual(sent[0].subject, 'Your immigration steps summary for Switzerland');
  assert.ok(/^Attached is a summary of the steps for your Switzerland work visa, for your records\./.test(sent[0].text) &&
            /has not been reviewed by an attorney\. It is not legal advice\./.test(sent[0].text) && /visa applications to Switzerland\./.test(sent[0].text));
  const att = sent[0].attachments[0];
  assert.ok(att.type === 'application/pdf' && /\.pdf$/.test(att.name) && att.content.slice(0, 5).toString() === '%PDF-' && att.content.length > 3000, 'PDF attachment');
  require('fs').writeFileSync(require('os').tmpdir() + '/summary-test.pdf', att.content);
  require('fs').writeFileSync(require('os').tmpdir() + '/summary-test.html', sent[0].html);
  assert.ok(/CRITICAL: /.test(sent[0].text) && /When: \d+ (weeks?|days?) (before|after) /.test(sent[0].text), 'steps with timing in the text version');
  assert.ok(/CRITICAL/.test(sent[0].html) && /not been reviewed by an attorney/.test(sent[0].html) && /<table/.test(sent[0].html), 'formatted HTML body');
  assert.ok(st.stepsSummary.steps.length > 10 && st.stepsSummarySentAt);
  await app.setCountry(await me(), 'Switzerland');
  assert.strictEqual(sent.length, 1, 'not re-sent when the same country is chosen again');

  // Researched (unreviewed) process: no "pending review" flags anywhere.
  const draftApp = make(true);
  const dme = await signedIn(draftApp, 'dee@example.com');
  st = await draftApp.setCountry(await dme(), 'Switzerland');
  assert.ok(!/PENDING COUNSEL|DRAFT/.test(sent[0].text + sent[0].html) && st.stepsSummary.steps.length > 10);

  // ---- Google Calendar: narrow permission, own calendar, automatic updates
  let a = await me();
  const gUrl = decodeURIComponent(app.calendarConnectUrl(a, 'google'));
  assert.ok(gUrl.includes('calendar.app.created') && !/auth\/calendar[ &]/.test(gUrl) && !gUrl.includes('calendar.events '), 'narrowest Google scope');
  a = await app.calendarCallback('google', 'code', new URL(app.calendarConnectUrl(a, 'google')).searchParams.get('state'));
  const gcal = a.calendar.calendarId;
  assert.strictEqual(fake.google[gcal].summary, 'Immigration deadlines');
  assert.ok(!JSON.stringify(a).includes('"gr"'), 'refresh token stored encrypted only');
  // Adding the move fills the calendar.
  st = await app.saveApplicant(await me(), { name: 'Jane Doe', route: 'L_permit', start: '2027-06-01', flightNumber: 'LX 23', flightArrival: '2027-05-28' });
  const n1 = events('google', gcal).length;
  assert.ok(n1 > 5 && st.calendar.events === n1, 'events created: ' + n1);
  const reg = () => events('google', gcal).find(e => /Register/i.test(e.summary) && /CRITICAL/.test(e.summary));
  const before = reg().start.date;
  assert.ok(reg().reminders.overrides.length >= 1 && reg().end.date > before, 'all-day with reminders');
  // Flight moves: same event moved, no duplicates.
  await app.saveApplicant(await me(), { name: 'Jane Doe', route: 'L_permit', start: '2027-06-01', flightNumber: 'LX 23', flightArrival: '2027-06-04' });
  assert.ok(reg().start.date > before, 'moved ' + before + ' -> ' + reg().start.date);
  assert.strictEqual(events('google', gcal).length, n1, 'no duplicates');
  // Done: removed from the calendar.
  a = await me();
  const regItem = app.state(a).items.find(i => /Register/i.test(i.title) && i.critical);
  await app.markDone(a, regItem.id);
  assert.ok(!reg(), 'done item removed');
  // Someone deletes an event by hand: it is put back on the next sync.
  a = await me();
  const anyKey = Object.keys(a.calendar.events)[0];
  delete fake.google[gcal].events[a.calendar.events[anyKey].id];
  a.calendar.events[anyKey].fp = 'stale';
  await app.syncCalendar(a);
  assert.strictEqual(Object.keys(fake.google[gcal].events).length, Object.keys(a.calendar.events).length);
  await app.save(a);
  // Live: no invite emails needed when the calendar is connected.
  a = await me(); await app.setLive(a, true);
  sent.length = 0;
  await app.dailyFor(await me());
  assert.ok(!sent.some(m => (m.attachments || []).length), 'no .ics invites when the calendar is connected');
  // Disconnect: the tracker's calendar is deleted and the permission revoked.
  st = await app.calendarDisconnect(await me());
  assert.ok(!fake.google[gcal] && fake.revoked === 1 && !st.calendar);

  // ---- Outlook calendar (researched process, no DRAFT labels) -----------
  a = await dme();
  const mUrl = decodeURIComponent(draftApp.calendarConnectUrl(a, 'microsoft'));
  assert.ok(mUrl.includes('Calendars.ReadWrite') && !mUrl.includes('Mail.'));
  a = await draftApp.calendarCallback('microsoft', 'code', new URL(draftApp.calendarConnectUrl(a, 'microsoft')).searchParams.get('state'));
  const mcal = a.calendar.calendarId;
  await draftApp.saveApplicant(await dme(), { name: 'Dee', route: 'L_permit', start: '2027-06-01', flightArrival: '2027-05-28' });
  const mev = events('microsoft', mcal);
  assert.ok(mev.length > 5 && mev.every(e => !/DRAFT/.test(e.subject) && e.isAllDay && e.reminderMinutesBeforeStart >= 0));
  // Daily run keeps it current and rotates the refresh token.
  clock = new Date('2027-02-01T12:00:00Z');
  const sealedBefore = (await dme()).calendar.sealed;
  await draftApp.dailyFor(await dme());
  assert.notStrictEqual((await dme()).calendar.sealed, sealedBefore, 'rotated Microsoft refresh token kept');
  // Expired permission: shown as "reconnect", no crash.
  a = await dme(); a.calendar.sealed = 'garbage'; await draftApp.save(a);
  await draftApp.saveApplicant(await dme(), { name: 'Dee', route: 'L_permit', start: '2027-06-08', flightArrival: '2027-06-01' });
  assert.ok(/Could not update your calendar/.test((await dme()).log.slice(-1)[0].text));
  // Deleting the account still works when the calendar cannot be reached.
  assert.ok((await draftApp.deleteAccount(await dme())).deleted);

  console.log('calendar test passed: steps summary on country choice (no approval gate), Google + Outlook own calendar, add/move/remove, re-add after manual delete, no invites when connected, rotate token, disconnect');
})().catch(e => { console.error(e); process.exit(1); });
