// Simulation: a whole visa process played out in the person's own inbox.
//
// Scripted emails from a fictional employer, canton, embassy and residents'
// office arrive in their inbox ("[SIMULATION] Visa ..."). Replies go to
// simulation-only addresses on the tracker's own inbound domain, so nothing
// reaches a real person; the fictional sender answers back. A fast-forward
// clock moves the simulation on; each fast-forward sends at most one
// reminder email. Everything lives in a separate simulation account that is
// deleted with one click.
const crypto = require('crypto');
const { createApp } = require('./app');

const tok = () => crypto.randomBytes(9).toString('base64url').toLowerCase().replace(/[^a-z0-9]/g, 'x');
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dmy = (iso) => iso.slice(8, 10) + '.' + iso.slice(5, 7) + '.' + iso.slice(0, 4);
const maxIso = (a, b) => (a > b ? a : b);

const ROLES = {
  employer: 'Acme Global Mobility (SIMULATION)',
  canton: 'Kanton Zürich, Migrationsamt (SIMULATION)',
  embassy: 'Embassy of Switzerland (SIMULATION)',
  kreisbuero: 'Stadt Zürich, Kreisbüro (SIMULATION)'
};

/** The Swiss L-permit script. Dates count from the sim start, the first work day and the flight. */
function swissScript(sc, today) {
  const S = sc.start, F = sc.flightArrival || S;
  const ref = 'SIM-ZH-' + S.slice(0, 4) + '-0' + Math.floor(100 + Math.random() * 899);
  const file = maxIso(addDays(today, 2), addDays(S, -84));
  const docs = addDays(file, 12), approval = addDays(file, 35), issued = addDays(approval, 12);
  const authExp = addDays(approval, 90);
  const footer = '\n\n--\nThis is a SIMULATION email from the deadline tracker. It is not from a real authority. Reply to it to see how the simulation answers.';
  return { ref, events: [
    { id: 'kickoff', day: today, role: 'employer', subject: '[SIMULATION] Visa for your Zurich assignment: next steps',
      body: 'Hello ' + sc.name.split(' ')[0] + ',\n\nWe are starting your Swiss work permit (L permit) for the assignment in Zürich, Switzerland, from ' + dmy(S) +
        '. Please reply to confirm your passport is valid for at least 3 months beyond the assignment and has two blank pages.\n\nBest regards,\nGlobal Mobility' + footer,
      reply: { subject: 'Thank you', body: 'Thanks, noted. We will file the application with the canton this week and let you know the reference.' } },
    { id: 'receipt', day: file, role: 'canton', subject: '[SIMULATION] Visa application received – Kanton Zürich',
      body: 'Eingangsbestätigung\n\nIhr Gesuch ist eingegangen. Ref. ' + ref + '\n\nKanton Zürich, Migrationsamt, Switzerland.\nYour application has been received and will be processed in the order of receipt.' + footer },
    { id: 'docs', day: docs, role: 'canton', subject: '[SIMULATION] Visa application ' + ref + ': missing documents',
      body: 'Ref. ' + ref + '\n\nKanton Zürich: Bitte reichen Sie folgende fehlende Unterlagen nach: CV and diploma copies. Please send the missing documents by ' + dmy(addDays(docs, 10)) + '.' + footer,
      reply: { subject: 'Unterlagen erhalten / documents received', body: 'Ref. ' + ref + '\n\nThank you. We have received the documents. Kanton Zürich.' } },
    { id: 'approval', day: approval, role: 'canton', subject: '[SIMULATION] Visa application ' + ref + ' – decision',
      body: 'Ref. ' + ref + '. The application has been approved. Kanton Zürich, Switzerland.\nThe visa authorization is valid until ' + dmy(authExp) + '.\nPlease apply for the D visa at the Swiss representation.' + footer },
    { id: 'issued', day: issued, role: 'embassy', subject: '[SIMULATION] Visa D issued – Embassy of Switzerland',
      body: 'Ref. ' + ref + '\n\nYour visa has been issued and is ready for pick-up at the Embassy of Switzerland. Bring your passport.' + footer },
    { id: 'kreis', day: addDays(F, 2), role: 'kreisbuero', subject: '[SIMULATION] Visa holder registration – Stadt Zürich',
      body: 'Ref. ' + ref + '\n\nStadt Zürich, Switzerland. Your registration appointment (Termin) at the Kreisbüro is on ' + dmy(addDays(F, 8)) +
        '. Bring your passport with visa, lease, and the assignment contract. Please reply to confirm you will attend.' + footer,
      reply: { subject: 'Anmeldung bestätigt', body: 'Ref. ' + ref + '\n\nStadt Zürich. Your registration has been confirmed (Anmeldung bestätigt). The migration office will send you a biometrics appointment.',
               then: 'biometrics' } },
    { id: 'biometrics', day: null, role: 'canton', subject: '[SIMULATION] Visa: biometrics appointment – Migrationsamt Zürich',
      body: 'Ref. ' + ref + '\n\nKanton Zürich. Your appointment for biometric data capture is on {{+10}}. Please bring your passport.' + footer, afterDays: 3 },
    { id: 'card', day: null, role: 'canton', subject: '[SIMULATION] Visa: L permit card sent – Kanton Zürich',
      body: 'Ref. ' + ref + '\n\nKanton Zürich, Switzerland. Your L permit card has been issued and sent by post.' + footer, afterEvent: 'biometrics', afterDays: 21 }
  ] };
}

function createSim({ store, mailer, core, env, forwarding, calendar }) {
  const inboundDomain = env.INBOUND_DOMAIN || 'inbound.example.com';
  const appAt = (clock) => createApp({ store, mailer, core, env, forwarding, calendar, now: () => new Date(clock + 'T12:00:00Z') });
  const realToday = () => new Date().toISOString().slice(0, 10);
  const simAddr = (sim, role) => 'sim-' + role + '+' + sim.simToken + '@' + inboundDomain;

  async function getSim(parent) { return parent.simId ? store.get('account/' + parent.simId) : null; }

  async function send(sim, ev, body) {
    const msg = { to: sim.email, subject: ev.subject, text: body, fromName: ROLES[ev.role], replyTo: simAddr(sim, ev.role), simulationScript: true };
    await mailer.deliver(sim, msg);
  }

  /** Emails due by the simulation clock go out, and the tracker reads them. */
  async function release(app, sim) {
    for (const ev of sim.script) {
      if (ev.sent || !ev.day || ev.day > sim.clock) continue;
      let body = ev.body.replace('{{+10}}', dmy(addDays(ev.day, 10)));
      ev.sent = true; ev.sentDay = sim.clock;
      await send(sim, ev, body);
      app.ingest(sim, { id: 'sim-' + ev.id + '-' + ev.day, subject: ev.subject, body, from: ROLES[ev.role], threadUrl: '', dateIso: ev.day });
      sim.script.filter(x => x.afterEvent === ev.id && !x.day).forEach(x => { x.day = addDays(ev.day, x.afterDays); });
    }
  }

  async function start(parent, sc) {
    if (await getSim(parent)) throw Object.assign(new Error('A simulation is already running. Delete it first.'), { status: 409 });
    if (!sc.name || !/^\d{4}-\d{2}-\d{2}$/.test(sc.start || '') || !/^\d{4}-\d{2}-\d{2}$/.test(sc.flightArrival || '')) {
      throw Object.assign(new Error('Enter the applicant name, first work day and flight arrival date.'), { status: 400 });
    }
    const today = sc.simToday || realToday();
    const sim = { id: 'sim-' + tok(), email: parent.email, simulation: true, parentId: parent.id, createdAt: new Date().toISOString(),
                  verified: true, live: true, paused: false, senders: [], inboundToken: 'sim' + tok(), feedToken: tok() + tok(),
                  simToken: tok(), clock: today, country: 'Switzerland', applicant: {}, profile: {}, outbox: [], invites: {}, log: [] };
    const sw = swissScript(sc, today);
    sim.script = sw.events;
    const app = appAt(today);
    sim.matter = core.newMatter('main', 'Switzerland'); sim.matter.created = sim.createdAt;
    await store.set('account/' + sim.id, sim);
    await store.set('feed/' + sim.feedToken, sim.id);
    await store.set('simreply/' + sim.simToken, sim.id);
    parent.simId = sim.id; await store.set('account/' + parent.id, parent);
    await app.saveApplicant(sim, { name: sc.name, route: 'L_permit', start: sc.start, flightNumber: sc.flightNumber || '', flightArrival: sc.flightArrival,
                                   emails: ['hr-simulation@' + inboundDomain] });
    const s2 = await store.get('account/' + sim.id);
    // Same as choosing the country on the real page: the summary of the steps arrives first.
    const sum = app.stepsSummary(s2);
    await mailer.deliver(s2, { to: s2.email, subject: '[SIMULATION] Your Switzerland immigration steps' + (sum.approved ? '' : ' (pending counsel review)'),
      text: 'The steps for Switzerland, in order.\n\n' + app.stepsSummaryText(sum) }, { system: true });
    await release(app, s2);
    await app.save(s2);
    return state(parent);
  }

  /** Moves the clock on by n days (or to the next scripted email); one reminder email at the end. */
  async function advance(parent, n) {
    const sim = await getSim(parent);
    if (!sim) throw Object.assign(new Error('No simulation running.'), { status: 404 });
    let target;
    if (n === 'next') {
      const next = sim.script.filter(e => !e.sent && e.day && e.day > sim.clock).map(e => e.day).sort()[0];
      target = next || addDays(sim.clock, 7);
    } else target = addDays(sim.clock, Math.max(1, Math.min(31, +n || 1)));
    while (sim.clock < target) {
      sim.clock = addDays(sim.clock, 1);
      await release(appAt(sim.clock), sim);
    }
    const app = appAt(sim.clock);
    await app.save(sim);
    await app.dailyFor(await store.get('account/' + sim.id));
    return state(parent);
  }

  /** A reply to a simulation address: the fictional sender answers. */
  async function reply(role, simToken, p) {
    const id = await store.get('simreply/' + String(simToken || '').toLowerCase());
    const sim = id && await store.get('account/' + id);
    if (!sim || !ROLES[role]) return { ok: false, reason: 'unknown simulation address' };
    const from = String((p.FromFull && p.FromFull.Email) || p.From || '').toLowerCase();
    if (from !== sim.email) return { ok: false, reason: 'sender' };
    const app = appAt(sim.clock);
    const ev = sim.script.filter(e => e.role === role && e.sent && e.reply && !e.replied).pop();
    const answer = ev ? ev.reply : { subject: 'Re: ' + String(p.Subject || '').replace(/^(re:\s*)+/i, ''), body: 'Thank you for your message. (Automatic SIMULATION reply.)' };
    const subject = '[SIMULATION] Visa: ' + answer.subject;
    const body = answer.body + '\n\n--\nThis is a SIMULATION reply. No real person received your email.';
    await send(sim, { role, subject }, body);
    if (ev) {
      ev.replied = true;
      app.ingest(sim, { id: 'sim-reply-' + ev.id, subject, body, from: ROLES[role], threadUrl: '', dateIso: sim.clock });
      if (answer.then) sim.script.filter(x => x.id === answer.then && !x.day).forEach(x => { x.day = addDays(sim.clock, x.afterDays || 3); });
    }
    sim.log.push({ at: new Date().toISOString(), text: 'You replied to ' + ROLES[role] + '; it answered.' });
    await app.save(sim);
    return { ok: true };
  }

  async function state(parent) {
    const sim = await getSim(parent);
    if (!sim) return { running: false };
    const app = appAt(sim.clock);
    const st = app.state(sim);
    st.running = true; st.clock = sim.clock;
    st.script = sim.script.map(e => ({ id: e.id, from: ROLES[e.role], subject: e.subject, day: e.day, sent: !!e.sent, replied: !!e.replied, canReply: !!e.reply }));
    st.replyAddresses = Object.keys(ROLES).map(r => ({ role: ROLES[r], address: simAddr(sim, r) }));
    return st;
  }

  async function update(parent, f) {
    const sim = await getSim(parent);
    if (!sim) throw Object.assign(new Error('No simulation running.'), { status: 404 });
    const app = appAt(sim.clock);
    await app.saveApplicant(sim, Object.assign({ route: 'L_permit', emails: ['hr-simulation@' + inboundDomain] }, f));
    return state(parent);
  }

  async function done(parent, item) { const sim = await getSim(parent); await appAt(sim.clock).markDone(sim, item); return state(parent); }
  async function arrival(parent, date) { const sim = await getSim(parent); await appAt(sim.clock).confirmArrival(sim, date); return state(parent); }

  async function remove(parent) {
    const sim = await getSim(parent);
    if (sim) {
      if (calendar && sim.calendar) await calendar.disconnect(sim).catch(() => {}); // removes the SIMULATION calendar
      await store.del('feed/' + sim.feedToken); await store.del('simreply/' + sim.simToken); await store.del('account/' + sim.id);
    }
    delete parent.simId; await store.set('account/' + parent.id, parent);
    return { running: false };
  }

  async function calendarUrl(parent, provider) {
    const sim = await getSim(parent);
    if (!sim) throw Object.assign(new Error('No simulation running.'), { status: 404 });
    return { url: appAt(sim.clock).calendarConnectUrl(sim, provider) };
  }

  return { start, advance, reply, state, update, done, arrival, remove, calendarUrl };
}

module.exports = { createSim };
