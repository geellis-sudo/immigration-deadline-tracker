// End-to-end run of the Apps Script entry points against fake Gmail/Calendar
// services. Run: node tests/mock-google-test.js
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const src = path.join(__dirname, '..', 'src');

const props = {};
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
const mail = [
  { id: 'a1', threadId: 't1', subject: 'Visa application received – Kanton Zürich', date: '2027-01-10T10:00:00Z',
    body: 'Eingangsbestätigung: Ihr Gesuch ist eingegangen. Ref. ZH-2027-0099' },
  { id: 'a2', threadId: 't1', subject: 'RE: Visa application – Kanton Zürich', date: '2027-02-25T10:00:00Z',
    body: 'Ref. ZH-2027-0099. The application has been approved. The visa authorization is valid until 30.05.2027. Please apply for the D visa.' },
  { id: 'a3', threadId: 't9', subject: 'Lunch on Friday', date: '2027-02-26T10:00:00Z',
    body: 'Switzerland trip; Gesuch wurde bewilligt' }
];
const fetchedBodies = [];
const Gmail = { Users: { Messages: {
  list: (me, o) => {
    assert.ok(o.q.startsWith('subject:visa '), 'query must start with subject:visa');
    // The fake server returns everything, including the non-visa email, to prove the code-side lock.
    return { messages: mail.map(m => ({ id: m.id })) };
  },
  get: (me, id, o) => {
    const m = mail.find(x => x.id === id);
    const headers = [{ name: 'Subject', value: m.subject }, { name: 'From', value: 'x@zh.ch' }];
    if (o.format === 'full') fetchedBodies.push(id);
    return { id, threadId: m.threadId, internalDate: String(Date.parse(m.date)), labelIds: ['INBOX'],
             payload: { headers, mimeType: o.format === 'full' ? 'text/plain' : undefined,
                        body: o.format === 'full' ? { data: b64(m.body) } : {} } };
  } } } };

const events = {}; let nextId = 1; const logs = [];
let ctxAllowSend = false; const sentMail = [];
const sheetFiles = {};
function mkSheet(name, parent) {
  let data = [];
  const sh = { name, data: () => data, getParent: () => parent,
    setName: (n) => { sh.name = n; return sh; },
    getRange: (r, c, nr, nc) => { const rg = new Proxy({}, { get: (t, k) => k === 'setValues' ? (v) => {
      v.forEach((row, i) => { while (data.length < r + i) data.push([]); row.forEach((x, j) => { data[r - 1 + i][c - 1 + j] = x; }); }); return rg;
    } : () => rg }); return rg; },
    setHiddenGridlines: () => sh, setRowHeight: () => sh, getLastRow: () => data.length,
    insertImage: () => ({ assignScript: (fn) => { sh.button = fn; } }),
    getDataRange: () => ({ getValues: () => data }), setFrozenRows: () => {}, autoResizeColumns: () => {}, setColumnWidth: () => {},
    getName: () => sh.name };
  return sh;
}
function mkSheetFile(name) {
  const id = 'ss' + (Object.keys(sheetFiles).length + 1);
  const sheets = [];
  let fname = name;
  const f = { getName: () => fname, rename: (n) => { fname = n; }, toast: (m) => { f.toasted = m; }, setActiveSheet: (x) => { f.active = x; },
    deleteSheet: (x) => sheets.splice(sheets.indexOf(x), 1), getId: () => id, getUrl: () => 'https://docs.google.com/' + id, getSheets: () => sheets,
    getSheetByName: (n) => sheets.find(x => x.name === n) || null, insertSheet: (n, at) => { const x = mkSheet(n, f); if (at === 0) sheets.unshift(x); else sheets.push(x); return x; } };
  sheets.push(mkSheet('Sheet1', f));
  sheetFiles[id] = f; return f;
}
const mkEvent = (title, date, opts) => {
  const ev = { id: 'e' + nextId++, title, date, description: opts.description, reminders: [] };
  return Object.assign(ev, {
    getId: () => ev.id, getTitle: () => ev.title, setTitle: (t) => { ev.title = t; },
    getDescription: () => ev.description, setDescription: (d) => { ev.description = d; },
    getAllDayStartDate: () => ev.date, setAllDayDate: (d) => { ev.date = d; },
    removeAllReminders: () => { ev.reminders = []; }, addPopupReminder: (m) => { ev.reminders.push(m); }
  });
};
const cal = { getId: () => 'cal1', createAllDayEvent: (t, d, o) => { const e = mkEvent(t, d, o); events[e.id] = e; return e; },
              getEventById: (id) => events[id] || null };
const ctx = vm.createContext({
  console: { log: (s) => logs.push(String(s)) },
  Gmail,
  PropertiesService: { getScriptProperties: () => ({
    getProperty: (k) => props[k] || null, setProperty: (k, v) => { assert.ok(v.length < 9000, 'property under 9KB'); props[k] = v; },
    getKeys: () => Object.keys(props), deleteProperty: (k) => delete props[k] }) },
  Session: { getEffectiveUser: () => ({ getEmail: () => 'alex@example.com' }), getScriptTimeZone: () => 'UTC' },
  Utilities: { formatDate: (d) => d.toISOString().slice(0, 10), base64DecodeWebSafe: (s) => Buffer.from(s, 'base64'),
               newBlob: (bytes) => ({ getDataAsString: () => Buffer.from(bytes).toString('utf8') }) },
  CalendarApp: { getCalendarsByName: () => [cal], createCalendar: () => cal },
  MailApp: { sendEmail: (to, subj, body) => { if (!ctxAllowSend) throw new Error('must not send in dry run'); sentMail.push({ to, subj, body }); } },
  SpreadsheetApp: { create: (name) => mkSheetFile(name), openById: (id) => sheetFiles[id] },
  Date
});
if (process.env.VT_SINGLE_FILE) vm.runInContext(fs.readFileSync(process.env.VT_SINGLE_FILE, 'utf8'), ctx, { filename: 'VisaTracker.gs' });
else fs.readdirSync(src).filter(f => f.endsWith('.gs')).forEach(f => vm.runInContext(fs.readFileSync(path.join(src, f), 'utf8'), ctx, { filename: f }));
vm.runInContext("CONFIG.FIRST_SCAN_LOOKBACK_DAYS = 100000;", ctx);

// 1. Dry run: plan logged, nothing on calendar, no email.
vm.runInContext('previewPlan(); syncCalendar(); sendDigest();', ctx);
assert.deepStrictEqual(fetchedBodies.sort(), ['a1', 'a2'], 'non-visa email body never fetched');
assert.strictEqual(Object.keys(events).length, 0, 'dry run creates no events');
const out = logs.join('\n');
assert.ok(/ZH-2027-0099/.test(out) && /2027-05-30\s+Final approval/.test(out), 'expiry on the plan');
console.log(logs.filter(l => /===|^\d{4}-|DRY RUN\] would place/.test(l)).slice(0, 25).join('\n'));

// 2. Live calendar sync: events created, idempotent on second run.
vm.runInContext('CONFIG.DRY_RUN = false; syncCalendar();', ctx);
const n1 = Object.keys(events).length;
vm.runInContext('syncCalendar();', ctx);
assert.strictEqual(Object.keys(events).length, n1, 'second sync creates no duplicates');
assert.ok(Object.values(events).every(e => e.reminders.length <= 5 && e.reminders.every(m => m > 0 && m <= 40320)));
console.log('\nlive sync created ' + n1 + ' events (open items only), idempotent on re-run');

// 2b. Applicant profile, packet, recipient updates.
vm.runInContext("createApplicantProfile('Applicant 1');", ctx);
const prof = sheetFiles.ss1.getSheetByName('Profile');
const rows = prof.data();
const setv = (id, v, ok) => { const r = rows.find(x => x[0] === id); r[3] = v; r[4] = ok ? 'yes' : ''; };
setv('family_name', 'Doe', true); setv('date_of_birth', '1980-01-02', true); setv('given_names', 'Jane', false);
setv('contact_1_email', 'hr@acme.example', true); setv('contact_1_updates', 'all', true);
setv('contact_2_email', 'unapproved@acme.example', false);
vm.runInContext("buildFormPacket('Switzerland', 'ZH-2027-0099', 'Applicant 1', 'sem_d_visa');", ctx);
const packetTab = sheetFiles.ss1.getSheets().find(x => /^Packet /.test(x.name));
const packet = JSON.parse(packetTab.data()[0][1]);
assert.strictEqual(packet.forms[0].id, 'sem_d_visa');
assert.ok(packet.forms[0].fields.find(f => f.id === 'family_name').value === 'Doe');
assert.ok(packet.forms[0].fields.find(f => f.id === 'given_names').value === null, 'unapproved value not used');
assert.ok(packet.suggestions.some(x => x.id === 'case_reference' && x.value === 'ZH-2027-0099'));
vm.runInContext("linkProfile('Switzerland', 'ZH-2027-0099', 'Applicant 1'); CONFIG.DRY_RUN = true; sendRecipientUpdates();", ctx);
assert.strictEqual(sentMail.length, 0, 'preview mode sends nothing');
ctxAllowSend = true;
vm.runInContext("CONFIG.DRY_RUN = false; CONFIG.SEND_RECIPIENT_UPDATES = true; sendRecipientUpdates();", ctx);
assert.deepStrictEqual(sentMail.map(m => m.to), ['hr@acme.example'], 'only the approved address receives the update');
assert.ok(!/visa/i.test(sentMail[0].subj) && /approved|Approval/i.test(sentMail[0].body));
console.log('profile, packet and recipient updates OK');

// 3. Runs in your own Gmail: the digest goes to your own address, never says "visa".
sentMail.length = 0;
vm.runInContext("CONFIG.SEND_DIGEST = true; startMatter('Switzerland', 'TEST-1', vtToIso_(new Date(Date.now() + 10 * 86400000)), 'L_permit'); sendDigest();", ctx);
assert.ok(sentMail.length === 1 && sentMail[0].to === 'alex@example.com', 'digest to the account owner');
assert.ok(!/visa/i.test(sentMail[0].subj));
console.log('own-account install: digest goes to you, subject has no "visa"');

// 4. Sidebar flow from a fresh copy: Start -> waiting for country -> applicant -> preview -> go live.
Object.keys(props).forEach(k => delete props[k]); Object.keys(events).forEach(k => delete events[k]);
const triggers = [];
ctx.ScriptApp = { newTrigger: (fn) => { const b = { timeBased: () => b, everyHours: () => b, everyDays: () => b, atHour: () => b, create: () => triggers.push(fn) }; return b; },
                  getProjectTriggers: () => triggers.map(fn => ({ fn })), deleteTrigger: (t) => triggers.splice(triggers.indexOf(t.fn), 1) };
const book = mkSheetFile('Copy of Visa Tracker (click Make a copy to get your own)');
ctx.SpreadsheetApp.getActiveSpreadsheet = () => book;
let sidebarShown = 0;
ctx.SpreadsheetApp.getUi = () => { const m = { createMenu: () => m, addItem: () => m, addToUi: () => m, showSidebar: () => { sidebarShown++; } }; return m; };
ctx.HtmlService = { createHtmlOutput: (h) => ({ setTitle: () => h }) };
ctx.Utilities.base64Decode = (b) => Buffer.from(b, 'base64'); const nb = ctx.Utilities.newBlob; ctx.Utilities.newBlob = (b, t) => t === 'image/png' ? { bytes: b } : nb(b);
// Opening the file: a "Start here" tab with the pointer text and a button that opens the panel; a pop-up hint.
vm.runInContext('onOpen()', ctx);
const welcome = book.getSheets()[0];
assert.strictEqual(welcome.name, 'Start here'); assert.strictEqual(welcome.button, 'vtShowSidebar');
assert.ok(/Visa Tracker.*menu bar.*Open panel/.test(welcome.data()[0][0]) && /Open panel/.test(book.toasted));
assert.ok(!book.getSheetByName('Sheet1'), 'empty Sheet1 removed');
assert.strictEqual(sidebarShown, 0, 'before Start, the pointer shows instead of the panel');
vm.runInContext('CONFIG.DRY_RUN = true; CONFIG.SEND_DIGEST = false; CONFIG.ENABLED_COUNTRIES = ["Switzerland"];', ctx);
const ui = (code) => JSON.parse(JSON.stringify(vm.runInContext(code, ctx)));
let st = ui('vtUiState()');
assert.strictEqual(st.setupDone, false);
st = ui('vtUiStart()');
assert.ok(st.setupDone && !st.country && !st.live, 'set up, waiting for the visa country');
assert.strictEqual(book.getName(), 'Visa Tracker', 'copy renamed to plain "Visa Tracker"');
vm.runInContext('onOpen()', ctx); assert.strictEqual(sidebarShown, 1, 'after Start, the panel opens by itself');
assert.deepStrictEqual(triggers.sort(), ['runAll', 'sendDigest', 'sendRecipientUpdates']);
assert.deepStrictEqual(st.countries.map(c => c.name), ['Switzerland']);
st = ui("vtUiSetCountry('Switzerland')");
assert.strictEqual(st.country, 'Switzerland');
const start = vm.runInContext('vtToIso_(new Date(Date.now() + 40 * 86400000))', ctx);
const fl = vm.runInContext('vtToIso_(new Date(Date.now() + 38 * 86400000))', ctx);
st = ui(`vtUiSaveApplicant({applicant:"Jane Doe", route:"L_permit", start:"${start}", flightNumber:"LX17", flightArrival:"${fl}", emails:["hr@acme.example",""]})`);
const jm = st.matters.find(m => m.applicant === 'Jane Doe');
assert.ok(jm && jm.flight.arrival === fl && jm.emails[0] === 'hr@acme.example');
assert.ok(jm.items.some(i => i.id === 'register' && i.critical && /flight LX17/.test(i.basis)), 'registration counts from the flight');
const tab = book.getSheetByName('Applicant: Jane Doe').data();
assert.ok(tab.find(r => r[0] === 'contact_1_email')[4] === 'yes', 'typed values are approved in the applicant tab');
assert.strictEqual(Object.keys(events).length, 0, 'preview: nothing on the calendar yet');
// The first authority email with a reference attaches to Jane, not a new matter.
vm.runInContext("scanEmail();", ctx);
st = ui('vtUiState()');
assert.ok(st.matters.length === 1 && st.matters[0].refs.includes('ZH-2027-0099'), 'emails attach to the one applicant');
st = ui('vtUiGoLive()');
assert.ok(st.live && Object.keys(events).length > 0, 'go live places the calendar entries');
st = ui(`vtUiConfirmArrival("Jane Doe", "${fl}")`);
assert.ok(st.matters[0].arrival.confirmed && !st.matters[0].items.some(i => i.id === 'confirm_arrival'));
ui('vtUiPause(true)'); assert.strictEqual(triggers.length, 0);
// A copy of the spreadsheet starts clean.
const copy = mkSheetFile('Copy of Visa Tracker'); ctx.SpreadsheetApp.getActiveSpreadsheet = () => copy;
st = ui('vtUiState()');
assert.ok(!st.setupDone && st.matters.length === 0, 'a copy does not inherit matters or settings');
console.log('sidebar: Start -> country -> applicant -> preview -> go live -> confirm arrival -> pause');

console.log('\nmock Google test passed');
