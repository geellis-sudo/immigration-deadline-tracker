// Simulation test: scripted emails, replies inside the simulation, fast-forward, cleanup.
const assert = require('assert');
const { createApp } = require('../lib/app');
const { createSim } = require('../lib/sim');
const { memoryStore } = require('../lib/store');
const { createMailer } = require('../lib/mailer');
const { loadCore } = require('../lib/core');

const sent = [];
const env = { BASE_URL: 'https://t.test', INBOUND_DOMAIN: 'in.t.test', FROM_ADDRESS: 'r@t.test', SEND_EMAIL: 'true', POSTMARK_TOKEN: 'x' };
const store = memoryStore(), mailer = createMailer(env, async (m) => sent.push(m)), core = loadCore({ useRuleFiles: false });
const app = createApp({ store, mailer, core, env }), sim = createSim({ store, mailer, core, env });

(async () => {
  await app.signup('alex@example.com', { notice: true, confirm: true });
  const session = (await app.login(sent[0].text.match(/login=([\w-]+)/)[1])).session;
  sent.length = 0;
  let a = await app.auth(session);
  let st = await sim.start(a, { name: 'Alex Test', start: '2027-04-01', flightNumber: 'LX17', flightArrival: '2027-03-29', simToday: '2027-01-04' });
  assert.ok(st.running && st.clock === '2027-01-04');
  const kick = sent.find(m => /next steps/.test(m.subject));
  assert.ok(kick && kick.to === 'alex@example.com' && /SIMULATION/.test(kick.fromName) && /^sim-employer\+[a-z0-9]+@in\.t\.test$/.test(kick.replyTo));
  assert.ok(sent.every(m => m.to === 'alex@example.com'), 'only ever emails the user');

  // Reply goes to the simulation address and is answered there.
  const token = kick.replyTo.match(/\+([a-z0-9]+)@/)[1];
  sent.length = 0;
  await sim.reply('employer', token, { FromFull: { Email: 'alex@example.com' }, Subject: 'Re: [SIMULATION] Visa ...', TextBody: 'Passport is fine.' });
  assert.ok(sent.length === 1 && /^\[SIMULATION\] Visa: Thank you/.test(sent[0].subject));
  assert.strictEqual((await sim.reply('employer', token, { FromFull: { Email: 'stranger@x.test' }, Subject: 'hi' })).reason, 'sender');

  // Fast-forward through the process.
  a = await app.auth(session);
  for (let i = 0; i < 12; i++) { st = await sim.advance(a, 'next'); a = await app.auth(session); }
  assert.ok(st.refs.some(r => /^SIM-ZH-/.test(r)), 'canton reference picked up');
  const items = Object.fromEntries(st.items.map(i => [i.id, i]));
  assert.strictEqual(items.approval.status, 'done'); assert.strictEqual(items.d_visa_claim.status, 'done');
  assert.ok(sent.some(m => /^\[SIMULATION\] .*Immigration deadlines/.test(m.subject)), 'reminder emails during the simulation');
  assert.ok(sent.some(m => /copy of what hr-simulation@/.test(m.subject)), 'HR update copied to the user, not sent to HR');

  // Registration: reply to the Kreisbüro email, registration gets confirmed, biometrics follows.
  assert.ok(st.script.find(e => e.id === 'kreis').sent);
  const kreisTok = token;
  await sim.reply('kreisbuero', kreisTok, { FromFull: { Email: 'alex@example.com' }, Subject: 'Re: registration', TextBody: 'I will attend.' });
  st = await sim.state(await app.auth(session));
  assert.strictEqual(st.items.find(i => i.id === 'register').status, 'done', 'registration confirmed through the reply');
  for (let i = 0; i < 4; i++) st = await sim.advance(await app.auth(session), 'next');
  assert.ok(st.script.find(e => e.id === 'biometrics').sent && st.script.find(e => e.id === 'card').sent);

  // Simulation emails never reach the real timeline, even if the Gmail filter forwards them.
  a = await app.auth(session); await app.setCountry(a, 'Switzerland');
  const r = await app.inbound({ MailboxHash: a.inboundToken, FromFull: { Email: 'alex@example.com' }, Subject: '[SIMULATION] Visa application received', TextBody: 'Gesuch ist eingegangen Kanton Zürich' });
  assert.strictEqual(r.reason, 'simulation');

  // Separate calendar feed, then one-click cleanup.
  const feed = await app.calendarFeed(st.feedUrl.split('/').pop());
  assert.ok(/X-WR-CALNAME:Visa Tracker SIMULATION/.test(feed));
  await sim.remove(await app.auth(session));
  assert.ok(!(await sim.state(await app.auth(session))).running);
  assert.ok(!(await store.list('account/sim-')).length && !(await store.list('simreply/')).length);
  console.log('simulation test passed: ' + sent.length + ' emails to the user, replies answered inside the simulation, fast-forward to permit card, cleanup');
})().catch(e => { console.error('FAIL', e); process.exit(1); });
