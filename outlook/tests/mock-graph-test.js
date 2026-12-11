// End-to-end run of the Outlook tracker against a fake Microsoft Graph.
// Run: node tests/mock-graph-test.js
const assert = require('assert');
const path = require('path');
// Use the built-in Swiss rules first; the draft review copy in ../rules is tested at the end.
process.env.RULES_DIR = path.join(__dirname, 'no-such-dir');
const { createTracker } = require('../lib/tracker');

const TRACKER = 'visa-tracker@firm.test', MAIN = 'alex@firm.test';
const mail = [
  { id: 'a1', conv: 'c1', subject: 'FW: Visa application received – Kanton Zürich', at: '2027-01-10T10:00:00Z', from: 'awa@zh.ch',
    body: 'Eingangsbestätigung: Ihr Gesuch ist eingegangen. Ref. ZH-2027-0099' },
  { id: 'a2', conv: 'c1', subject: 'FW: RE: Visa application – Kanton Zürich', at: '2027-02-25T10:00:00Z', from: 'awa@zh.ch',
    body: 'Ref. ZH-2027-0099. The application has been approved. The visa authorization is valid until 30.05.2027. Please apply for the D visa.' },
  { id: 'a3', conv: 'c9', subject: 'Lunch Friday', at: '2027-02-26T10:00:00Z', from: 'x@firm.test', body: 'Gesuch wurde bewilligt, Switzerland' },
  { id: 'a4', conv: 'c8', subject: 'Visa something we sent', at: '2027-02-27T10:00:00Z', from: TRACKER, body: 'approved Switzerland' }
];
const bodiesFetched = [], calls = [];
const events = {}; let n = 0; let shared = null; let sent = null;
const graph = {
  async request(method, url, body) {
    calls.push(method + ' ' + url);
    if (url.startsWith('/users/' + encodeURIComponent(MAIN))) { const e = new Error('denied'); e.status = 403; throw e; }
    let m;
    if ((m = url.match(/\/messages\/([^?]+)\?\$select=body$/))) {
      bodiesFetched.push(m[1]); return { body: { content: mail.find(x => x.id === m[1]).body } };
    }
    if (method === 'POST' && url.endsWith('/calendars')) return { id: 'cal1' };
    if (method === 'POST' && /\/calendars\/cal1\/events$/.test(url)) { const id = 'e' + (++n); events[id] = Object.assign({ id }, body); return { id }; }
    if (method === 'GET' && (m = url.match(/\/events\/([^?]+)\?/))) {
      const e = events[m[1]]; if (!e) { const err = new Error('nf'); err.status = 404; throw err; } return e;
    }
    if (method === 'PATCH' && (m = url.match(/\/events\/(.+)$/))) { Object.assign(events[m[1]], body); return {}; }
    if (url.endsWith('/calendarPermissions')) { shared = body; return {}; }
    if (url.endsWith('/sendMail')) { sent = body; return null; }
    throw new Error('unexpected ' + method + ' ' + url);
  },
  async getAll(url) {
    calls.push('GET* ' + url);
    if (url.includes('/messages?$search=')) {
      assert.ok(decodeURIComponent(url).includes('"subject:visa AND received>='), 'search always restricted to subject:visa');
      assert.ok(!url.includes('body'), 'list call never asks for bodies');
      // Fake server returns everything to prove the code-side subject lock.
      return mail.map(x => ({ id: x.id, subject: x.subject, receivedDateTime: x.at, conversationId: x.conv,
                              webLink: 'https://outlook.office.com/?ItemID=' + x.id, from: { emailAddress: { address: x.from } } }));
    }
    if (url.includes('/calendars?')) return [];
    throw new Error('unexpected list ' + url);
  }
};
let state = null;
const store = { load: async () => state || { matters: {}, threadMap: {}, lastScan: {} }, save: async (st) => { state = JSON.parse(JSON.stringify(st)); } };
const logs = [];
const settings = { trackerMailbox: TRACKER, mainAccount: MAIN, timeZone: 'America/New_York', calendarName: 'Visa Tracker',
  countries: ['Switzerland'], dryRun: true, sendDigest: false, lookbackDays: 100000 };
const mk = (over) => createTracker(Object.assign({}, settings, over), { graph, store, log: (x) => logs.push(x), now: () => new Date('2027-02-28T12:00:00Z') });

(async () => {
  await mk().preview();
  assert.deepStrictEqual(bodiesFetched.sort(), ['a1', 'a2'], 'only visa-subject bodies fetched, never our own mail');
  assert.ok(calls.some(c => c.includes(encodeURIComponent(MAIN) + '/mailFolders/inbox')), 'lock self-check ran');
  const out = logs.join('\n');
  assert.ok(/route: L_permit/.test(out) && /2027-03-02\s+Apply for national D visa/.test(out) && /2027-05-30\s+Final approval/.test(out));
  console.log(logs.filter(l => /===|^\d{4}-|Reminders|^- /.test(l)).join('\n'));

  // Dry-run sync and digest: nothing written or sent.
  await mk().run();
  assert.strictEqual(Object.keys(events).length, 0); assert.strictEqual(sent, null);
  const digest = await mk().digest();
  assert.ok(/Apply for national D visa.*: due in 2 days/.test(digest), 'short-notice task reminded');

  // Live: events with one Outlook reminder each, idempotent, digest sent without "visa" in subject.
  await mk({ dryRun: false, sendDigest: true }).run();
  const count = Object.keys(events).length;
  await mk({ dryRun: false, sendDigest: true }).run();
  assert.strictEqual(Object.keys(events).length, count, 'no duplicates on re-run');
  assert.ok(Object.values(events).every(e => e.isAllDay && e.start.timeZone === 'America/New_York'));
  await mk({ dryRun: false, sendDigest: true }).digest();
  assert.ok(sent && /Apply for national D visa.*: due in 2 days/.test(sent.message.body.content), 'short-notice task in the sent digest');
  assert.ok(!/visa/i.test(sent.message.subject) && sent.message.saveToSentItems !== true && sent.saveToSentItems === false);
  assert.strictEqual(sent.message.toRecipients[0].emailAddress.address, MAIN);
  const again = await mk({ dryRun: false, sendDigest: true }).digest();
  assert.ok(!again || !/Apply for national D visa.*: NEW/.test(again), 'NEW announced only once');

  // DONE typed into a title is respected.
  const dId = state.matters['Switzerland:ZH-2027-0099'].events.d_visa_apply;
  events[dId].subject = 'DONE ' + events[dId].subject;
  await mk({ dryRun: false }).run();
  assert.ok(state.matters['Switzerland:ZH-2027-0099'].done.d_visa_apply);

  await mk({ dryRun: false }).share();
  assert.strictEqual(shared.emailAddress.address, MAIN);

  // Flight in the linked profile drives post-arrival deadlines; a changed flight moves the events.
  const prof = { flight_number: { value: 'LX17', approved: 'yes' }, flight_arrival_date: { value: '2027-03-03', approved: 'yes' } };
  const mkP = (over, at) => createTracker(Object.assign({}, settings, over), { graph, store, readProfile: () => prof,
    log: (x) => logs.push(x), now: () => new Date(at || '2027-02-28T12:00:00Z') });
  const mt = state.matters['Switzerland:ZH-2027-0099']; mt.profile = '/fake/profile.csv';
  await mkP({ dryRun: false }).run();
  const regId = state.matters['Switzerland:ZH-2027-0099'].events.register;
  assert.ok(regId && events[regId].start.dateTime.startsWith('2027-03-17') && /CRITICAL: /.test(events[regId].subject), 'register = arrival + 14, critical');
  prof.flight_arrival_date.value = '2027-03-08';
  await mkP({ dryRun: false }).run();
  assert.ok(events[regId].start.dateTime.startsWith('2027-03-22'), 'flight change moved the registration deadline');
  assert.ok(state.matters['Switzerland:ZH-2027-0099'].news.some(x => /Planned arrival changed/.test(x.title)));
  await mkP({ dryRun: false, sendDigest: true }, '2027-03-20T12:00:00Z').digest();
  assert.ok(/^URGENT: Immigration deadlines/.test(sent.message.subject) && !/visa/i.test(sent.message.subject), 'urgent subject, still no "visa"');

  // Lock: refuses to run if the app can open the main mailbox.
  const open = Object.assign({}, graph, { request: async (m, u, b) => u.includes('mailFolders/inbox') ? { id: 'x' } : graph.request(m, u, b) });
  await assert.rejects(createTracker(settings, { graph: open, store, log: () => {} }).run(), /Refusing to run/);
  assert.throws(() => createTracker(Object.assign({}, settings, { trackerMailbox: MAIN }), { graph, store }), /dedicated/);

  // A DRAFT process (awaiting counsel approval) is preview-only: no events, no digest lines.
  process.env.RULES_DIR = path.join(__dirname, '..', '..', 'rules');
  const before = Object.keys(events).length; logs.length = 0;
  state.matters['Switzerland:ZH-2027-0099'].events = {};
  await mk({ dryRun: false, sendDigest: true }).run();
  assert.strictEqual(Object.keys(events).length, before, 'draft process places nothing');
  assert.ok(logs.some(l => /DRAFT/.test(l)));
  process.env.RULES_DIR = path.join(__dirname, 'no-such-dir');

  console.log(`\nlive sync created ${count} Outlook events; digest sent to main account; lock checks pass`);
  console.log('mock Graph test passed');
})().catch(e => { console.error('FAIL', e); process.exit(1); });
