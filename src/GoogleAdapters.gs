/**
 * Visa Tracker: Google-specific code (Gmail, Google Calendar, storage,
 * email). Everything else in the project is provider-neutral.
 */

/* ---------------- Storage (Script Properties, private to this script) --- */

function vtProps_() { return PropertiesService.getScriptProperties(); }

function vtLoadIndex_() {
  var raw = vtProps_().getProperty('vt:index');
  return raw ? JSON.parse(raw) : { matters: [], threadMap: {}, lastScan: {} };
}
function vtSaveIndex_(idx) { vtProps_().setProperty('vt:index', JSON.stringify(idx)); }

function vtMatterPropKey_(country, key) { return 'vt:matter:' + country + ':' + key; }

function vtLoadMatter_(country, key) {
  var raw = vtProps_().getProperty(vtMatterPropKey_(country, key));
  return raw ? JSON.parse(raw) : null;
}
function vtSaveMatter_(m, idx) {
  vtProps_().setProperty(vtMatterPropKey_(m.country, m.key), JSON.stringify(m));
  var id = m.country + ':' + m.key;
  if (idx.matters.indexOf(id) === -1) idx.matters.push(id);
}

/** Finds or creates the matter an email belongs to. */
function vtMatterFor_(idx, country, ref, threadUrl) {
  var key = null;
  if (ref) {
    idx.matters.forEach(function (id) {
      if (key || id.indexOf(country + ':') !== 0) return;
      var m = vtLoadMatter_(country, id.slice(country.length + 1));
      if (m && (m.key === ref || (m.refs || []).indexOf(ref) !== -1)) key = m.key;
    });
  }
  // One applicant entered in the sidebar and no reference yet: the first
  // authority email with a reference belongs to that applicant.
  if (!key && ref) {
    var open = idx.matters.filter(function (id) {
      if (id.indexOf(country + ':') !== 0) return false;
      var mm = vtLoadMatter_(country, id.slice(country.length + 1));
      return mm && mm.manual && !(mm.refs || []).length;
    });
    if (open.length === 1) key = open[0].slice(country.length + 1);
  }
  if (!key && threadUrl && idx.threadMap[threadUrl] && idx.threadMap[threadUrl].indexOf(country + ':') === 0) {
    key = idx.threadMap[threadUrl].slice(country.length + 1);
  }
  if (!key) key = ref || 'unassigned';
  var m = vtLoadMatter_(country, key) || vtNewMatter_(key, country);
  if (!m.created) m.created = new Date().toISOString();
  if (ref && m.refs.indexOf(ref) === -1) m.refs.push(ref);
  if (threadUrl) idx.threadMap[threadUrl] = country + ':' + key;
  return m;
}

/* ---------------- Gmail (read-only) ----------------------------------------- */

/**
 * Uses the Gmail API advanced service with the gmail.readonly scope, so the
 * script cannot send, delete, label or change any email.
 *
 * Returns messages newer than sinceMs, oldest first, as plain objects.
 * Two locks keep it to visa emails only:
 *   1. the search ALWAYS includes subject:visa (Gmail filters server-side);
 *   2. for each hit, only the Subject header is fetched first and checked
 *      with vtSubjectAllowed_(). The body is downloaded only if it passes.
 */
function vtGmailFetch_(rules, sinceMs) {
  var q = 'subject:visa -from:me after:' + Math.floor(sinceMs / 1000) +
          (rules.email.query ? ' (' + rules.email.query + ')' : '');
  var ids = [], pageToken = null;
  do {
    var res = Gmail.Users.Messages.list('me', { q: q, maxResults: 100, pageToken: pageToken });
    (res.messages || []).forEach(function (m) { ids.push(m); });
    pageToken = res.nextPageToken;
  } while (pageToken && ids.length < CONFIG.MAX_THREADS_PER_SCAN);

  var out = [];
  ids.slice(0, CONFIG.MAX_THREADS_PER_SCAN).forEach(function (ref) {
    var meta = Gmail.Users.Messages.get('me', ref.id, { format: 'metadata', metadataHeaders: ['Subject', 'From'] });
    var ms = +meta.internalDate;
    if (ms <= sinceMs) return;
    if ((meta.labelIds || []).indexOf('DRAFT') !== -1) return;
    var subject = vtHeader_(meta.payload, 'Subject');
    if (!vtSubjectAllowed_(subject)) return; // hard rule: body never fetched
    var full = Gmail.Users.Messages.get('me', ref.id, { format: 'full' });
    out.push({ id: ref.id, subject: subject, body: vtGmailBody_(full.payload).slice(0, 20000),
               from: vtHeader_(meta.payload, 'From'), dateIso: vtToIso_(new Date(ms)), dateMs: ms,
               threadUrl: 'https://mail.google.com/mail/u/0/#all/' + meta.threadId });
  });
  out.sort(function (a, b) { return a.dateMs - b.dateMs; });
  return out;
}

function vtHeader_(payload, name) {
  var h = (payload.headers || []).filter(function (x) { return x.name.toLowerCase() === name.toLowerCase(); })[0];
  return h ? h.value : '';
}

/** Plain-text body; falls back to HTML with tags stripped. */
function vtGmailBody_(payload) {
  var plain = [], html = [];
  (function walk(p) {
    if (!p) return;
    if (p.body && p.body.data) {
      var txt = Utilities.newBlob(Utilities.base64DecodeWebSafe(p.body.data)).getDataAsString('UTF-8');
      if (p.mimeType === 'text/plain') plain.push(txt);
      else if (p.mimeType === 'text/html') html.push(txt);
    }
    (p.parts || []).forEach(walk);
  })(payload);
  if (plain.length) return plain.join('\n');
  return html.join('\n').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<br\s*\/?>|<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
}

/* ---------------- Google Calendar ------------------------------------------ */

function vtGetCalendar_() {
  var cals = CalendarApp.getCalendarsByName(CONFIG.CALENDAR_NAME);
  if (cals.length) return cals[0];
  return CalendarApp.createCalendar(CONFIG.CALENDAR_NAME,
    { summary: 'Work visa deadlines and reminders, maintained by the Visa Tracker script.' });
}

function vtLocalDate_(iso) {
  var p = iso.split('-');
  return new Date(+p[0], +p[1] - 1, +p[2]);
}

/** Reads DONE marks the user typed into event titles back into the matter. */
function vtReadDoneMarks_(cal, matter) {
  Object.keys(matter.events).forEach(function (k) {
    if (k.indexOf('#') !== -1) return;
    var ev = null;
    try { ev = cal.getEventById(matter.events[k]); } catch (e) { ev = null; }
    if (ev && /^\s*(DONE|✓|✔)/i.test(ev.getTitle())) matter.done[k] = true;
  });
}

/** Creates or updates one calendar entry. Returns a short log line. */
function vtUpsertEntry_(cal, matter, entry, itemStatus) {
  var id = matter.events[entry.key];
  var ev = null;
  if (id) { try { ev = cal.getEventById(id); } catch (e) { ev = null; } }

  if (itemStatus === 'done') {
    if (ev && !/^\s*(DONE|✓|✔)/i.test(ev.getTitle())) { ev.setTitle('DONE ' + ev.getTitle()); return 'marked done: ' + entry.title; }
    return null;
  }
  if (ev) {
    if (/^\s*(DONE|✓|✔)/i.test(ev.getTitle())) return null;
    var cur = vtToIso_(ev.getAllDayStartDate ? ev.getAllDayStartDate() : ev.getStartTime());
    var changed = false;
    if (cur !== entry.date) { ev.setAllDayDate(vtLocalDate_(entry.date)); changed = true; }
    if (ev.getTitle() !== entry.title) { ev.setTitle(entry.title); changed = true; }
    if (ev.getDescription() !== entry.description) { ev.setDescription(entry.description); changed = true; }
    if (changed) {
      ev.removeAllReminders();
      entry.popupMinutes.forEach(function (m) { ev.addPopupReminder(m); });
      return 'updated: ' + entry.title + ' -> ' + entry.date;
    }
    return null;
  }
  ev = cal.createAllDayEvent(entry.title, vtLocalDate_(entry.date), { description: entry.description });
  ev.removeAllReminders();
  entry.popupMinutes.forEach(function (m) { ev.addPopupReminder(m); });
  matter.events[entry.key] = ev.getId();
  return 'created: ' + entry.title + ' on ' + entry.date;
}

/* ---------------- Email ---------------------------------------------------- */

function vtDigestRecipient_() {
  return CONFIG.DIGEST_RECIPIENT || Session.getEffectiveUser().getEmail();
}
