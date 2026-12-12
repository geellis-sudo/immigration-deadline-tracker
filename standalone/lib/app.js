// The standalone tracker. People sign up with their email, pick the visa
// country, add the applicant and flight, and forward their visa emails to a
// private address. The tracker builds the timeline from the researched country
// process and sends escalating reminders, calendar entries and updates.
//
// Everything here is plain logic over a store, a mailer and the shared core,
// so it runs the same in tests and on Netlify.
const crypto = require('crypto');
const ics = require('./ics');

const DAY = 86400000;
const tok = (n) => crypto.randomBytes(n || 18).toString('base64url');
const norm = (e) => String(e || '').trim().toLowerCase();
const isEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 32);
const iso = (v) => { v = String(v || '').trim(); if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw httpError(400, 'Dates as YYYY-MM-DD.'); return v || null; };

// The notice every person must accept before signing up (two steps), word for word as approved.
const NOTICE_VERSION = '2026-12-11';
const NOTICE_TEXT = 'Important: please read before continuing. The visa steps, requirements, dates and deadlines in this tool are gathered automatically by an artificial intelligence (AI) model from publicly available sources, such as government and embassy websites. This information has not been reviewed, verified or approved by an attorney, and it may be incomplete, out of date or wrong for your situation. Immigration rules change often and depend on individual facts. Nothing in this tool constitutes, or is intended to constitute, legal advice, and using it does not create an attorney-client relationship. You are responsible for confirming every requirement and deadline with the relevant authorities or a qualified immigration attorney.';
const CONFIRM_TEXT = 'Just making sure: you understand that nothing here is legal advice, and that you should check important steps and deadlines with a qualified immigration attorney?';

function httpError(status, message) { const e = new Error(message); e.status = status; return e; }

function createApp({ store, mailer, core, env, now, forwarding, calendar, extractor }) {
  env = env || {};
  now = now || (() => new Date());
  const base = (env.BASE_URL || 'http://localhost:8888').replace(/\/$/, '');
  const inboundDomain = env.INBOUND_DOMAIN || 'inbound.example.com';
  const inboundUser = env.INBOUND_USER || 'track';
  const today = () => now().toISOString().slice(0, 10);

  const load = (id) => store.get('account/' + id);
  const save = (a) => store.set('account/' + a.id, a);

  // ---------- Sign-up and sign-in (email link, no passwords) -------------
  async function signup(email, ack) {
    email = norm(email);
    if (!isEmail(email)) throw httpError(400, 'Enter a valid email address.');
    // Both acknowledgments are required: the notice (checkbox + "I agree") and the "Yes, I understand" confirmation.
    ack = ack || {};
    if (!ack.notice || !ack.confirm) throw httpError(400, 'Please read the notice, tick the box, click "I agree", then confirm "Yes, I understand".');
    const when = (v) => { const t = Date.parse(v); return isNaN(t) ? now().toISOString() : new Date(t).toISOString(); };
    const record = { version: NOTICE_VERSION, noticeAgreedAt: when(ack.notice), confirmedAt: when(ack.confirm), recordedAt: now().toISOString() };
    let id = await store.get('email/' + sha(email));
    let a = id ? await load(id) : null;
    if (!a) {
      a = { id: tok(12), email, createdAt: now().toISOString(), verified: false, inboundToken: tok(9).toLowerCase().replace(/[^a-z0-9]/g, 'x'),
            feedToken: tok(24), senders: [], country: null, live: false, paused: false, matter: null, applicant: {}, profile: {},
            outbox: [], invites: {}, log: [] };
      await store.set('email/' + sha(email), a.id);
      await store.set('inbound/' + a.inboundToken, a.id);
      await store.set('feed/' + a.feedToken, a.id);
    }
    a.acknowledgments = (a.acknowledgments || []).concat(record).slice(-20);
    const t = tok(24);
    await store.set('login/' + t, { id: a.id, exp: now().getTime() + 30 * 60000 });
    const link = base + '/?login=' + t;
    await mailer.deliver(a, { to: email, subject: 'Your sign-in link for the deadline tracker',
      text: 'Open this link within 30 minutes to sign in:\n\n' + link + '\n\nIf you did not ask for this, ignore this email.' }, { system: true });
    await save(a);
    // Until outgoing email is switched on, show the link on screen instead.
    return mailer.enabled ? { sent: true } : { sent: false, previewLink: link };
  }

  async function login(t) {
    const rec = await store.get('login/' + t);
    if (!rec || rec.exp < now().getTime()) throw httpError(401, 'This sign-in link has expired. Ask for a new one.');
    await store.del('login/' + t);
    const a = await load(rec.id);
    a.verified = true; await save(a);
    const s = tok(24);
    await store.set('session/' + s, { id: a.id, exp: now().getTime() + 90 * DAY });
    return { session: s };
  }

  async function auth(session) {
    const rec = session && await store.get('session/' + session);
    if (!rec || rec.exp < now().getTime()) throw httpError(401, 'Please sign in again.');
    if (rec.exp - now().getTime() < 60 * DAY) { rec.exp = now().getTime() + 90 * DAY; await store.set('session/' + session, rec); } // sliding
    const a = await load(rec.id);
    if (!a) throw httpError(401, 'Account not found.');
    return a;
  }

  // ---------- What the web page shows -------------------------------------
  function profileFor(a) {
    const p = {};
    Object.keys(a.profile || {}).forEach(k => { p[k] = { value: a.profile[k], approved: a.profile[k] ? 'yes' : '' }; });
    return p;
  }
  function refreshTravel(a) {
    if (!a.matter) return [];
    return core.applyTravel(a.matter, profileFor(a), today());
  }
  // The country's researched steps, plus the person's own changes (added,
  // changed and removed steps, from the page or from an attorney's email).
  function rules(a) {
    const base = core.countryRules(a.country), ed = a.stepEdits;
    if (!ed) return base;
    // Shallow copy: the rule set holds RegExps (email patterns) that must stay intact.
    return Object.assign({}, base, { steps: base.steps.map(st => ed.changed[st.id] ? Object.assign({}, st, ed.changed[st.id]) : st)
      .concat(ed.added.map(x => Object.assign({}, x))) });
  }
  const removedSet = (a) => new Set((a.stepEdits || {}).removed || []);
  function planFor(a, r) { const rm = removedSet(a); return core.buildPlan(r, a.matter).filter(it => !rm.has(it.id)); }

  // ---------- Summary of the country's steps ------------------------------
  const ANCHORS = { target_start: 'the first work day', target_end: 'the end of the assignment', arrival: 'arrival in the country' };
  function whenText(r, w) {
    if (!w) return 'when the authorities send the date';
    if (/^\d{4}-\d{2}-\d{2}$/.test(w.from || '')) return 'on ' + w.from;
    const anchor = ANCHORS[w.from] || ('"' + ((r.steps.find(x => x.id === w.from) || {}).title || w.from) + '"');
    const n = Math.abs(w.days), unit = w.businessDays ? 'working day' : 'day';
    const amount = !w.businessDays && n >= 14 && n % 7 === 0 ? (n / 7) + ' week' + (n / 7 === 1 ? '' : 's') : n + ' ' + unit + (n === 1 ? '' : 's');
    return w.days === 0 ? 'on ' + anchor : amount + (w.days < 0 ? ' before ' : ' after ') + anchor;
  }
  function stepsSummary(a) {
    // No counsel-approval gate: the two acknowledgments at sign-up are the cover; review by an attorney is only suggested.
    const r = rules(a);
    return { country: a.country, overview: r.summary || '',
      routes: Object.keys(r.routes).map(id => r.routes[id]),
      steps: r.steps.filter(st => !removedSet(a).has(st.id)).map(st => ({ title: st.title, when: whenText(r, st.when), critical: !!st.critical, difficulty: st.difficulty, note: st.note || '' })) };
  }
  function stepsSummaryText(sum) {
    const lines = [];
    lines.push(sum.overview, '', 'Permit routes:'); sum.routes.forEach(x => lines.push('- ' + x));
    lines.push('', 'Steps (CRITICAL = must not be missed):');
    sum.steps.forEach((st, i) => lines.push((i + 1) + '. ' + (st.critical ? 'CRITICAL: ' : '') + st.title + '\n   When: ' + st.when + (st.note ? '\n   ' + st.note : '')));
    lines.push('', 'Your exact dates appear once you add the first work day and flight, and update as emails arrive: ' + base + '/');
    return lines.join('\n');
  }

  /** The email with the steps summary attached (wording as approved): formatted HTML body, PDF attachment. */
  async function stepsSummaryEmail(a) {
    const c = a.country, sum = stepsSummary(a);
    const doc = require('./summary-doc.js'), meta = { date: today(), email: a.email, base };
    const intro = 'Attached is a summary of the steps for your ' + c + ' work visa, for your records.';
    const text = intro + '\n\n' +
            'This summary was generated by an AI model from public sources and has not been reviewed by an attorney. It is not legal advice. ' +
            'If you\'d like, you can submit this list to a qualified immigration attorney who has experience with visa applications to ' + c + '.\n\n' + stepsSummaryText(sum);
    return { to: a.email, subject: (a.simulation ? '[SIMULATION] ' : '') + 'Your immigration steps summary for ' + c,
      text, html: doc.summaryHtml(sum, meta, intro),
      attachments: [{ name: 'Immigration steps summary - ' + c + '.pdf', type: 'application/pdf', content: await doc.summaryPdf(sum, meta) }] };
  }


  // ---------- Events for the calendar (feed and connected calendar) -------
  function calendarEvents(a) {
    if (!a.country || !a.matter) return [];
    const r = rules(a), events = [];
    refreshTravel(a);
    planFor(a, r).filter(it => it.status === 'open' && it.due).forEach(it => {
      core.calendarEntries(r, a.matter, it).forEach(e => events.push({
        key: e.key, uid: e.key.replace(/[^A-Za-z0-9#_-]/g, '_') + '.' + a.id + '@tracker', date: e.date,
        title: e.title, description: e.description || '',
        alarmsDays: (e.popupMinutes || []).map(m => Math.round((m + 540) / 1440))
      }));
    });
    return events;
  }
  /** Brings the connected calendar up to date. Never throws: problems go to the activity log. */
  async function syncCalendar(a) {
    if (!calendar || !a.calendar || a.calendar.status !== 'connected') return null;
    try {
      const r = await calendar.sync(a, calendarEvents(a));
      if (r.added || r.moved || r.removed) a.log.push({ at: now().toISOString(), text: 'Calendar updated: ' + r.added + ' added, ' + r.moved + ' moved, ' + r.removed + ' removed.' });
      return r;
    } catch (e) {
      if (e.status === 400 || e.status === 401 || /invalid_grant/i.test(e.message)) a.calendar.status = 'reconnect';
      a.log.push({ at: now().toISOString(), text: 'Could not update your calendar: ' + e.message });
      return null;
    }
  }

  function state(a) {
    const out = {
      email: a.email, acknowledged: (a.acknowledgments || []).slice(-1)[0] || null, country: a.country, live: a.live, paused: a.paused, sendingEnabled: mailer.enabled,
      inboundAddress: inboundUser + '+' + a.inboundToken + '@' + inboundDomain,
      feedUrl: base + '/cal/' + a.feedToken + '.ics', senders: a.senders,
      forwarding: a.forwarding ? { provider: a.forwarding.provider, status: a.forwarding.status, confirmLink: a.forwarding.confirmLink || null } : null,
      calendar: a.calendar ? { provider: a.calendar.provider, status: a.calendar.status, name: a.calendar.name, lastSync: a.calendar.lastSync || null,
        events: Object.keys(a.calendar.events || {}).length } : null,
      stepsSummary: a.country ? stepsSummary(a) : null, stepsSummarySentAt: a.stepsSummaryDeliveredAt || null,
      countries: core.availableCountries().map(n => { const r = core.countryRules(n); return {
        name: n, routes: Object.keys(r.routes).map(id => ({ id, label: r.routes[id] })) }; }),
      applicant: a.applicant, flight: a.profile ? { number: a.profile.flight_number || '', arrival: a.profile.flight_arrival_date || '',
        actual: a.profile.actual_arrival_date || '' } : {},
      contacts: [1, 2, 3].map(i => a.profile['contact_' + i + '_email'] || '').filter(Boolean),
      outbox: (a.outbox || []).slice(-10).reverse(), log: (a.log || []).slice(-10).reverse(), items: [], today: []
    };
    if (!a.country || !a.matter) return out;
    const r = rules(a);
    refreshTravel(a);
    const plan = planFor(a, r);
    out.arrival = core.arrivalInfo(a.matter);
    out.refs = a.matter.refs;
    out.steps = stepView(a, r);
    out.removedSteps = r.steps.filter(st => removedSet(a).has(st.id)).map(st => ({ id: st.id, title: st.title }));
    out.proposals = (a.proposals || []).filter(p => p.status === 'pending');
    out.stepLog = (a.stepLog || []).slice(-30).reverse();
    out.reading = (a.pendingReads || []).map(q => ({ id: q.id, subject: q.subject, error: q.error || null }));
    out.aiReader = !!(extractor && extractor.enabled);
    out.items = plan.map(it => ({ id: it.id, title: it.title, due: it.due, status: it.status, critical: !!it.critical,
      basis: it.basis || '', source: it.source, note: it.note || '' }));
    out.today = core.digestLines(r, a.matter, plan, today()).map(l => l.split('\n')[0].replace(/^- \[[^\]]+\] /, ''));
    return out;
  }

  // ---------- Editing the steps (person, or accepted attorney proposals) --
  const DIFF = ['complex', 'moderate', 'simple', 'milestone'];
  function stepView(a, r) {
    const ed = a.stepEdits || { added: [], changed: {}, removed: [] }, rm = removedSet(a);
    return r.steps.filter(st => !rm.has(st.id)).map(st => ({ id: st.id, title: st.title, when: whenText(r, st.when),
      timing: st.when ? { from: st.when.from, days: st.when.days } : null, difficulty: st.difficulty, critical: !!st.critical, note: st.note || '',
      mine: ed.added.some(x => x.id === st.id), edited: !!ed.changed[st.id] }));
  }
  function timingFrom(r, f, selfId) {
    if (f.date) return { from: iso(f.date), days: 0, businessDays: false };
    if (f.from) {
      const ok = ['target_start', 'arrival', 'target_end'].includes(f.from) || r.steps.some(x => x.id === f.from && x.id !== selfId);
      const days = Math.round(Number(f.days || 0));
      if (!ok) throw httpError(400, 'Unknown starting point for the timing.');
      if (!isFinite(days) || Math.abs(days) > 1500) throw httpError(400, 'Days must be a number.');
      return { from: f.from, days, businessDays: false };
    }
    return null;
  }
  /** op: {action: add|change|remove|restore, id, title, date | from+days, difficulty, critical, note}. */
  async function editStep(a, op, source) {
    if (!a.country || !a.matter) throw httpError(400, 'Choose the visa country first.');
    a.stepEdits = a.stepEdits || { added: [], changed: {}, removed: [] };
    const ed = a.stepEdits, r = rules(a), find = (id) => r.steps.find(x => x.id === id);
    const fields = (f, keep) => {
      const out = {};
      if (f.title !== undefined) { out.title = String(f.title || '').trim().slice(0, 140); if (!out.title) throw httpError(400, 'Give the step a title.'); }
      if (f.difficulty !== undefined) { if (!DIFF.includes(f.difficulty)) throw httpError(400, 'Unknown difficulty.'); out.difficulty = f.difficulty; }
      if (f.critical !== undefined) out.critical = !!f.critical;
      if (f.note !== undefined) out.note = String(f.note || '').trim().slice(0, 500);
      const w = timingFrom(r, f, keep); if (w) out.when = w;
      return out;
    };
    let title, detail = '';
    if (op.action === 'add') {
      const st = Object.assign({ id: 'my_' + tok(5).toLowerCase().replace(/[^a-z0-9]/g, 'x'), difficulty: 'moderate', critical: false, note: '' }, fields(op));
      if (!st.title) throw httpError(400, 'Give the step a title.');
      if (!st.when) throw httpError(400, 'Give the step a date, or a number of days before or after something.');
      ed.added.push(st); title = st.title; detail = whenText(r, st.when);
    } else if (op.action === 'change') {
      const cur = find(op.id); if (!cur || removedSet(a).has(op.id)) throw httpError(404, 'Step not found.');
      const ch = fields(op, op.id);
      const mine = ed.added.find(x => x.id === op.id);
      if (mine) Object.assign(mine, ch); else ed.changed[op.id] = Object.assign(ed.changed[op.id] || {}, ch);
      title = ch.title || cur.title; detail = Object.keys(ch).map(k => k === 'when' ? 'timing: ' + whenText(r, ch.when) : k + ': ' + ch[k]).join('; ');
    } else if (op.action === 'remove') {
      const cur = find(op.id); if (!cur) throw httpError(404, 'Step not found.');
      const i = ed.added.findIndex(x => x.id === op.id);
      if (i >= 0) ed.added.splice(i, 1); else if (!ed.removed.includes(op.id)) ed.removed.push(op.id);
      title = cur.title;
    } else if (op.action === 'restore') {
      const cur = find(op.id); if (!cur) throw httpError(404, 'Step not found.');
      ed.removed = ed.removed.filter(x => x !== op.id); delete ed.changed[op.id];
      title = core.countryRules(a.country).steps.find(x => x.id === op.id).title;
    } else throw httpError(400, 'Unknown action.');
    a.stepLog = (a.stepLog || []).concat({ at: now().toISOString(), action: op.action, title, detail, source: source || 'you' }).slice(-200);
    await syncCalendar(a);
    await save(a);
    return state(a);
  }

  /** Accept or reject a change the AI found in a forwarded email. */
  async function decideProposal(a, id, accept) {
    const p = (a.proposals || []).find(x => x.id === id && x.status === 'pending');
    if (!p) throw httpError(404, 'That suggestion is no longer open.');
    const src = 'email "' + p.source.subject + '" from ' + p.source.from;
    if (!accept) {
      p.status = 'rejected';
      a.stepLog = (a.stepLog || []).concat({ at: now().toISOString(), action: 'rejected', title: p.title, detail: p.action + ' suggested', source: src }).slice(-200);
      await save(a); return state(a);
    }
    const op = { action: p.action, id: p.stepId, title: p.title, difficulty: p.difficulty, critical: p.critical, note: p.note };
    if (p.timing.kind === 'date') op.date = p.timing.date;
    if (p.timing.kind === 'relative') { op.from = p.timing.from; op.days = p.timing.days; }
    if (p.action === 'change' && p.timing.kind === 'unchanged') delete op.date;
    p.status = 'accepted';
    return editStep(a, op, src);
  }

  /** Reads queued forwarded emails for step changes (Claude API). Never throws. */
  async function processPending(a) {
    if (!extractor || !extractor.enabled || !(a.pendingReads || []).length || !a.country) return 0;
    let n = 0;
    for (const q of a.pendingReads.slice()) {
      try {
        const r = rules(a);
        const found = await extractor.extract(a.country, stepView(a, r), q);
        const valid = found.filter(p => p.action === 'add' || r.steps.some(x => x.id === p.stepId)).slice(0, 20);
        valid.forEach(p => { a.proposals = (a.proposals || []).concat(Object.assign({ id: tok(6), status: 'pending', source: { from: q.from, subject: q.subject, at: q.at } }, p)); });
        a.log.push({ at: now().toISOString(), text: 'Read "' + q.subject + '" for step changes: ' + (valid.length ? valid.length + ' suggestion(s) to review' : 'none found') + '.' });
        a.pendingReads = a.pendingReads.filter(x => x.id !== q.id); n += valid.length; // the email text is dropped once read
      } catch (e) {
        q.tries = (q.tries || 0) + 1; q.error = e.message;
        if (q.tries >= 3) { a.pendingReads = a.pendingReads.filter(x => x.id !== q.id); a.log.push({ at: now().toISOString(), text: 'Could not read "' + q.subject + '" for step changes: ' + e.message }); }
      }
    }
    await save(a);
    return n;
  }
  async function processPendingById(id) { const a = await load(id); return a ? processPending(a) : 0; }

  // ---------- Settings from the web page ---------------------------------
  async function setCountry(a, name) {
    if (!core.availableCountries().includes(name)) throw httpError(400, 'No process for ' + name + ' yet.');
    if (a.country !== name) {
      a.country = name; a.matter = core.newMatter('main', name); a.matter.created = now().toISOString(); a.invites = {};
      // Send the summary of the country's steps right away (the person asked for it by choosing the country).
      const rec = await mailer.deliver(a, await stepsSummaryEmail(a), { system: true });
      a.stepsSummarySentAt = now().toISOString();
      a.stepsSummaryDeliveredAt = rec.sent ? a.stepsSummarySentAt : null;
      a.stepsSummaryFormat = rec.sent ? SUMMARY_FORMAT : null;
      await syncCalendar(a);
    }
    await save(a); return state(a);
  }

  /** Emails the steps summary if it was never actually delivered (e.g. the country was chosen while
   *  email was still switched off), or again when the person asks (force). */
  const SUMMARY_FORMAT = 'pdf1'; // bump to re-send everyone the summary once in a new format
  async function sendSummary(a, force) {
    if (!a.country || !mailer.enabled || (a.stepsSummaryDeliveredAt && a.stepsSummaryFormat === SUMMARY_FORMAT && !force)) return false;
    const rec = await mailer.deliver(a, await stepsSummaryEmail(a), { system: true });
    if (rec.sent) { a.stepsSummarySentAt = a.stepsSummaryDeliveredAt = now().toISOString(); a.stepsSummaryFormat = SUMMARY_FORMAT; }
    await save(a); return rec.sent;
  }

  async function saveApplicant(a, f) {
    if (!a.country) throw httpError(400, 'Choose the visa country first.');
    const r = rules(a);
    if (f.route && !r.routes[f.route]) throw httpError(400, 'Unknown permit route.');
    const emails = (f.emails || []).map(norm).filter(Boolean);
    emails.forEach(e => { if (!isEmail(e)) throw httpError(400, 'Not an email address: ' + e); });
    a.applicant = { name: String(f.name || '').trim().slice(0, 120), route: f.route || null, start: iso(f.start), end: iso(f.end),
                    reference: String(f.reference || '').trim().slice(0, 60) };
    const m = a.matter;
    m.route = a.applicant.route || m.route; m.targetStart = a.applicant.start; m.targetEnd = a.applicant.end;
    if (a.applicant.reference && !m.refs.includes(a.applicant.reference)) m.refs.push(a.applicant.reference);
    a.profile = Object.assign(a.profile || {}, {
      flight_number: String(f.flightNumber || '').trim().slice(0, 12), flight_arrival_date: iso(f.flightArrival) || '',
      actual_arrival_date: iso(f.actualArrival) || a.profile.actual_arrival_date || ''
    });
    [1, 2, 3].forEach(i => { a.profile['contact_' + i + '_email'] = emails[i - 1] || ''; });
    const changes = refreshTravel(a);
    if (changes.length) a.log.push({ at: now().toISOString(), text: changes.join('; ') });
    await syncCalendar(a);
    await save(a); return state(a);
  }

  async function addSender(a, email) {
    email = norm(email);
    if (!isEmail(email)) throw httpError(400, 'Enter a valid email address.');
    if (!a.senders.includes(email) && email !== a.email) a.senders.push(email);
    await save(a); return state(a);
  }

  async function markDone(a, itemId) { a.matter.done[itemId] = true; await syncCalendar(a); await save(a); return state(a); }

  async function confirmArrival(a, date) {
    core.confirmArrival(a.matter, iso(date), today());
    a.profile.actual_arrival_date = date;
    await syncCalendar(a);
    await save(a); return state(a);
  }

  async function setLive(a, live) {
    if (live) {
      if (!a.country) throw httpError(400, 'Choose the visa country first.');
    }
    a.live = !!live; await save(a); return state(a);
  }

  async function setPaused(a, paused) { a.paused = !!paused; await save(a); return state(a); }

  /** Deletes the account and everything stored for it. */
  async function deleteAccount(a) {
    if (calendar && a.calendar) await calendar.disconnect(a).catch(() => {});
    await store.del('email/' + sha(a.email)); await store.del('inbound/' + a.inboundToken); await store.del('feed/' + a.feedToken);
    for (const k of await store.list('session/')) { const s = await store.get(k); if (s && s.id === a.id) await store.del(k); }
    await store.del('account/' + a.id);
    return { deleted: true };
  }

  // ---------- Inbound email (Postmark inbound webhook JSON) ---------------
  function forwardedDate(text, fallback) {
    const m = String(text || '').match(/^\s*(?:Date|Sent|Datum|Gesendet|Envoyé|Inviato)\s*:\s*(.+)$/im);
    const t = m ? Date.parse(m[1].replace(/\s+at\s+/i, ' ')) : NaN;
    const d = !isNaN(t) ? new Date(t) : (fallback ? new Date(fallback) : now());
    return isNaN(d) ? today() : d.toISOString().slice(0, 10);
  }

  async function inbound(p) {
    const hash = String(p.MailboxHash || '').toLowerCase() ||
      ((String(p.OriginalRecipient || p.To || '').match(/\+([a-z0-9]+)@/i) || [])[1] || '').toLowerCase();
    const id = hash && await store.get('inbound/' + hash);
    if (!id) return { ok: false, reason: 'unknown address' };
    const a = await load(id);
    const from = norm((p.FromFull && p.FromFull.Email) || p.From);
    const note = (text) => { a.log.push({ at: now().toISOString(), text }); a.log = a.log.slice(-50); };
    const inboundAddr = inboundUser + '+' + a.inboundToken + '@' + inboundDomain;
    // 0. Google's forwarding confirmation for this address: confirm it, then
    //    finish the Gmail filter. Only the confirmation link is used.
    if (from === 'forwarding-noreply@google.com' && /Gmail Forwarding Confirmation/i.test(p.Subject || '') && forwarding) {
      const r = await forwarding.confirmGmailLink(p.TextBody || p.HtmlBody);
      a.forwarding = a.forwarding || { provider: 'google', status: 'awaiting-confirmation' };
      if (!r.ok && r.link) a.forwarding.confirmLink = r.link;
      try { await forwarding.gmailContinue(a, inboundAddr); } catch (e) { note('Gmail filter not created yet: ' + e.message); }
      if (a.forwarding.status === 'done') delete a.forwarding.confirmLink;
      note(a.forwarding.status === 'done' ? 'Gmail forwarding confirmed and the "Visa" filter is on.' :
           r.ok ? 'Gmail forwarding confirmed. Finishing the filter.' : 'Gmail asked to confirm forwarding: click "Confirm forwarding" on this page.');
      await save(a); return { ok: true, gmailConfirmation: true };
    }
    // 1. Only mail that is the account holder's own: sent or forwarded by
    //    them (or an address they added), or addressed to them (auto-forward
    //    keeps the original sender; CC'd mail lists them as a recipient).
    const mine = [a.email].concat(a.senders);
    const addrs = [].concat(p.ToFull || [], p.CcFull || []).map(x => norm(x.Email));
    const hdr = (p.Headers || []).filter(h => /^X-Forwarded-(For|To)$/i.test(h.Name)).map(h => String(h.Value).toLowerCase()).join(' ');
    const ownMail = mine.includes(from) || addrs.some(x => mine.includes(x)) || mine.some(x => hdr.includes(x));
    if (!ownMail) { note('Ignored an email from ' + from + ' (not your address).'); await save(a); return { ok: false, reason: 'sender' }; }
    // Simulation emails never feed a real timeline (e.g. via the Gmail filter).
    if (/\[SIMULATION\]/i.test(p.Subject || '')) { note('Ignored a simulation email.'); await save(a); return { ok: false, reason: 'simulation' }; }
    // 2. Only emails with "Visa" in the subject are read. Others are dropped unread.
    if (!core.subjectAllowed(p.Subject)) { note('Ignored "' + String(p.Subject || '').slice(0, 80) + '": no "Visa" in the subject.'); await save(a); return { ok: false, reason: 'subject' }; }
    if (!a.country || !a.matter) { note('Received "' + p.Subject + '" before a country was chosen. Choose the country, then forward it again.'); await save(a); return { ok: false, reason: 'no country' }; }
    const body = p.TextBody || String(p.HtmlBody || '').replace(/<[^>]+>/g, ' ');
    const msg = { id: p.MessageID || tok(8), subject: p.Subject, body, from, threadUrl: '', dateIso: forwardedDate(body, p.Date) };
    const changed = ingest(a, msg);
    if (changed) await syncCalendar(a);
    // Queue it to be read for step changes (e.g. from the person's attorney). Only PDF and text attachments.
    let queued = false;
    if (extractor && extractor.enabled && !(a.pendingReads || []).some(x => x.id === msg.id)) {
      const pdfs = (p.Attachments || []).filter(x => /pdf/i.test(x.ContentType || '') && (x.ContentLength || 0) < 4e6).slice(0, 3).map(x => ({ name: x.Name, data: x.Content }));
      const texts = (p.Attachments || []).filter(x => /^text\//i.test(x.ContentType || '')).slice(0, 3)
        .map(x => '\n\n--- Attachment ' + x.Name + ' ---\n' + Buffer.from(x.Content || '', 'base64').toString('utf8'));
      a.pendingReads = (a.pendingReads || []).concat({ id: msg.id, at: now().toISOString(), from, subject: String(p.Subject || '').slice(0, 200),
        text: (body + texts.join('')).slice(0, 30000), pdfs }).slice(-5);
      queued = true;
    }
    await save(a);
    return { ok: true, changed, queued, accountId: a.id };
  }

  /** Reads one visa email into the account's timeline. The email itself is
   *  not kept; only the dates and short excerpts are. Returns changes. */
  function ingest(a, msg) {
    const note = (text) => { a.log.push({ at: now().toISOString(), text }); a.log = a.log.slice(-50); };
    const r = rules(a);
    const res = core.classify(r, msg);
    if (!res.relevant) { note('Read "' + msg.subject + '": not about ' + a.country + '; nothing changed.'); return 0; }
    let n = core.applyFindings(a.matter, res.findings, msg);
    if (n) core.recordNews(a.matter, res.findings, msg);
    n += core.noteFlight(a.matter, res, msg);
    if (res.route && !a.matter.route) { a.matter.route = res.route; n++; }
    if (res.ref && !a.matter.refs.includes(res.ref)) { a.matter.refs.push(res.ref); n++; }
    note('Read "' + msg.subject + '": ' + (res.findings.map(f => f.step + ' ' + f.date).join(', ') || 'no dates') + (n ? '' : ' (no change)'));
    return n;
  }

  // ---------- Calendar feed -----------------------------------------------
  async function calendarFeed(feedToken) {
    const id = await store.get('feed/' + String(feedToken || '').replace(/\.ics$/, ''));
    const a = id && await load(id);
    if (!a) throw httpError(404, 'Not found');
    const events = calendarEvents(a);
    return ics.feed(a.simulation ? 'Visa Tracker SIMULATION' : 'Immigration deadlines', events, now());
  }

  // ---------- Daily run: reminders, invites, updates ----------------------
  async function dailyFor(a) {
    if (!a.country || !a.matter || a.paused) return { skipped: true };
    const r = rules(a);
    await syncCalendar(a); // the person's own calendar stays current, in preview too
    refreshTravel(a);
    const plan = planFor(a, r);
    const t = today();
    const lines = core.digestLines(r, a.matter, plan, t, true);
    const sent = [];
    const pre = a.simulation ? '[SIMULATION] ' : '';
    if (lines.length) {
      sent.push(await mailer.deliver(a, { to: a.email,
        subject: pre + (core.digestUrgent(lines) ? 'URGENT: ' : '') + 'Immigration deadlines: ' + lines.length + ' item(s) for ' + t,
        text: 'Needing attention today (' + t + '):\n\n' + lines.join('\n') +
              '\n\nReminders get more frequent as a deadline nears and stop once you mark the item done.' +
              ' CRITICAL items repeat every day while overdue.\n\nMark items done, or update the flight: ' + base + '/' }));
    }
    // Critical items as calendar invites, updated or cancelled when they move.
    const crit = {};
    // (Not needed when the tracker writes to the person's calendar itself, or in a simulation.)
    const calendarConnected = !!(a.calendar && a.calendar.status === 'connected');
    if (!a.simulation && !calendarConnected) plan.filter(it => it.critical && it.status === 'open').forEach(it => { crit[it.id] = it; });
    a.invites = a.invites || {};
    for (const id of Object.keys(crit)) {
      const it = crit[id], prev = a.invites[id];
      if (prev && prev.date === it.due) continue;
      const seq = prev ? prev.seq + 1 : 0;
      const ev = { uid: 'crit-' + id + '.' + a.id + '@tracker', seq, date: it.due, title: 'CRITICAL: ' + it.title,
                   description: [it.title, it.basis ? 'Date basis: ' + it.basis : '', it.note].filter(Boolean).join('\n\n'),
                   organizer: env.FROM_ADDRESS || 'tracker@example.com', attendee: a.email, alarmsDays: core.criticalEscalation().popupDays };
      sent.push(await mailer.deliver(a, { to: a.email,
        subject: (prev ? 'Moved: critical deadline now ' : 'Calendar: critical deadline on ') + it.due,
        text: it.title + '\nDue: ' + it.due + (prev ? ' (was ' + prev.date + ')' : '') + (it.basis ? '\n' + it.basis : '') +
              '\n\nOpen the attachment to add or update it in your calendar.',
        attachments: [{ name: 'deadline.ics', type: 'text/calendar; method=REQUEST', content: ics.invite('REQUEST', ev, now()) }] }));
      a.invites[id] = { seq, date: it.due, title: it.title };
    }
    for (const id of Object.keys(a.invites)) {
      if (crit[id]) continue;
      if (calendarConnected) { delete a.invites[id]; continue; } // the connected calendar has it now
      const prev = a.invites[id];
      const ev = { uid: 'crit-' + id + '.' + a.id + '@tracker', seq: prev.seq + 1, date: prev.date, title: 'CRITICAL: ' + prev.title,
                   description: 'Done or no longer needed.', organizer: env.FROM_ADDRESS || 'tracker@example.com', attendee: a.email };
      sent.push(await mailer.deliver(a, { to: a.email, subject: 'Done: critical deadline of ' + prev.date + ' removed',
        text: prev.title + ' is done or no longer needed.',
        attachments: [{ name: 'cancel.ics', type: 'text/calendar; method=CANCEL', content: ics.invite('CANCEL', ev, now()) }] }));
      delete a.invites[id];
    }
    // Updates to the people the user listed (e.g. HR at the employer).
    for (const c of core.contactsFromProfile(profileFor(a))) {
      const u = core.contactUpdate(r, a.matter, plan, t, c);
      if (u && a.simulation) sent.push(await mailer.deliver(a, { to: a.email, subject: pre + u.subject + ' (copy of what ' + u.to + ' would get)', text: u.body }));
      else if (u) sent.push(await mailer.deliver(a, { to: u.to, subject: u.subject, text: u.body }));
    }
    if (a.live && mailer.enabled) a.matter.news = [];
    await save(a);
    return { sent: sent.length };
  }

  async function daily() {
    const out = [];
    for (const k of await store.list('account/')) {
      const a = await store.get(k);
      if (a.simulation) continue;
      try { await sendSummary(a, false); out.push(Object.assign({ id: a.id }, await dailyFor(a))); }
      catch (e) { out.push({ id: a.id, error: e.message }); }
    }
    return out;
  }

  // ---------- Forwarding rule in the person's own mailbox ----------------
  function connectUrl(a, provider) {
    if (!forwarding) throw httpError(501, 'Not configured.');
    return forwarding.authUrl(provider, a.id);
  }
  async function connectCallback(provider, code, st) {
    const d = forwarding.readState(st);
    if (d.p !== provider) throw httpError(400, 'Mismatched provider.');
    const a = await load(d.a);
    if (!a) throw httpError(404, 'Account not found.');
    await forwarding.callback(provider, code, a, inboundUser + '+' + a.inboundToken + '@' + inboundDomain);
    a.log.push({ at: now().toISOString(), text: provider === 'microsoft' ? 'Outlook rule created: emails with "Visa" in the subject are forwarded here.' :
      a.forwarding.status === 'done' ? 'Gmail filter created: emails with "Visa" in the subject are forwarded here.' :
      'Gmail connected. One step left in Gmail: add the forwarding address shown on this page.' });
    await save(a);
    return a;
  }

  // ---------- Deadlines straight into the person's calendar ----------------
  function calendarConnectUrl(a, provider) {
    if (!calendar) throw httpError(501, 'Not configured.');
    return calendar.authUrl(provider, a.id);
  }
  async function calendarCallback(provider, code, st) {
    const d = calendar.readState(st);
    if (d.p !== provider || d.k !== 'cal') throw httpError(400, 'Mismatched permission.');
    const a = await load(d.a);
    if (!a) throw httpError(404, 'Account not found.');
    if (a.calendar) await calendar.disconnect(a).catch(() => {});
    await calendar.callback(provider, code, a, a.simulation ? 'Visa Tracker SIMULATION' : 'Immigration deadlines');
    a.log.push({ at: now().toISOString(), text: 'Calendar connected: deadlines go into the "' + a.calendar.name + '" calendar and update by themselves.' });
    await syncCalendar(a);
    await save(a);
    return a;
  }
  async function calendarDisconnect(a) {
    if (calendar && a.calendar) await calendar.disconnect(a);
    a.log.push({ at: now().toISOString(), text: 'Calendar disconnected and the tracker\'s calendar removed.' });
    await save(a); return state(a);
  }

  return { sendSummary, editStep, decideProposal, processPending, processPendingById, connectUrl, connectCallback, calendarConnectUrl, calendarCallback, calendarDisconnect, syncCalendar, calendarEvents, stepsSummary, stepsSummaryText, stepsSummaryEmail, signup, login, auth, state, setCountry, saveApplicant, addSender, markDone, confirmArrival, setLive, setPaused,
           deleteAccount, inbound, ingest, calendarFeed, daily, dailyFor, load, save };
}

module.exports = { createApp, httpError, NOTICE_TEXT, CONFIRM_TEXT, NOTICE_VERSION };
