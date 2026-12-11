// The person's own step changes, and changes suggested by a forwarded
// attorney email (fake AI), flowing into the timeline and calendar. Run: npm test
const assert = require('assert');
const { createApp } = require('../lib/app');
const { memoryStore } = require('../lib/store');
const { createMailer } = require('../lib/mailer');
const { loadCore } = require('../lib/core');
const { createStepExtractor } = require('../lib/step-extractor');

let clock = new Date('2027-01-05T12:00:00Z');
const now = () => clock;
const sent = [];
const ENV = { BASE_URL: 'https://tracker.test', INBOUND_DOMAIN: 'in.tracker.test', SEND_EMAIL: 'true', POSTMARK_TOKEN: 'x', FROM_ADDRESS: 'r@tracker.test' };

// Fake Claude API: returns what the "attorney email" asks for.
const calls = [];
const fakeClient = { beta: { messages: { create: async (req) => {
  calls.push(req);
  assert.strictEqual(req.model, 'claude-opus-5-5');
  assert.strictEqual(req.output_config.format.type, 'json_schema');
  const text = req.messages[0].content.map(c => c.text || '').join('');
  if (/BOOM/.test(text)) throw new Error('overloaded');
  const proposals = /tax/.test(text) ? [
    { action: 'add', stepId: '', title: 'Register with the tax office', timing: { kind: 'relative', date: '', from: 'arrival', days: 30 }, difficulty: 'simple', critical: true, note: 'Bring the permit.', quote: 'Please also register with the tax office within 30 days of arrival.' },
    { action: 'remove', stepId: 'passport_check', title: 'Check passport validity', timing: { kind: 'unchanged', date: '', from: '', days: 0 }, difficulty: 'simple', critical: false, note: '', quote: 'You can skip the passport check; we did it.' },
    { action: 'change', stepId: 'nope_unknown', title: 'Ghost', timing: { kind: 'unchanged', date: '', from: '', days: 0 }, difficulty: 'simple', critical: false, note: '', quote: '' }
  ] : [];
  return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ proposals }) }] };
} } } };

(async () => {
  const store = memoryStore(), env = ENV;
  const app = createApp({ store, mailer: createMailer(env, async (m) => sent.push(m)), core: loadCore(), env, now,
    extractor: createStepExtractor({ env, client: fakeClient }) });
  sent.length = 0;
  await app.signup('jane@example.com', { notice: true, confirm: true });
  const s = (await app.login(sent[0].text.match(/login=([\w-]+)/)[1])).session;
  const me = () => app.auth(s);
  await app.setCountry(await me(), 'Switzerland');
  let st = await app.saveApplicant(await me(), { name: 'Jane', route: 'L_permit', start: '2027-06-01', flightArrival: '2027-05-28' });
  const n0 = st.items.length;

  // (a) The person edits steps on the page.
  st = await app.editStep(await me(), { action: 'add', title: 'Open a Swiss bank account', from: 'arrival', days: 10, difficulty: 'simple', critical: false });
  let it = st.items.find(i => i.title === 'Open a Swiss bank account');
  assert.ok(it && it.due === '2027-06-07', 'arrival 05-28 + 10 = 06-07: ' + (it && it.due));
  st = await app.editStep(await me(), { action: 'add', title: 'Lawyer call', date: '2027-03-03', difficulty: 'milestone' });
  assert.strictEqual(st.items.find(i => i.title === 'Lawyer call').due, '2027-03-03', 'fixed date');
  const myId = st.steps.find(x => x.title === 'Lawyer call').id;
  st = await app.editStep(await me(), { action: 'change', id: myId, date: '2027-03-10' });
  assert.strictEqual(st.items.find(i => i.title === 'Lawyer call').due, '2027-03-10', 'moved');
  // Change a researched step: make registration due 7 days after arrival instead.
  st = await app.editStep(await me(), { action: 'change', id: 'register', from: 'arrival', days: 7 });
  assert.strictEqual(st.items.find(i => i.id === 'register').due, '2027-06-04');
  assert.ok(st.steps.find(x => x.id === 'register').edited);
  // Remove and restore.
  st = await app.editStep(await me(), { action: 'remove', id: 'housing' });
  assert.ok(!st.items.some(i => i.id === 'housing') && st.removedSteps.some(x => x.id === 'housing'));
  st = await app.editStep(await me(), { action: 'restore', id: 'housing' });
  assert.ok(st.items.some(i => i.id === 'housing'));
  await assert.rejects(app.editStep(await me(), { action: 'add', title: 'x', from: 'nowhere', days: 1 }), /starting point/);
  await assert.rejects(app.editStep(await me(), { action: 'add', title: '', date: '2027-01-01' }), /title/);
  assert.strictEqual(st.stepLog.length, 6, 'every change logged');
  // Feed (and so the calendar) includes the person's step.
  assert.ok(/Open a Swiss bank account/.test(await app.calendarFeed((await me()).feedToken)));

  // (b) Forwarded attorney email: AI suggestions, accepted one by one.
  const a = await me();
  const r = await app.inbound({ MailboxHash: a.inboundToken, MessageID: 'att-1', FromFull: { Email: 'jane@example.com' }, ToFull: [], CcFull: [], Headers: [],
    Subject: 'Fwd: Visa next steps', TextBody: 'From: counsel@lawfirm.example\nPlease also register with the tax office within 30 days of arrival. You can skip the passport check; we did it.',
    Attachments: [{ Name: 'memo.pdf', ContentType: 'application/pdf', ContentLength: 10, Content: 'JVBERi0=' }] });
  assert.ok(r.queued);
  await app.processPendingById(r.accountId);
  assert.strictEqual(calls[0].messages[0].content[0].type, 'document', 'PDF attachment sent along');
  st = app.state(await me());
  assert.strictEqual(st.proposals.length, 2, 'unknown step ids dropped');
  assert.strictEqual(st.reading.length, 0, 'email text dropped once read');
  const add = st.proposals.find(p => p.action === 'add'), rem = st.proposals.find(p => p.action === 'remove');
  st = await app.decideProposal(await me(), add.id, true);
  it = st.items.find(i => i.title === 'Register with the tax office');
  assert.ok(it && it.due === '2027-06-25' && it.critical, '05-28 + 30 = 06-27 (Sunday) -> Friday 06-25: ' + (it && it.due));
  st = await app.decideProposal(await me(), rem.id, false);
  assert.ok(st.items.some(i => i.id === 'passport_check'), 'rejected removal leaves the step');
  assert.ok(/email "Fwd: Visa next steps"/.test(st.stepLog[0].source));
  await assert.rejects(app.decideProposal(await me(), add.id, true), /no longer open/);
  // Flight moves: the accepted step moves with it.
  st = await app.saveApplicant(await me(), { name: 'Jane', route: 'L_permit', start: '2027-06-01', flightArrival: '2027-06-04' });
  assert.strictEqual(st.items.find(i => i.title === 'Register with the tax office').due, '2027-07-02');
  // A failing read is retried, then given up after 3 tries.
  const r2 = await app.inbound({ MailboxHash: a.inboundToken, MessageID: 'att-2', FromFull: { Email: 'jane@example.com' }, Subject: 'Visa BOOM', TextBody: 'BOOM' });
  await app.processPendingById(r2.accountId);
  assert.ok(/overloaded/.test(app.state(await me()).reading[0].error));
  await app.processPendingById(r2.accountId); await app.processPendingById(r2.accountId);
  assert.strictEqual(app.state(await me()).reading.length, 0);
  assert.ok(n0 > 10);
  console.log('steps test passed: add/change/remove/restore on the page, fixed and relative dates, forwarded attorney email -> accept/reject suggestions, timeline + feed update, change log');
})().catch(e => { console.error(e); process.exit(1); });
