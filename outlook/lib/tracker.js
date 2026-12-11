// Visa Tracker for Microsoft 365. Same rules, planning and reminder logic as
// the Google version (loaded from the shared core); this file only talks to
// Microsoft Graph.
const { loadCore } = require('./core');
const { createGraph } = require('./graph');
const { createStore } = require('./store');
const fs = require('fs');
const { parseCsv } = require('./csv');

function settingsFromEnv(env) {
  const bool = (v, d) => v === undefined || v === '' ? d : /^(1|true|yes)$/i.test(v);
  return {
    tenantId: env.TENANT_ID, clientId: env.CLIENT_ID, clientSecret: env.CLIENT_SECRET,
    trackerMailbox: env.TRACKER_MAILBOX, mainAccount: env.MAIN_ACCOUNT_EMAIL,
    timeZone: env.TIME_ZONE || 'America/New_York',
    calendarName: env.CALENDAR_NAME || 'Visa Tracker',
    countries: (env.ENABLED_COUNTRIES || 'Switzerland').split(',').map(s => s.trim()).filter(Boolean),
    dryRun: bool(env.DRY_RUN, true), sendDigest: bool(env.SEND_DIGEST, false),
    sendRecipientUpdates: bool(env.SEND_RECIPIENT_UPDATES, false),
    lookbackDays: +(env.FIRST_SCAN_LOOKBACK_DAYS || 60),
    stateFile: env.STATE_FILE || './visa-tracker-state.json', blobSasUrl: env.STATE_BLOB_SAS_URL || ''
  };
}

// Outlook allows one reminder per event; the daily digest covers the rest.
const OUTLOOK_REMINDER_DAYS = { complex: 7, moderate: 3, simple: 1, milestone: 1 };
const OUTLOOK_CRITICAL_REMINDER_DAYS = 3; // critical items: earlier pop-up; the digest goes daily
const DONE_RE = /^\s*(DONE|✓|✔)/i;

function createTracker(settings, deps) {
  deps = deps || {};
  const s = settings;
  if (!s.trackerMailbox || !s.mainAccount) throw new Error('Set TRACKER_MAILBOX and MAIN_ACCOUNT_EMAIL.');
  if (s.trackerMailbox.toLowerCase() === s.mainAccount.toLowerCase()) {
    throw new Error('TRACKER_MAILBOX must be the dedicated visa mailbox, not your everyday mailbox.');
  }
  const core = loadCore({ DRY_RUN: s.dryRun, SEND_DIGEST: s.sendDigest, CALENDAR_NAME: s.calendarName });
  const graph = deps.graph || createGraph({ tenantId: s.tenantId, clientId: s.clientId, clientSecret: s.clientSecret });
  const store = deps.store || createStore({ stateFile: s.stateFile, blobSasUrl: s.blobSasUrl });
  const log = deps.log || ((x) => console.log(x));
  const now = deps.now || (() => new Date());
  const mb = '/users/' + encodeURIComponent(s.trackerMailbox);

  const isoInTz = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: s.timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  const today = () => isoInTz(now());

  /* ---------- Lock check: the app must NOT be able to open the main mailbox */
  let lockVerified = false;
  async function assertMailboxLock() {
    if (lockVerified) return;
    try {
      await graph.request('GET', '/users/' + encodeURIComponent(s.mainAccount) + '/mailFolders/inbox?$select=id');
    } catch (e) {
      if (e.status === 403 || e.status === 404 || e.status === 401) { lockVerified = true; return; }
      throw e;
    }
    throw new Error('Refusing to run: this app can open ' + s.mainAccount + '. Ask IT to scope it to ' +
                    s.trackerMailbox + ' only (README, Outlook step 3) and remove tenant-wide Mail.Read consent.');
  }

  /* ---------- Mail (read-only use) ------------------------------------- */
  async function fetchMessages(sinceMs) {
    const sinceDay = new Date(sinceMs).toISOString().slice(0, 10);
    const search = encodeURIComponent('"subject:visa AND received>=' + sinceDay + '"');
    const hits = await graph.getAll(mb + '/messages?$search=' + search +
      '&$select=id,subject,from,receivedDateTime,conversationId,webLink,isDraft&$top=50', null, 500);
    const out = [];
    for (const h of hits) {
      const ms = Date.parse(h.receivedDateTime);
      if (ms <= sinceMs || h.isDraft) continue;
      const from = (h.from && h.from.emailAddress && h.from.emailAddress.address) || '';
      if (from.toLowerCase() === s.trackerMailbox.toLowerCase()) continue; // never read our own mail
      if (!core.subjectAllowed(h.subject)) continue;                      // hard rule: body never fetched
      const full = await graph.request('GET', mb + '/messages/' + encodeURIComponent(h.id) + '?$select=body',
                                       null, { Prefer: 'outlook.body-content-type="text"' });
      out.push({ id: h.id, subject: h.subject, body: ((full.body && full.body.content) || '').slice(0, 20000),
                 from, dateIso: isoInTz(new Date(ms)), dateMs: ms, thread: h.conversationId, threadUrl: h.webLink || '' });
    }
    out.sort((a, b) => a.dateMs - b.dateMs);
    return out;
  }

  /* ---------- Matters --------------------------------------------------- */
  function matterFor(state, country, ref, thread) {
    let key = null;
    if (ref) {
      for (const id of Object.keys(state.matters)) {
        const m = state.matters[id];
        if (m.country === country && (m.key === ref || (m.refs || []).includes(ref))) { key = m.key; break; }
      }
    }
    const tm = thread && state.threadMap[thread];
    if (!key && tm && tm.startsWith(country + ':')) key = tm.slice(country.length + 1);
    if (!key) key = ref || 'unassigned';
    const id = country + ':' + key;
    const m = state.matters[id] || (state.matters[id] = Object.assign(core.newMatter(key, country), { created: now().toISOString() }));
    if (ref && !m.refs.includes(ref)) m.refs.push(ref);
    if (thread) state.threadMap[thread] = id;
    return m;
  }

  async function scanEmail(state) {
    await assertMailboxLock();
    for (const country of s.countries) {
      const rules = core.countryRules(country);
      const since = state.lastScan[country] || (now().getTime() - s.lookbackDays * 86400000);
      const msgs = await fetchMessages(since);
      let updated = 0;
      for (const msg of msgs) {
        const res = core.classify(rules, msg);
        if (!res.relevant || (!res.findings.length && !res.route && !res.flight)) continue;
        const m = matterFor(state, country, res.ref, msg.thread);
        if (core.applyFindings(m, res.findings, msg)) core.recordNews(m, res.findings, msg);
        core.noteFlight(m, res, msg);
        if (res.route && !m.route) m.route = res.route;
        updated++;
        log(`[${country}/${m.key}] "${msg.subject}" (${msg.dateIso}): ` +
            res.findings.map(f => f.step + '=' + f.date + (f.defaulted ? '?' : '')).join(', '));
      }
      state.lastScan[country] = now().getTime();
      log(`${country}: ${msgs.length} visa email(s) read, ${updated} update(s).`);
    }
  }

  /* ---------- Calendar -------------------------------------------------- */
  async function getCalendarId() {
    const cals = await graph.getAll(mb + '/calendars?$select=id,name');
    const hit = cals.find(c => c.name === s.calendarName);
    if (hit) return hit.id;
    return (await graph.request('POST', mb + '/calendars', { name: s.calendarName })).id;
  }

  async function getEvent(id) {
    try { return await graph.request('GET', mb + '/events/' + encodeURIComponent(id) + '?$select=id,subject,start,body'); }
    catch (e) { if (e.status === 404) return null; throw e; }
  }

  function eventBody(entry, difficulty, critical, popupDays) {
    const days = popupDays ? popupDays[0] : critical ? OUTLOOK_CRITICAL_REMINDER_DAYS : (OUTLOOK_REMINDER_DAYS[difficulty] || 1);
    const next = core.addDays(entry.date, 1);
    return {
      subject: entry.title,
      body: { contentType: 'text', content: entry.description },
      start: { dateTime: entry.date + 'T00:00:00', timeZone: s.timeZone },
      end: { dateTime: next + 'T00:00:00', timeZone: s.timeZone },
      isAllDay: true, showAs: 'free',
      isReminderOn: entry.kind === 'due',
      reminderMinutesBeforeStart: entry.kind === 'due' ? days * 1440 - 540 : 0
    };
  }

  // Flight / arrival from the linked applicant profile drives post-arrival deadlines.
  const readProfile = deps.readProfile || ((p) => core.profileFromRows(parseCsv(fs.readFileSync(p, 'utf8'))));
  function applyTravelAll(state) {
    for (const id of Object.keys(state.matters)) {
      const m = state.matters[id];
      if (!m.profile || !s.countries.includes(m.country)) continue;
      let profile = null;
      try { profile = readProfile(m.profile); } catch (e) { log(`Profile ${m.profile} not readable: ${e.message}`); continue; }
      const changes = core.applyTravel(m, profile, today());
      if (changes.length) log(`[${m.country}/${m.key}] ` + changes.join('; '));
    }
  }

  async function syncCalendar(state) {
    applyTravelAll(state);
    const t = today();
    const calId = s.dryRun ? null : await getCalendarId();
    for (const id of Object.keys(state.matters)) {
      const m = state.matters[id];
      if (!s.countries.includes(m.country)) continue;
      const rules = core.countryRules(m.country);
      if (!core.rulesApproved(rules)) { log(`Skipping ${m.country}: its rule set is a DRAFT. Approve it first.`); continue; }
      // Read DONE marks typed into event titles.
      if (calId) {
        for (const k of Object.keys(m.events)) {
          if (k.includes('#')) continue;
          const ev = await getEvent(m.events[k]);
          if (ev && DONE_RE.test(ev.subject)) m.done[k] = true;
        }
      }
      for (const it of core.buildPlan(rules, m)) {
        for (const entry of core.calendarEntries(rules, m, it)) {
          if (entry.kind === 'start' && entry.date < t && !m.events[entry.key]) continue;
          if (!calId) {
            if (it.status === 'open') log(`[DRY RUN] would place: ${entry.date}  ${entry.title}`);
            continue;
          }
          const existingId = m.events[entry.key];
          const ev = existingId ? await getEvent(existingId) : null;
          if (it.status === 'done') {
            if (ev && !DONE_RE.test(ev.subject)) {
              await graph.request('PATCH', mb + '/events/' + encodeURIComponent(ev.id), { subject: 'DONE ' + ev.subject, isReminderOn: false });
              log('marked done: ' + entry.title);
            }
            continue;
          }
          if (ev) {
            if (DONE_RE.test(ev.subject)) continue;
            const curDate = (ev.start && ev.start.dateTime || '').slice(0, 10);
            if (curDate !== entry.date || ev.subject !== entry.title || (ev.body && ev.body.content || '').trim() !== entry.description.trim()) {
              await graph.request('PATCH', mb + '/events/' + encodeURIComponent(ev.id), eventBody(entry, it.difficulty, it.critical, it.popupDays));
              log('updated: ' + entry.title + ' -> ' + entry.date);
            }
            continue;
          }
          const created = await graph.request('POST', mb + '/calendars/' + encodeURIComponent(calId) + '/events', eventBody(entry, it.difficulty, it.critical, it.popupDays));
          m.events[entry.key] = created.id;
          log('created: ' + entry.title + ' on ' + entry.date);
        }
      }
    }
  }

  /* ---------- Digest ---------------------------------------------------- */
  async function sendDigest(state) {
    applyTravelAll(state);
    const t = today();
    let lines = [];
    for (const id of Object.keys(state.matters)) {
      const m = state.matters[id];
      if (!s.countries.includes(m.country)) continue;
      const rules = core.countryRules(m.country);
      if (!core.rulesApproved(rules)) continue; // draft rule sets never trigger reminders
      lines = lines.concat(core.digestLines(rules, m, core.buildPlan(rules, m), t, !s.dryRun && s.sendDigest));
    }
    if (!lines.length) { log('Nothing due today.'); return null; }
    const body = `Immigration deadlines needing attention (${t}):\n\n${lines.join('\n')}\n\n` +
      'Reminders get more frequent as a deadline nears and stop once the item is done. CRITICAL items (after-arrival ' +
      'registration and the like) go daily from a week out and repeat every day while overdue.\n' +
      'Dates marked "from email" were read automatically: verify against the email.';
    // Subject deliberately avoids the word "visa" so the digest can never be
    // forwarded back into, or read by, the tracker.
    const subject = (core.digestUrgent(lines) ? 'URGENT: ' : '') + `Immigration deadlines: ${lines.length} item(s) for ${t}`;
    if (s.dryRun || !s.sendDigest) { log('[DRY RUN] digest NOT sent. It would say:\n' + body); return body; }
    await graph.request('POST', mb + '/sendMail', {
      message: { subject, body: { contentType: 'Text', content: body },
                 toRecipients: [{ emailAddress: { address: s.mainAccount } }] },
      saveToSentItems: false
    });
    log('Digest sent to ' + s.mainAccount);
    return body;
  }

  /* ---------- Updates to the people in a linked applicant profile ------ */
  async function sendRecipientUpdates(state) {
    const t = today();
    const live = !s.dryRun && s.sendRecipientUpdates;
    applyTravelAll(state);
    const sentTo = [];
    for (const id of Object.keys(state.matters)) {
      const m = state.matters[id];
      if (!m.profile || !s.countries.includes(m.country)) continue;
      const rules = core.countryRules(m.country);
      if (!core.rulesApproved(rules)) continue;
      const plan = core.buildPlan(rules, m);
      for (const c of core.contactsFromProfile(readProfile(m.profile))) {
        const u = core.contactUpdate(rules, m, plan, t, c);
        if (!u) continue;
        if (!live) { log(`[PREVIEW] update NOT sent to ${u.to}:\n${u.subject}\n${u.body}`); continue; }
        await graph.request('POST', mb + '/sendMail', {
          message: { subject: u.subject, body: { contentType: 'Text', content: u.body },
                     toRecipients: [{ emailAddress: { address: u.to } }] },
          saveToSentItems: false
        });
        sentTo.push(u.to);
        log('Update sent to ' + u.to);
      }
      if (live) m.news = [];
    }
    return sentTo;
  }

  async function shareCalendar() {
    if (s.dryRun) { log(`[DRY RUN] would share "${s.calendarName}" with ${s.mainAccount}`); return; }
    const calId = await getCalendarId();
    await graph.request('POST', mb + '/calendars/' + encodeURIComponent(calId) + '/calendarPermissions',
      { emailAddress: { address: s.mainAccount }, role: 'write', isInsideOrganization: true });
    log(`Shared "${s.calendarName}" with ${s.mainAccount}.`);
  }

  /* ---------- Entry points (load state, act, save state) ---------------- */
  async function withState(fn) {
    const state = await store.load();
    const r = await fn(state);
    await store.save(state);
    return r;
  }

  return {
    core,
    run: () => withState(async st => { await scanEmail(st); await syncCalendar(st); }),
    digest: () => withState(st => sendDigest(st)),
    recipientUpdates: () => withState(st => sendRecipientUpdates(st)),
    linkProfile: (country, key, profilePath) => withState(async st => {
      const m = st.matters[country + ':' + key];
      if (!m) throw new Error('No matter ' + country + '/' + key);
      if (!fs.existsSync(profilePath)) throw new Error('No profile file ' + profilePath);
      m.profile = require('path').resolve(profilePath);
      log('Linked ' + country + '/' + key + ' to ' + m.profile);
    }),
    share: () => shareCalendar(),
    preview: () => withState(async st => {
      await scanEmail(st);
      applyTravelAll(st);
      for (const id of Object.keys(st.matters)) {
        const m = st.matters[id];
        if (!s.countries.includes(m.country)) continue;
        const rules = core.countryRules(m.country);
        const plan = core.buildPlan(rules, m);
        log(`=== ${m.country}${core.rulesApproved(rules) ? '' : ' [DRAFT RULES: preview only]'} / ${m.key} (route: ${m.route || 'unknown'}, start: ${m.targetStart || 'unknown'}) ===`);
        plan.forEach(it => log(`${it.due}  ${it.status === 'done' ? '[done] ' : ''}${it.critical ? 'CRITICAL: ' : ''}${it.title}  <${it.difficulty}, ${it.source}${it.defaulted ? ', date not found' : ''}>${it.basis ? '  [' + it.basis + ']' : ''}`));
        const lines = core.digestLines(rules, m, plan, today());
        log('Reminders for today:\n' + (lines.length ? lines.join('\n') : '(none)'));
      }
    }),
    startMatter: (country, key, targetStart, route, targetEnd) => withState(async st => {
      const rules = core.countryRules(country);
      if (route && !rules.routes[route]) throw new Error('Unknown route ' + route + '. Options: ' + Object.keys(rules.routes).join(', '));
      const id = country + ':' + key;
      const m = st.matters[id] || (st.matters[id] = Object.assign(core.newMatter(key, country), { created: now().toISOString() }));
      if (targetStart) m.targetStart = targetStart;
      if (targetEnd) m.targetEnd = targetEnd;
      if (route) m.route = route;
      log('Saved ' + id);
    }),
    matter: async (country, key) => (await store.load()).matters[country + ':' + key] || null,
    markDone: (country, key, itemId) => withState(async st => {
      const m = st.matters[country + ':' + key];
      if (!m) throw new Error('No matter ' + country + '/' + key);
      m.done[itemId] = true;
    }),
    confirmArrival: (country, key, iso) => withState(async st => {
      const m = st.matters[country + ':' + key];
      if (!m) throw new Error('No matter ' + country + '/' + key);
      core.confirmArrival(m, iso, today());
      log(`Arrival confirmed for ${country}/${key}: ${iso}. Run "run" to move the post-arrival deadlines.`);
    })
  };
}

module.exports = { createTracker, settingsFromEnv };
