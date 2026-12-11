/**
 * Visa Tracker, single-file edition. Paste this whole file into Code.gs.
 * Paste into the Visa Tracker spreadsheet (Extensions > Apps Script), then use the Visa Tracker menu.
 * Built 2026-12-11 from src/ by tools/build-single-file.js.
 */

// ===== Config.gs =====
/**
 * Visa Tracker: settings.
 *
 * Safe by default: DRY_RUN is true, so the script only logs what it WOULD do.
 * Nothing is written to your calendar and no email is sent until you set
 * DRY_RUN to false (and SEND_DIGEST to true for the daily reminder email).
 */
var CONFIG = {
  // Master safety switch. true = log only (View > Executions / Logs).
  DRY_RUN: true,

  // Daily reminder digest email to yourself. Needs DRY_RUN false as well.
  SEND_DIGEST: false,

  // Blank = your own Gmail address (the account the script runs in).
  DIGEST_RECIPIENT: '',

  // Updates to the people listed in an applicant profile ("Forward updates
  // to", usually someone at the employer). Off until you turn it on; needs
  // DRY_RUN false too. Only approved addresses in the profile ever receive mail.
  SEND_RECIPIENT_UPDATES: false,

  // A dedicated calendar is created with this name, so visa dates never mix
  // with your main calendar and can be shared or hidden as one unit.
  CALENDAR_NAME: 'Visa Tracker',

  // First scan looks back this many days; later scans only read new mail.
  FIRST_SCAN_LOOKBACK_DAYS: 60,

  // Max threads read per scan (Apps Script quotas apply).
  MAX_THREADS_PER_SCAN: 100,

  // NOTE: the rule that only emails with "visa" in the subject are read is
  // hard-coded in Classifier.gs (VT_SUBJECT_RULE) and enforced again in
  // GmailAdapter.gs and is deliberately NOT
  // a setting here, so it cannot be switched off by editing CONFIG.

  // Country rule sets to run. Each name must exist in Countries.gs.
  ENABLED_COUNTRIES: ['Switzerland'],

  // Trigger schedule used by installTriggers().
  SCAN_EVERY_HOURS: 1,
  DIGEST_HOUR: 7,

  // Overdue items keep appearing in the digest for this many days.
  OVERDUE_NAG_DAYS: 14
};

/**
 * Choices made in the Visa Tracker sidebar (country, preview or live) are
 * saved in script storage and override the defaults above, so nobody has to
 * edit this file.
 */
function vtApplySettings_() {
  if (typeof PropertiesService === 'undefined') return;
  var raw = PropertiesService.getScriptProperties().getProperty('vt:settings');
  if (!raw) return;
  var st = JSON.parse(raw);
  ['DRY_RUN', 'SEND_DIGEST', 'SEND_RECIPIENT_UPDATES', 'DIGEST_RECIPIENT', 'ENABLED_COUNTRIES'].forEach(function (k) {
    if (st[k] !== undefined) CONFIG[k] = st[k];
  });
}
vtApplySettings_();

// ===== Difficulty.gs =====
/**
 * Visa Tracker: how far ahead, and how often, to remind.
 *
 * Reminders ESCALATE while an item is not done: the closer the deadline, the
 * more often it appears in the daily reminder email. They stop as soon as the
 * item is done.
 *
 * startLeadDays  A separate "Start: ..." calendar entry is placed this many
 *                days before the deadline (complex and moderate tasks only).
 * escalation     Bands. Inside a band ("within N days of the deadline") the
 *                item is in the digest every `every` days, counting down to the
 *                deadline. The narrowest band that contains the day applies.
 * popupDays      Calendar pop-ups, in days before the deadline. Google allows
 *                at most 5 and at most 28 days ahead; the digest does the rest.
 *
 * CRITICAL items (steps marked critical: true, such as registering after
 * arrival) use vtCriticalEscalation_() instead: they start earlier, go daily a
 * week out, and keep reminding every day while overdue until marked done.
 */
function vtTiers_() {
  return {
    complex: {
      label: 'Complex: third parties, apostilles, translations, housing, certificates',
      startLeadDays: 42,
      escalation: [{ within: 42, every: 7 }, { within: 14, every: 3 }, { within: 7, every: 2 }, { within: 3, every: 1 }],
      popupDays: [28, 14, 7, 2, 1]
    },
    moderate: {
      label: 'Moderate: prepare and file an application, book an appointment',
      startLeadDays: 21,
      escalation: [{ within: 21, every: 7 }, { within: 10, every: 3 }, { within: 5, every: 2 }, { within: 2, every: 1 }],
      popupDays: [14, 7, 3, 1]
    },
    simple: {
      label: 'Simple: a form, a payment, an upload, a phone call',
      startLeadDays: 0,
      escalation: [{ within: 7, every: 3 }, { within: 2, every: 1 }],
      popupDays: [7, 3, 1]
    },
    milestone: {
      label: 'Milestone or appointment (something that happens, not a task)',
      startLeadDays: 0,
      escalation: [{ within: 7, every: 7 }, { within: 3, every: 1 }],
      popupDays: [3, 1]
    }
  };
}

/** Extra escalation for critical items (missing them can cost the permit).
 *  Added to the item's own tier, so the more frequent schedule always wins. */
function vtCriticalEscalation_() {
  return {
    escalation: [{ within: 28, every: 7 }, { within: 14, every: 2 }, { within: 7, every: 1 }],
    popupDays: [14, 7, 3, 2, 1]
  };
}

/** Should an open item with n days left appear in today's digest? */
function vtEscalationHit_(bands, n) {
  if (n < 0) return false;
  // Of the bands that contain n, the most frequent one wins (critical items
  // combine their tier's bands with the critical bands).
  var band = null;
  bands.forEach(function (b) {
    if (n > b.within) return;
    if (!band || b.every < band.every || (b.every === band.every && b.within < band.within)) band = b;
  });
  if (!band) return false;
  return (band.within - n) % band.every === 0; // counted down from the band's start
}

function vtMaxWithin_(bands) {
  return bands.reduce(function (m, b) { return Math.max(m, b.within); }, 0);
}

// ===== Dates.gs =====
/**
 * Visa Tracker: date helpers and date extraction from email text.
 * All dates are handled as 'YYYY-MM-DD' strings to avoid time-zone drift.
 * Understands English, German, French and Italian month names, ISO dates,
 * Swiss/European 31.12.2027, and U.S. 12/31/2027 (day-first if the first
 * number is over 12).
 */

var VT_MONTHS = {
  january: 1, jan: 1, januar: 1, 'jänner': 1, janvier: 1, janv: 1, gennaio: 1,
  february: 2, feb: 2, februar: 2, 'février': 2, fevrier: 2, 'févr': 2, febbraio: 2,
  march: 3, mar: 3, 'märz': 3, maerz: 3, mars: 3, marzo: 3,
  april: 4, apr: 4, avril: 4, aprile: 4,
  may: 5, mai: 5, maggio: 5,
  june: 6, jun: 6, juni: 6, juin: 6, giugno: 6,
  july: 7, jul: 7, juli: 7, juillet: 7, juil: 7, luglio: 7,
  august: 8, aug: 8, 'août': 8, aout: 8, agosto: 8,
  september: 9, sep: 9, sept: 9, septembre: 9, settembre: 9,
  october: 10, oct: 10, okt: 10, oktober: 10, octobre: 10, ottobre: 10,
  november: 11, nov: 11, novembre: 11,
  december: 12, dec: 12, dez: 12, dezember: 12, 'décembre': 12, decembre: 12, dicembre: 12
};

function vtIso_(y, m, d) {
  var dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

function vtParseIso_(iso) {
  var p = iso.split('-');
  return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]));
}

function vtAddDays_(iso, n) {
  var d = vtParseIso_(iso);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Adds business days (Mon-Fri). Negative n counts backward. */
function vtAddBusinessDays_(iso, n) {
  var d = vtParseIso_(iso), step = n < 0 ? -1 : 1, left = Math.abs(n);
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + step);
    var wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) left--;
  }
  return d.toISOString().slice(0, 10);
}

function vtDaysBetween_(fromIso, toIso) {
  return Math.round((vtParseIso_(toIso) - vtParseIso_(fromIso)) / 86400000);
}

/** Date object -> ISO date in the script's time zone. */
function vtToIso_(date, tz) {
  if (typeof Utilities !== 'undefined') {
    return Utilities.formatDate(date, tz || Session.getScriptTimeZone(), 'yyyy-MM-dd');
  }
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function vtYear_(s) {
  var y = parseInt(s, 10);
  return s.length === 2 ? 2000 + y : y;
}

/**
 * Finds every date in a text.
 * Returns [{iso, index, end, raw}] ordered by position.
 */
function vtExtractDates_(text) {
  var monthAlt = Object.keys(VT_MONTHS).sort(function (a, b) { return b.length - a.length; })
    .map(function (m) { return m.replace(/\./g, '\\.'); }).join('|');
  var found = [];
  var patterns = [
    { re: /\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/g, f: function (m) { return vtIso_(+m[1], +m[2], +m[3]); } },
    { re: /\b(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})(?!\d)/g, f: function (m) { return vtIso_(vtYear_(m[3]), +m[2], +m[1]); } },
    { re: /\b(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})(?!\d)/g, f: function (m) {
        var a = +m[1], b = +m[2], y = vtYear_(m[3]);
        return a > 12 ? vtIso_(y, b, a) : vtIso_(y, a, b);
      } },
    { re: new RegExp('\\b(\\d{1,2})(?:\\.|er|st|nd|rd|th)?\\s+(' + monthAlt + ')\\.?,?\\s+(\\d{4})(?!\\d)', 'gi'),
      f: function (m) { return vtIso_(+m[3], VT_MONTHS[m[2].toLowerCase()], +m[1]); } },
    { re: new RegExp('\\b(' + monthAlt + ')\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})(?!\\d)', 'gi'),
      f: function (m) { return vtIso_(+m[3], VT_MONTHS[m[1].toLowerCase()], +m[2]); } }
  ];
  patterns.forEach(function (p) {
    var m;
    p.re.lastIndex = 0;
    while ((m = p.re.exec(text)) !== null) {
      var iso = p.f(m);
      if (iso) found.push({ iso: iso, index: m.index, end: m.index + m[0].length, raw: m[0] });
    }
  });
  // Drop matches that sit inside a longer match.
  found.sort(function (a, b) { return a.index - b.index || (b.end - b.index) - (a.end - a.index); });
  var out = [];
  found.forEach(function (d) {
    var last = out[out.length - 1];
    if (last && d.index < last.end) return;
    out.push(d);
  });
  return out;
}

/** Words that, just before a date, mark it as a deadline. */
var VT_DEADLINE_CUES = /(?:^|[^A-Za-zÀ-ÿ])(by|until|till|no later than|not later than|before|deadline|due( date)?|expires?( on)?|valid until|bis( zum| am| spätestens)?|spätestens( am| bis)?|Frist|innert|gültig bis|läuft (am )?|jusqu'?(au|à)|d'ici (au|le)|avant le|au plus tard( le)?|valable jusqu'?(au|à)|entro( il)?|scadenza|termine)\s*[:,\-]?\s*$/i;

/** Words that, just before a date, mark it as the date something happens. */
var VT_EVENT_CUES = /(?:^|[^A-Za-zÀ-ÿ])(on|am|le|il|scheduled for|appointment|Termin|rendez-vous|appuntamento|arriv\w*|start(s|ing)?|beginn\w*|travel\w*|entry|Einreise)\s*[:,\-]?\s*(the\s+)?$/i;

/**
 * Picks the date in `text` that best belongs to a keyword found at
 * `anchorIndex`. Dates preceded by a cue (see above) win; otherwise the
 * nearest date within 400 characters. Dates far in the past or future are
 * ignored. Returns {iso, raw, cued} or null.
 */
function vtPickDate_(text, anchorIndex, cueRe, todayIso) {
  var lo = vtAddDays_(todayIso, -400), hi = vtAddDays_(todayIso, 365 * 3);
  var best = null, bestScore = -Infinity;
  vtExtractDates_(text).forEach(function (d) {
    if (d.iso < lo || d.iso > hi) return;
    var dist = Math.abs(d.index - anchorIndex);
    var before = text.slice(Math.max(0, d.index - 40), d.index);
    var cued = cueRe ? cueRe.test(before) : false;
    if (!cued && dist > 400) return;
    if (cued && dist > 1500) return;
    var score = (cued ? 10000 : 0) - dist;
    if (score > bestScore) { bestScore = score; best = { iso: d.iso, raw: d.raw, cued: cued }; }
  });
  return best;
}

// ===== Countries.gs =====
/**
 * Visa Tracker: country rule sets.
 *
 * Each country is one function that returns a plain object. To add a
 * country, copy templateCountryRules_() below, rename it, fill it in, and
 * register it in vtCountryRules_(). Nothing else in the script changes.
 *
 * A rule set has:
 *   routes     The permit/visa routes for that country. A matter picks one.
 *   steps      The process. Each step has
 *                id, title, difficulty ('complex'|'moderate'|'simple'|'milestone'),
 *                when:        {from: <anchor or step id>, days: n, businessDays?: true}
 *                notLaterThan (optional) same shape; the earlier date wins
 *                routes       (optional) list of route ids the step applies to
 *                doneWhen     (optional) step ids whose occurrence completes it
 *                note         what to do / bring
 *              Anchors: 'target_start' (first work day in the country) and
 *              'target_end' (assignment end). Both are optional: without
 *              them the plan is built forward from what the emails show.
 *   email      How to find and read that country's visa emails:
 *                query      optional extra search terms; subject:visa is
 *                           always enforced on top and cannot be removed
 *                relevance  a message must match this to count for the country
 *                reference  captures a case/file number to group emails
 *                routeHints (optional) wording that reveals the route
 *                signals    keyword patterns -> step updates (see below)
 *
 * Signal kinds:
 *   actual    the step happened; dated by the email's date
 *   event     a dated event (appointment, arrival, expiry); dated from text
 *   deadline  a new one-off task with a due date read from the text
 *             (falls back to defaultDays after the email if no date found)
 */
/* Rule sets generated by the country researcher (research/) arrive as data
 * files: Country_<Name>.gs in Apps Script, rules/<name>.json in Outlook.
 * Each one registers itself here. Order of files does not matter. */
var VT_JSON_RULES = VT_JSON_RULES || {};

function vtCountryRegistry_() {
  return {
    'Switzerland': switzerlandRules_
    // 'Germany': germanyRules_,   <- hand-written countries go here
  };
}

/** Every country the tracker has a rule set for (built-in or reviewed JSON). */
function vtAvailableCountries_() {
  var names = Object.keys(vtCountryRegistry_());
  Object.keys(VT_JSON_RULES).forEach(function (n) { if (names.indexOf(n) === -1) names.push(n); });
  return names.sort();
}

function vtCountryRules_(name) {
  var registry = vtCountryRegistry_();
  // A reviewed JSON version (research/ -> counsel review -> approve) takes
  // precedence over the hand-written one, so the approved process is the one
  // every timeline, calendar entry and notice comes from.
  if (VT_JSON_RULES[name]) return vtHydrateRules_(VT_JSON_RULES[name]);
  if (registry[name]) return registry[name]();
  throw new Error('No rule set for country "' + name + '". Add it in Countries.gs or generate one with research/.');
}

/** Generated rule sets must be approved by a person before their dates go on
 *  a calendar or into a reminder. Hand-written sets carry no review block. */
function vtRulesApproved_(rules) {
  return !rules.review || rules.review.status === 'approved';
}

/** Turns a JSON rule set (patterns as strings) into the live form. */
function vtHydrateRules_(json) {
  var r = JSON.parse(JSON.stringify(json));
  function re(p) {
    if (!p) return null;
    if (p instanceof RegExp) return p;
    if (typeof p === 'object') return new RegExp(p.re, p.flags || 'i');
    return new RegExp(p, 'i');
  }
  var routes = {};
  if (Array.isArray(r.routes)) r.routes.forEach(function (x) { routes[x.id] = x.label; });
  else routes = r.routes || {};
  r.routes = routes;
  r.steps = (r.steps || []).map(function (st) {
    if (st.when && (!st.when.from || st.when.from === 'none')) st.when = null;
    if (st.notLaterThan && (!st.notLaterThan.from || st.notLaterThan.from === 'none')) delete st.notLaterThan;
    ['routes', 'doneWhen'].forEach(function (k) { if (st[k] && !st[k].length) delete st[k]; });
    return st;
  });
  var em = r.email || {};
  em.query = em.query || '';
  em.relevance = re(em.relevance);
  em.reference = re(em.reference);
  em.routeHints = (em.routeHints || []).map(function (h) { return { route: h.route, pattern: re(h.pattern) }; });
  em.signals = (em.signals || []).map(function (sg) {
    var o = JSON.parse(JSON.stringify(sg));
    o.pattern = re(sg.pattern);
    Object.keys(o).forEach(function (k) {
      if (o[k] === null || o[k] === '' || o[k] === 'none' || (k === 'defaultDays' && !o[k]) || (k === 'adhoc' && !o[k])) delete o[k];
    });
    return o;
  });
  r.email = em;
  return r;
}

/** Online and PDF forms for a matter's route, with the step they belong to. */
function vtFormsFor_(rules, route) {
  var out = [];
  (rules.forms || []).forEach(function (f) {
    if (f.routes && f.routes.length && route && f.routes.indexOf(route) === -1) return;
    out.push(f);
  });
  return out;
}

/* ------------------------------------------------------------------------ */
/* Switzerland                                                               */
/* Source: research doc "Swiss work permit for a U.S. employee of a U.S.     */
/* company" (SEM, Swiss Embassy USA, Canton of Zurich, Dec 2026), plus the   */
/* post-approval steps from a real relocation-provider email.               */
/* ------------------------------------------------------------------------ */
function switzerlandRules_() {
  return {
    country: 'Switzerland',
    code: 'CH',
    routes: {
      short_posting: 'Short posting, 9 to 120 days in 12 months (no quota; Schengen C visa up to 90 days)',
      L_permit: 'L permit, over 4 months up to 1 year (quota; national D visa)',
      B_permit: 'B permit, over 1 year (quota; national D visa)'
    },
    steps: [
      // ---- Before filing -------------------------------------------------
      { id: 'route', title: 'Confirm route, canton of work site and Swiss work days',
        difficulty: 'moderate', when: { from: 'target_start', days: -112 },
        doneWhen: ['file_canton', 'approval'],
        note: '8-day, 120-day and 90-day thresholds decide permit and visa type. The canton of the work site decides forms and fees.' },
      { id: 'passport_check', title: 'Check passport validity',
        difficulty: 'simple', when: { from: 'target_start', days: -112 },
        doneWhen: ['file_canton', 'approval'],
        note: 'Valid 3+ months past the stay, issued within the last 10 years, 2 blank pages.' },
      { id: 'documents', title: 'Assemble employer file for the canton',
        difficulty: 'complex', when: { from: 'target_start', days: -98 },
        doneWhen: ['file_canton', 'approval'],
        note: 'Entry-permit form, reason for assignment, Letter of Assignment (up to 4 months) or assignment contract, CV, diplomas with translations, passport copy, Swiss client contract if external, Swiss billing address.' },
      { id: 'file_canton', title: 'Employer files with the cantonal labour-market authority',
        difficulty: 'moderate', when: { from: 'target_start', days: -84 },
        doneWhen: ['approval'],
        note: 'Filed by the employer, not the employee. Zurich: online or by post.' },
      { id: 'cert_coverage', title: 'Request U.S.-Swiss social security certificate of coverage (verify)',
        difficulty: 'complex', when: { from: 'target_start', days: -60 }, routes: ['L_permit', 'B_permit'],
        note: 'Inferred, not confirmed on official pages read. Check with counsel.' },

      // ---- Decision ------------------------------------------------------
      { id: 'approval', title: 'Expected cantonal and SEM approval',
        difficulty: 'milestone', when: { from: 'file_canton', days: 49 },
        note: 'SEM: expect 6 to 8 weeks, longer for complex cases or first-time employers.' },
      { id: 'decision_chase', title: 'Chase the canton if no decision yet',
        difficulty: 'simple', when: { from: 'file_canton', days: 56 },
        doneWhen: ['approval', 'rejection'] },
      { id: 'authorization_expiry', title: 'Final approval / visa authorization expires',
        difficulty: 'milestone', when: null,
        note: 'Read from the approval email. The D visa must be claimed before this date.' },

      // ---- Visa ----------------------------------------------------------
      { id: 'd_visa_apply', title: 'Apply for national D visa by mail to the Swiss embassy/consulate',
        difficulty: 'moderate', routes: ['L_permit', 'B_permit'],
        when: { from: 'approval', days: 5 },
        notLaterThan: { from: 'authorization_expiry', days: -21 },
        doneWhen: ['d_visa_claim'],
        note: 'Not via VFS. D visa form, passport, one ICAO photo, fee (USD 103) by money order. About 5 business days from receipt.' },
      { id: 'd_visa_claim', title: 'Claim D visa at the Swiss embassy/consulate',
        critical: true, difficulty: 'simple', routes: ['L_permit', 'B_permit'],
        when: { from: 'd_visa_apply', days: 7, businessDays: true },
        notLaterThan: { from: 'authorization_expiry', days: -1 },
        note: 'Must happen before the final approval / visa authorization expires.' },
      { id: 'c_visa_apply', title: 'Apply for Schengen C visa at VFS',
        difficulty: 'moderate', routes: ['short_posting'],
        when: { from: 'target_start', days: -21 },
        doneWhen: ['d_visa_claim'],
        note: 'In person at VFS. Email the cantonal authorization to the Swiss representation first. Window: 6 months to 7 days before travel.' },
      { id: 'c_visa_last_day', title: 'Last day to lodge the C visa application',
        difficulty: 'milestone', routes: ['short_posting'], when: { from: 'target_start', days: -7 },
        doneWhen: ['c_visa_apply', 'd_visa_claim'] },

      // ---- Arrival and registration -------------------------------------
      { id: 'housing', title: 'Secure Swiss housing paperwork',
        critical: true, difficulty: 'complex', routes: ['L_permit', 'B_permit'], when: { from: 'target_start', days: -14 },
        doneWhen: ['register'],
        note: 'Needed to register: apartment lease / tenancy agreement, residence certificate, or subletting agreement.' },
      { id: 'arrival', title: 'Arrival / first work day in Switzerland',
        difficulty: 'milestone', when: { from: 'target_start', days: 0 } },
      { id: 'register_booking', title: 'Book registration appointment with the residents\' office',
        critical: true, difficulty: 'simple', routes: ['L_permit', 'B_permit'], when: { from: 'arrival', days: -10 },
        doneWhen: ['register'],
        note: 'Zurich requires an appointment.' },
      { id: 'register', title: 'Register with the residents\' office (within 14 days of arrival)',
        critical: true, difficulty: 'moderate', routes: ['L_permit', 'B_permit'], when: { from: 'arrival', days: 14 },
        note: 'Bring: passport with visa; lease / residence certificate / sublet agreement; final approval or visa authorization; assignment contract. Register before starting work.' },
      { id: 'biometrics', title: 'Capture biometrics at the cantonal migration office',
        critical: true, difficulty: 'simple', routes: ['L_permit', 'B_permit'], when: { from: 'register', days: 14 },
        doneWhen: ['l_permit_receipt'] },
      { id: 'l_permit_receipt', title: 'Receive permit card (follow up if not received)',
        difficulty: 'milestone', routes: ['L_permit', 'B_permit'], when: { from: 'biometrics', days: 21 } },

      // ---- During the assignment ----------------------------------------
      { id: 'permit_expiry', title: 'Permit expires',
        difficulty: 'milestone', when: { from: 'target_end', days: 0 } },
      { id: 'extension', title: 'File permit extension (confirm canton lead time)',
        difficulty: 'moderate', routes: ['L_permit', 'B_permit'], when: { from: 'permit_expiry', days: -60 } },
      { id: 'l_cap', title: 'L permit 24-month maximum reached (one-year break required)',
        difficulty: 'milestone', routes: ['L_permit'], when: { from: 'arrival', days: 730 } }
    ],

    // Forms the process uses. kind 'online' = a web form (Claude in Chrome can
    // fill it); 'pdf' = a fillable PDF; 'portal' = needs the user's own login.
    forms: [
      { id: 'zh_entry_permit', name: 'Canton of Zurich entry-permit application (third-country nationals)', kind: 'pdf',
        step: 'file_canton', filledBy: 'employer',
        fields: ['family_name', 'birth_name', 'given_names', 'date_of_birth', 'place_of_birth', 'sex', 'nationalities',
                 'marital_status', 'father_name', 'mother_name', 'spouse_status_ch', 'home_address', 'phone', 'email',
                 'currently_in_destination', 'consulate', 'family_accompanying', 'family_abroad', 'prior_stays',
                 'assignment_job_title', 'assignment_tasks', 'worksite_address', 'assignment_start', 'assignment_end',
                 'days_present', 'intended_address', 'qualification_level', 'base_salary', 'assignment_supplement',
                 'other_allowances', 'gross_pay_assignment', 'weekly_hours', 'employer_name', 'employer_address',
                 'host_name', 'host_address', 'contact_person', 'collective_agreement', 'billing_address'],
        url: 'https://www.zh.ch/content/dam/zhweb/bilder-dokumente/themen/wirtschaft-arbeit/erwerbstaetigkeit-von-auslaendern/drittstaaten-angeh%C3%B6rige/einreisegesuch_drittstaatsangehoerige.pdf' },
      { id: 'zh_letter_of_assignment', name: 'Canton of Zurich Letter of Assignment', kind: 'pdf',
        step: 'documents', filledBy: 'employer',
        fields: ['family_name', 'given_names', 'nationalities', 'employed_since', 'employer_name', 'employer_address',
                 'host_name', 'host_address', 'assignment_job_title', 'assignment_tasks', 'worksite_address',
                 'assignment_start', 'assignment_end', 'base_salary', 'assignment_supplement', 'other_allowances',
                 'gross_pay_assignment', 'expense_arrangement', 'insurance', 'contact_person'],
        url: 'https://www.zh.ch/content/dam/zhweb/bilder-dokumente/themen/wirtschaft-arbeit/erwerbstaetigkeit-von-auslaendern/arbeitsbewilligung-beantragen/form_letter_of_assignment_en.pdf' },
      { id: 'zh_online_filing', name: 'Canton of Zurich work-permit application (online filing)', kind: 'portal',
        step: 'file_canton', filledBy: 'employer',
        url: 'https://www.zh.ch/en/wirtschaft-arbeit/erwerbstaetigkeit-auslaender/arbeitsbewilligung-beantragen.html' },
      { id: 'sem_d_visa', name: 'National D visa application (SEM form)', kind: 'pdf',
        step: 'd_visa_apply', filledBy: 'employee', routes: ['L_permit', 'B_permit'],
        fields: ['family_name', 'birth_name', 'given_names', 'date_of_birth', 'place_of_birth', 'country_of_birth', 'sex',
                 'nationalities', 'marital_status', 'father_name', 'father_nationality', 'father_birthplace',
                 'mother_name', 'mother_nationality', 'mother_birthplace', 'passport_type', 'passport_number',
                 'passport_issue_date', 'passport_expiry_date', 'passport_issuing_authority', 'home_address', 'phone',
                 'email', 'prior_stays', 'current_occupation', 'assignment_job_title', 'worksite_address',
                 'intended_address', 'assignment_start', 'assignment_end', 'costs_paid_by', 'photo_file'],
        url: 'https://www.sem.admin.ch/dam/en/sd-web/ofzDeEukVynl/visumantrag-visumd-en-de.pdf' },
      { id: 'c_visa_vfs', name: 'Schengen C visa: online application and VFS Global appointment', kind: 'online',
        step: 'c_visa_apply', filledBy: 'employee', routes: ['short_posting'],
        url: 'https://www.schweiz-vereinigtestaaten.eda.admin.ch/en/where-to-apply-visa-work-in-switzerland',
        note: 'Start from the embassy page; it links to the current application and VFS booking site.' }
    ],

    email: {
      // Extra Gmail search terms (optional). The script ALWAYS adds
      // subject:visa on top of this; it can narrow the search, never widen it.
      query: '',
      relevance: /(switzerland|schweiz|suisse|svizzera|swiss|admin\.ch|\bSEM\b|kanton|canton|z(ü|u|ue)rich|gen(e|è)v|basel|\bbern\b|lausanne|\bzug\b|\b[LB][- ]permit|Bewilligung|Aufenthalt)/i,
      // Route guessed from wording, first match wins, so you don't have to set it.
      routeHints: [
        { route: 'B_permit', pattern: /(\bB[- ]permit|Aufenthaltsbewilligung B|Ausweis B|permis B\b)/i },
        { route: 'L_permit', pattern: /(\bL[- ]permit|Kurzaufenthaltsbewilligung|Ausweis L|permis L\b)/i },
        { route: 'short_posting', pattern: /(Schengen|\bC[- ]visa|120[- ]day|4[- ]month)/i },
        { route: 'L_permit', pattern: /(\bD[- ]visa|national visa|Visum D|visa national)/i }
      ],
      reference: /(?:Ref(?:erenz|erence)?\.?|Dossier(?:-?Nr\.?)?|Gesuchs?-?Nr\.?|N° de dossier|ZEMIS(?:-?Nr\.?)?|Case (?:no\.?|number))\s*[:#]?\s*([A-Z0-9][A-Z0-9\/.\-]{3,})/i,
      signals: [
        { step: 'file_canton', kind: 'actual',
          pattern: /(Eingangsbest(ä|ae)tigung|Gesuch (ist |wurde )?eingegangen|application (has been |was )?(received|submitted|filed|lodged)|accus(é|e) de r(é|e)ception|demande (a (é|e)t(é|e) )?(re(ç|c)ue|d(é|e)pos(é|e)e))/i },
        { step: 'approval', kind: 'actual',
          pattern: /((has been|was|wurde|ist) (approved|bewilligt|genehmigt)|approval (has been |was )?granted|final approval (is |has been )?(attached|issued|granted|enclosed)|Zusicherung (der|einer) (Aufenthalts|Kurzaufenthalts)bewilligung|Zustimmung des SEM|hereby (approve|grant)|demande (a (é|e)t(é|e) )?approuv(é|e)e)/i },
        { step: 'authorization_expiry', kind: 'event', cue: 'deadline',
          pattern: /(authori[sz]ation|final approval|Erm(ä|ae)chtigung|Zusicherung|autorisation)[^.\n]{0,80}(expir|valid until|g(ü|ue)ltig bis|l(ä|ae)uft[^.\n]{0,20}ab|valable jusqu)/i },
        { step: 'd_visa_claim', kind: 'actual',
          pattern: /(visa (has been |was |is )?(issued|ready for (pick-?up|collection))|Visum (wurde |ist )?(ausgestellt|erteilt)|visa (a (é|e)t(é|e) )?d(é|e)livr(é|e))/i },
        { step: 'arrival', kind: 'event', cue: 'event',
          pattern: /(arrival|arrive[sd]? in|Einreise am|arriv(é|e)e|start date|Arbeitsbeginn|Stellenantritt|first day of work)/i },
        { step: 'register', kind: 'actual',
          pattern: /((Anmeldung|registration)[^.\n]{0,60}(best(ä|ae)tig|confirm|completed|erfolgt|abgeschlossen)|Wohnsitzbest(ä|ae)tigung)/i },
        { step: 'biometrics', kind: 'event', cue: 'event',
          pattern: /(biometri\w*)/i },
        { step: 'l_permit_receipt', kind: 'actual',
          pattern: /((\b[LB][- ]permit|[LB]-Bewilligung|Ausweis [LB]|permit card|Aufenthaltstitel)[^.\n]{0,60}(issued|ready|sent|mailed|ausgestellt|versandt|zugestellt))/i },
        { step: 'permit_expiry', kind: 'event', cue: 'deadline',
          pattern: /((permit|Bewilligung|Ausweis)[^.\n]{0,60}(valid until|g(ü|ue)ltig bis|expires))/i },
        { step: 'rejection', kind: 'deadline', difficulty: 'moderate', defaultDays: 3,
          title: 'Rejection received: calendar the appeal deadline stated in the decision',
          pattern: /(abgelehnt|abgewiesen|Ablehnung|has been (rejected|refused|denied)|refus(é|e)e?\b|rejet)/i },
        { step: 'doc_request', kind: 'deadline', difficulty: 'complex', defaultDays: 14,
          title: 'Authority requests additional documents',
          pattern: /(nachreichen|fehlende Unterlagen|zus(ä|ae)tzliche Unterlagen|missing documents?|additional (documents|information)|documents manquants|pi(è|e)ces manquantes|compl(é|e)ter (votre|le) dossier)/i },
        { step: 'status_request', kind: 'deadline', difficulty: 'simple', defaultDays: 2,
          title: 'Reply to status request / send documents',
          pattern: /(please (can you )?(confirm|provide|send)|kindly (confirm|provide)|bitte (best(ä|ae)tigen|senden|zustellen)|merci de (confirmer|nous (envoyer|transmettre)))/i },
        { step: 'appointment', kind: 'event', cue: 'event', difficulty: 'milestone', adhoc: true, fallbackOnly: true,
          title: 'Visa/permit appointment',
          pattern: /(appointment|Termin|rendez-vous|appuntamento)/i }
      ]
    }
  };
}

/* ------------------------------------------------------------------------ */
/* Template: copy this to add a country.                                     */
/* ------------------------------------------------------------------------ */
function templateCountryRules_() {
  return {
    country: 'Country name',
    code: 'XX',
    routes: {
      short_term: 'Short-term work authorization',
      long_term: 'Long-term work permit'
    },
    steps: [
      { id: 'documents', title: 'Gather supporting documents (apostilles, translations)',
        difficulty: 'complex', when: { from: 'target_start', days: -90 }, doneWhen: ['filed'] },
      { id: 'filed', title: 'File the work permit application',
        difficulty: 'moderate', when: { from: 'target_start', days: -75 }, doneWhen: ['approval'] },
      { id: 'approval', title: 'Expected approval', difficulty: 'milestone', when: { from: 'filed', days: 45 } },
      { id: 'visa_apply', title: 'Apply for entry visa', difficulty: 'moderate', when: { from: 'approval', days: 5 } },
      { id: 'arrival', title: 'Arrival', difficulty: 'milestone', when: { from: 'target_start', days: 0 } },
      { id: 'register', title: 'Register locally after arrival', difficulty: 'moderate', when: { from: 'arrival', days: 14 } }
    ],
    email: {
      query: '',
      relevance: /(country name|embassy domain|ministry name)/i,
      reference: /(?:Ref(?:erence)?|Case (?:no\.?|number))\s*[:#]?\s*([A-Z0-9][A-Z0-9\/.\-]{3,})/i,
      signals: [
        { step: 'filed', kind: 'actual', pattern: /application (has been )?received/i },
        { step: 'approval', kind: 'actual', pattern: /(has been|was) approved/i },
        { step: 'doc_request', kind: 'deadline', difficulty: 'complex', defaultDays: 14,
          title: 'Authority requests additional documents', pattern: /(missing|additional) documents?/i }
      ]
    }
  };
}

// ===== Planner.gs =====
/**
 * Visa Tracker: builds the timeline for one matter. Provider-neutral
 * (no Gmail/Calendar calls), so the same file runs in the Outlook version.
 *
 * A matter is:
 *   { key, country, route, targetStart, targetEnd,
 *     actuals: { stepId: {date, source, messageId, threadUrl, snippet} },
 *     adhoc:   [ {id, title, difficulty, due, source, threadUrl, snippet, defaulted} ],
 *     done:    { itemId: true }, events: { itemId: eventId } }
 * Only key and country are needed; everything else fills in from email.
 */
function vtNewMatter_(key, country) {
  return { key: key, country: country, route: null, targetStart: null, targetEnd: null,
           actuals: {}, adhoc: [], done: {}, events: {}, announced: {}, refs: [], created: null };
}

function vtStepApplies_(step, matter) {
  if (!step.routes) return true;
  if (matter.actuals[step.id]) return true;
  if (!matter.route) return false; // route unknown: only route-neutral steps
  return step.routes.indexOf(matter.route) !== -1;
}

/**
 * Returns plan items sorted by date:
 *   { id, title, difficulty, due, status: 'open'|'done'|'occurred',
 *     source: 'planned'|'email', note, threadUrl, defaulted }
 */
/**
 * Where the arrival date comes from, best source first:
 *   1. confirmed: actual arrival (profile actual_arrival_date, confirmArrival,
 *      or an email saying the person has arrived)
 *   2. flight:    approved flight details in the applicant profile
 *   3. email:     an arrival / start date read from a visa email
 * Returns { date, source, confirmed, basis } or null.
 */
function vtArrivalInfo_(matter) {
  var a = matter.actuals.arrival;
  var f = matter.flight;
  if (a && a.kind === 'actual') {
    return { date: a.date, source: a.source || 'email', confirmed: true, basis: 'counts from the confirmed arrival on ' + a.date };
  }
  if (f && f.arrival) {
    return { date: f.arrival, source: 'flight', confirmed: false,
             basis: 'counts from the planned arrival ' + f.arrival + (f.number ? ' (flight ' + f.number + ')' : '') + ', not yet confirmed' };
  }
  if (a) {
    return { date: a.date, source: 'email', confirmed: false,
             basis: 'counts from the arrival date in a visa email (' + a.date + '), not yet confirmed; add flight details' };
  }
  return null;
}

function vtBuildPlan_(rules, matter) {
  var byId = {};
  rules.steps.forEach(function (s) { byId[s.id] = s; });
  var memo = {};

  // Arrival, best source first: confirmed actual > approved flight > email.
  var arr = vtArrivalInfo_(matter);
  function resolveRef(ref, depth) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(ref || '')) return ref; // a fixed date (steps added by the person or their attorney)
    if (ref === 'target_start') return matter.targetStart || (arr && arr.date) || null;
    if (ref === 'target_end') return matter.targetEnd || null;
    return resolve(ref, depth + 1);
  }
  function offset(base, w) {
    return w.businessDays ? vtAddBusinessDays_(base, w.days) : vtAddDays_(base, w.days);
  }
  // A planned task that lands on a weekend moves to the Friday before.
  function weekday(iso, s) {
    if (!iso || s.difficulty === 'milestone') return iso;
    var wd = vtParseIso_(iso).getUTCDay();
    return wd === 6 ? vtAddDays_(iso, -1) : wd === 0 ? vtAddDays_(iso, -2) : iso;
  }
  function resolve(id, depth) {
    depth = depth || 0;
    if (depth > 25) return null;
    if (memo.hasOwnProperty(id)) return memo[id];
    var a = matter.actuals[id];
    var s = byId[id];
    var out = null;
    if (id === 'arrival' && arr) out = arr.date;
    else if (a) out = a.date;
    else if (s && s.when && vtStepApplies_(s, matter)) {
      var base = resolveRef(s.when.from, depth);
      if (base) out = offset(base, s.when);
      if (s.notLaterThan) {
        var capBase = resolveRef(s.notLaterThan.from, depth);
        if (capBase) {
          var cap = offset(capBase, s.notLaterThan);
          if (!out || cap < out) out = cap;
        }
      }
    } else if (s && !s.when && s.notLaterThan && vtStepApplies_(s, matter)) {
      var b2 = resolveRef(s.notLaterThan.from, depth);
      if (b2) out = offset(b2, s.notLaterThan);
    }
    if (!a && s) out = weekday(out, s);
    memo[id] = out;
    return out;
  }

  // Which steps are counted from arrival (directly or through another step)?
  function fromArrival(id, depth) {
    if (depth > 25 || matter.actuals[id]) return false;
    var st = byId[id];
    if (!st || !st.when) return false;
    if (st.when.from === 'arrival') return true;
    return fromArrival(st.when.from, depth + 1);
  }
  var arrivalBasis = arr ? arr.basis
    : (matter.targetStart ? 'counts from the planned start date ' + matter.targetStart + '; no flight on file yet' : '');

  var items = [];
  rules.steps.forEach(function (s) {
    if (!vtStepApplies_(s, matter)) return;
    var due = resolve(s.id);
    if (!due) return;
    var a = matter.actuals[s.id];
    if (s.id === 'arrival' && arr) a = arr.confirmed ? { kind: 'actual', date: arr.date } : (arr.source === 'email' ? a : null);
    var completed = !!matter.done[s.id] || (s.doneWhen || []).some(function (d) {
      return !!matter.actuals[d] || matter.adhoc.some(function (x) { return x.id.indexOf(d + ':') === 0; });
    });
    // 'actual' = the email says it happened. 'event' = the email gives a
    // future date (appointment, expiry), which stays open until handled.
    var status = (completed || (a && a.kind === 'actual')) ? 'done' : 'open';
    items.push({
      id: s.id, title: s.title, difficulty: s.difficulty, due: due, status: status,
      source: s.id === 'arrival' && arr ? arr.source : (a ? 'email' : 'planned'), note: s.note || '',
      threadUrl: a && a.threadUrl ? a.threadUrl : '', snippet: a && a.snippet ? a.snippet : '', defaulted: false,
      critical: !!s.critical,
      basis: (s.id === 'arrival' || fromArrival(s.id, 0)) && status === 'open' ? arrivalBasis : ''
    });
  });

  // Until someone confirms the actual arrival, ask for it the day after the
  // planned arrival: every post-arrival deadline counts from that date.
  if (byId.arrival && arr && !arr.confirmed) {
    items.push({
      id: 'confirm_arrival', title: 'Confirm the actual arrival date (post-arrival deadlines count from it)',
      difficulty: 'simple', due: vtAddDays_(arr.date, 1), status: matter.done.confirm_arrival ? 'done' : 'open',
      source: 'planned', critical: true, escalation: [{ within: 1, every: 1 }], popupDays: [1], basis: arr.basis,
      note: 'Enter actual_arrival_date in the applicant profile (approved = yes), or run confirmArrival. ' +
            'If the flight moved, update the flight fields and the deadlines move with it.',
      threadUrl: '', snippet: '', defaulted: false
    });
  }
  matter.adhoc.forEach(function (x) {
    items.push({
      id: x.id, title: x.title, difficulty: x.difficulty, due: x.due,
      status: matter.done[x.id] ? 'done' : 'open', source: 'email', note: x.note || '',
      threadUrl: x.threadUrl || '', snippet: x.snippet || '', defaulted: !!x.defaulted
    });
  });
  items.sort(function (a, b) { return a.due < b.due ? -1 : a.due > b.due ? 1 : 0; });
  return items;
}

// ===== Classifier.gs =====
/**
 * Visa Tracker: reads one email and turns it into dated findings.
 * Provider-neutral: takes a plain message object, so Gmail and Outlook
 * adapters share it.
 *
 *   msg = { id, subject, body, from, dateIso, threadUrl }
 */

/**
 * HARD RULE: only emails whose subject contains "visa" are ever read.
 * Adapters search with this restriction AND call vtSubjectAllowed_() on every
 * message before reading its body. vtClassify_() checks it a third time.
 * It is intentionally a constant in code, not a setting.
 */
var VT_SUBJECT_RULE = /visa/i;

function vtSubjectAllowed_(subject) {
  return typeof subject === 'string' && VT_SUBJECT_RULE.test(subject);
}

function vtSnippet_(text, index, len) {
  var start = Math.max(0, index - 80);
  return text.slice(start, start + (len || 220)).replace(/\s+/g, ' ').trim();
}

/** "expires today", "läuft morgen ab" and similar, right after the match. */
function vtRelativeDate_(text, endIndex, msgDateIso) {
  var after = text.slice(endIndex, endIndex + 60);
  if (/\b(today|heute|aujourd'hui|oggi)\b/i.test(after)) return msgDateIso;
  if (/\b(tomorrow|morgen|demain|domani)\b/i.test(after)) return vtAddDays_(msgDateIso, 1);
  return null;
}

function vtClassify_(rules, msg) {
  var result = { relevant: false, ref: null, route: null, findings: [] };
  if (!vtSubjectAllowed_(msg.subject)) return result;
  var text = (msg.subject || '') + '\n' + (msg.body || '');
  var em = rules.email;
  if (em.relevance && !em.relevance.test(text + '\n' + (msg.from || ''))) return result;
  result.relevant = true;

  var refM = em.reference ? text.match(em.reference) : null;
  if (refM && /\d/.test(refM[1])) result.ref = refM[1].replace(/[.\-\/]+$/, '');

  (em.routeHints || []).some(function (h) {
    if (h.pattern.test(text)) { result.route = h.route; return true; }
    return false;
  });

  // A flight number (suggestion for the applicant profile, never used directly).
  var fl = text.match(/(?:flight|flug|vol|volo)\s*(?:no\.?|number|nr\.?|n°)?\s*:?\s*([A-Z0-9]{2}\s?\d{2,4})\b/i);
  if (fl && /[A-Z]/i.test(fl[1].slice(0, 2)) && !/^(TO|ON|AT|IN|IS|OF|NO|NR|AM|UM|LE|DU|AU|EN|DE)\s?\d/i.test(fl[1])) {
    result.flight = fl[1].replace(/\s+/g, '').toUpperCase();
  }

  var hadEvent = false;
  em.signals.forEach(function (sig) {
    if (sig.fallbackOnly) return;
    var f = vtRunSignal_(sig, text, msg);
    if (f) {
      if (sig.kind === 'event') hadEvent = true;
      result.findings.push(f);
    }
  });
  em.signals.forEach(function (sig) {
    if (!sig.fallbackOnly || hadEvent) return;
    var f = vtRunSignal_(sig, text, msg);
    if (f) result.findings.push(f);
  });
  return result;
}

function vtRunSignal_(sig, text, msg) {
  var m = sig.pattern.exec(text);
  if (!m) return null;
  var idx = m.index, end = m.index + m[0].length;
  var base = { step: sig.step, kind: sig.kind, title: sig.title || null,
               difficulty: sig.difficulty || null, adhoc: !!sig.adhoc,
               snippet: vtSnippet_(text, idx), defaulted: false };

  if (sig.kind === 'actual') {
    base.date = msg.dateIso;
    return base;
  }
  var cueRe = sig.cue === 'event' ? VT_EVENT_CUES : VT_DEADLINE_CUES;
  if (sig.kind === 'event') {
    var rel = vtRelativeDate_(text, end, msg.dateIso);
    var picked = rel ? { iso: rel } : vtPickDate_(text, idx, cueRe, msg.dateIso);
    if (!picked) return null; // an event with no date is not useful on a calendar
    base.date = picked.iso;
    return base;
  }
  if (sig.kind === 'deadline') {
    var rel2 = vtRelativeDate_(text, end, msg.dateIso);
    var p2 = rel2 ? { iso: rel2, cued: true } : vtPickDate_(text, idx, VT_DEADLINE_CUES, msg.dateIso);
    if (p2 && p2.cued && p2.iso >= msg.dateIso) {
      base.date = p2.iso;
    } else {
      base.date = vtAddDays_(msg.dateIso, sig.defaultDays || 7);
      base.defaulted = true;
    }
    base.adhoc = true;
    return base;
  }
  return null;
}

/**
 * Merges findings into the matter. Messages must be applied oldest first:
 * a later email's date for the same event replaces an earlier one
 * (e.g. a rescheduled appointment), but never overrides "it happened".
 * Returns the number of changes.
 */
function vtApplyFindings_(matter, findings, msg) {
  var changes = 0;
  findings.forEach(function (f) {
    var rec = { date: f.date, kind: f.kind, messageId: msg.id, threadUrl: msg.threadUrl || '',
                snippet: f.snippet, subject: msg.subject };
    if (f.adhoc) {
      var id = f.kind === 'event' ? f.step + ':' + f.date : f.step + ':' + msg.id;
      var exists = matter.adhoc.some(function (x) { return x.id === id; });
      if (exists) return;
      matter.adhoc.push({ id: id, title: f.title || f.step, difficulty: f.difficulty || 'moderate',
                          due: f.date, threadUrl: rec.threadUrl, snippet: f.snippet,
                          defaulted: f.defaulted, messageId: msg.id,
                          note: f.defaulted ? 'No date found in the email; placeholder due date. Check the email.' : '' });
      changes++;
      return;
    }
    var cur = matter.actuals[f.step];
    if (cur && cur.kind === 'actual') return;               // already happened
    if (cur && cur.kind === f.kind && cur.date === f.date) return;
    matter.actuals[f.step] = rec;
    changes++;
  });
  return changes;
}

// ===== Reminders.gs =====
/**
 * Visa Tracker: what goes on the calendar and in the reminder digest.
 * Provider-neutral.
 */

/** Calendar entries for one plan item: the deadline, plus a "Start" entry
 *  for complex and moderate tasks. */
function vtCalendarEntries_(rules, matter, item) {
  var tier = vtTiers_()[item.difficulty] || vtTiers_().moderate;
  var prefix = '[' + rules.code + (matter.key.indexOf('unassigned') === -1 ? ' ' + matter.key : '') + '] ' +
               (item.critical ? 'CRITICAL: ' : '');
  var flag = item.source === 'email' ? (item.defaulted ? ' (check date)' : ' (from email)') : '';
  var desc = [
    item.title,
    '',
    'Difficulty: ' + tier.label,
    'Due: ' + item.due + (item.source === 'planned' ? ' (planned from the standard timeline)' : ' (read from email: verify)'),
    item.critical ? 'CRITICAL: missing this deadline can cost the permit. Reminders go daily from a week out and continue until marked done.' : '',
    item.basis ? 'Date basis: ' + item.basis : '',
    item.note ? 'Notes: ' + item.note : '',
    item.snippet ? 'Email excerpt: "' + item.snippet + '"' : '',
    item.threadUrl ? 'Email: ' + item.threadUrl : '',
    '',
    'To mark done: start this event\'s title with DONE.',
    'visa-tracker:' + matter.key + ':' + item.id
  ].join('\n').replace(/\n{3,}/g, '\n\n');

  // All-day events start at midnight, so "N days before at 9:00" is
  // N*1440 - 540 minutes. Google allows at most 40320 minutes (28 days).
  var popups = (item.popupDays || (item.critical ? vtCriticalEscalation_().popupDays : tier.popupDays)).map(function (d) { return Math.min(40320, d * 1440 - 540); })
    .filter(function (m) { return m > 0; }).slice(0, 5);

  var entries = [{ kind: 'due', key: item.id, title: prefix + item.title + flag, date: item.due,
                   description: desc, popupMinutes: popups }];
  if (tier.startLeadDays > 0 && item.difficulty !== 'milestone' && !item.escalation) {
    entries.push({ kind: 'start', key: item.id + '#start',
                   title: prefix + 'Start: ' + item.title + ' (due ' + item.due + ')',
                   date: vtAddDays_(item.due, -tier.startLeadDays),
                   description: 'Lead time for a ' + item.difficulty + ' task.\n\n' + desc,
                   popupMinutes: [] });
  }
  return entries;
}

/** Lines for the daily digest. Empty when nothing needs attention.
 *  Open items escalate (see Difficulty.gs); critical items come first.
 *  A task that first appears (or moves) inside its reminder window is
 *  announced once as NEW, so a short-notice deadline is never missed.
 *  Pass markAnnounced=true only when the digest is really sent. */
function vtDigestLines_(rules, matter, plan, todayIso, markAnnounced) {
  var tiers = vtTiers_(), crit = vtCriticalEscalation_(), out = [];
  if (!matter.announced) matter.announced = {};
  plan.forEach(function (it) {
    if (it.status !== 'open') return;
    var tier = tiers[it.difficulty] || tiers.moderate;
    var bands = it.escalation || (it.critical ? tier.escalation.concat(crit.escalation) : tier.escalation);
    var n = vtDaysBetween_(todayIso, it.due);
    var s = function (k) { return k === 1 ? '' : 's'; };
    var label = null;
    if (n < 0) {
      if (it.critical) label = 'OVERDUE by ' + (-n) + ' day' + s(-n) + ': act today';
      else if (-n <= CONFIG.OVERDUE_NAG_DAYS && it.difficulty !== 'milestone') label = 'OVERDUE by ' + (-n) + ' day' + s(-n);
    }
    else if (n === tier.startLeadDays && n > 0 && !it.escalation) label = 'START NOW, due in ' + n + ' days';
    else if (vtEscalationHit_(bands, n)) label = n === 0 ? 'DUE TODAY' : 'due in ' + n + ' day' + s(n);
    else if (n > 0 && n <= vtMaxWithin_(bands) && matter.announced[it.id] !== it.due) label = 'NEW, due in ' + n + ' day' + s(n);
    if (!label) return;
    if (markAnnounced) matter.announced[it.id] = it.due;
    out.push({ critical: !!it.critical, text: '- [' + rules.code + ' ' + matter.key + '] ' + (it.critical ? 'CRITICAL: ' : '') + it.title + ': ' + label + ' (' + it.due + ')' +
             (it.basis ? ' [' + it.basis + ']' : '') +
             (it.source === 'email' ? ' [from email' + (it.defaulted ? ', date not found: check' : '') + ']' : '') +
             (it.threadUrl ? '\n    ' + it.threadUrl : '') });
  });
  out.sort(function (a, b) { return (b.critical ? 1 : 0) - (a.critical ? 1 : 0); });
  return out.map(function (x) { return x.text; });
}

/** True when any line is critical and due within 3 days or overdue. */
function vtDigestUrgent_(lines) {
  return lines.some(function (l) { return /CRITICAL: .*(OVERDUE|DUE TODAY|due in [123] day)/.test(l); });
}

// ===== ApplicantProfile.gs =====
/**
 * Visa Tracker: the applicant profile and form-fill packets.
 * Provider-neutral (used by Apps Script, the Outlook version and the tools).
 *
 * Personal data comes ONLY from the applicant profile, which a person fills in
 * once per applicant when a real matter starts. Facts the visa emails reveal
 * (case reference, route, dates) are offered as suggestions and used only
 * after a person copies them into the profile and marks them approved.
 * Nothing is ever guessed: a field without an approved value is reported as
 * missing and left blank on the form.
 */

/** Every field the known forms ask for. id, section, label. */
function vtApplicantFields_() {
  return [
    ['family_name', 'Person', 'Family name (as in passport)'],
    ['birth_name', 'Person', 'Name at birth, if different'],
    ['given_names', 'Person', 'Given names'],
    ['date_of_birth', 'Person', 'Date of birth (YYYY-MM-DD)'],
    ['place_of_birth', 'Person', 'Place of birth'],
    ['country_of_birth', 'Person', 'Country of birth'],
    ['sex', 'Person', 'Sex'],
    ['nationalities', 'Person', 'Nationality or nationalities'],
    ['marital_status', 'Person', 'Marital status'],
    ['father_name', 'Person', "Father's full name"],
    ['father_nationality', 'Person', "Father's nationality"],
    ['father_birthplace', 'Person', "Father's place of birth"],
    ['mother_name', 'Person', "Mother's full name (and maiden name)"],
    ['mother_nationality', 'Person', "Mother's nationality"],
    ['mother_birthplace', 'Person', "Mother's place of birth"],
    ['spouse_status_ch', 'Person', 'Is the spouse Swiss, EU/EFTA, or a Swiss C-permit holder? (Swiss forms)'],
    ['passport_type', 'Passport', 'Passport type (ordinary, diplomatic, ...)'],
    ['passport_number', 'Passport', 'Passport number'],
    ['passport_issue_date', 'Passport', 'Passport issue date'],
    ['passport_expiry_date', 'Passport', 'Passport expiry date'],
    ['passport_issuing_authority', 'Passport', 'Issuing authority / country'],
    ['home_address', 'Contact', 'Current home address'],
    ['phone', 'Contact', 'Phone'],
    ['email', 'Contact', 'Email'],
    ['currently_in_destination', 'Contact', 'Currently in the destination country? Since when, and address'],
    ['consulate', 'Contact', 'Embassy/consulate that will issue the visa'],
    ['family_accompanying', 'Family', 'Family members coming along: name, birth date, sex, nationality, relationship'],
    ['family_abroad', 'Family', 'Family members staying abroad: name, birth date, residence, nationality'],
    ['prior_stays', 'History', 'Prior stays in the destination country: place, dates, purpose'],
    ['current_occupation', 'Employment', 'Current occupation and job title'],
    ['employed_since', 'Employment', 'Employed by the home employer since (date)'],
    ['assignment_job_title', 'Assignment', 'Job title during the assignment'],
    ['assignment_tasks', 'Assignment', 'Exact tasks during the assignment'],
    ['worksite_address', 'Assignment', 'Work-site address in the destination country'],
    ['assignment_start', 'Assignment', 'Assignment start date'],
    ['assignment_end', 'Assignment', 'Assignment end date'],
    ['days_present', 'Assignment', 'Days / weeks / months present in the country'],
    ['intended_address', 'Assignment', 'Intended address in the destination country'],
    ['qualification_level', 'Assignment', 'Qualification level and diplomas'],
    ['base_salary', 'Pay', 'Home base salary (state currency)'],
    ['assignment_supplement', 'Pay', 'Assignment supplement'],
    ['other_allowances', 'Pay', 'Other allowances'],
    ['gross_pay_assignment', 'Pay', 'Gross pay during the assignment'],
    ['weekly_hours', 'Pay', 'Weekly working hours'],
    ['expense_arrangement', 'Pay', 'Who pays travel, board and lodging (or flat allowance)'],
    ['insurance', 'Pay', 'Health and accident insurance during the assignment'],
    ['costs_paid_by', 'Pay', 'Who pays travel and living costs (visa form)'],
    ['employer_name', 'Employer', 'Home employer legal name'],
    ['employer_address', 'Employer', 'Home employer full address'],
    ['host_name', 'Employer', 'Host / client company in the destination country'],
    ['host_address', 'Employer', 'Host / client company address'],
    ['contact_person', 'Employer', 'Responsible contact person (name, email, phone)'],
    ['collective_agreement', 'Employer', 'Collective labour agreement, if any'],
    ['billing_address', 'Employer', 'Billing address in the destination country (for fees)'],
    // Travel. Post-arrival deadlines (e.g. Swiss registration within 14 days)
    // count from the arrival date, so the flight drives them. Update these if
    // the flight changes; fill actual_arrival_date once the person has landed.
    ['flight_number', 'Travel', 'Flight number, e.g. LX17'],
    ['flight_departure', 'Travel', 'Departure date and time (YYYY-MM-DD HH:MM)'],
    ['flight_arrival_date', 'Travel', 'Planned arrival date in the destination country (YYYY-MM-DD)'],
    ['flight_arrival_airport', 'Travel', 'Arrival airport'],
    ['flight_booking_ref', 'Travel', 'Booking reference'],
    ['actual_arrival_date', 'Travel', 'ACTUAL arrival date (fill in after landing; confirms the post-arrival deadlines)'],
    ['case_reference', 'Matter', 'Authority case / file reference'],
    ['route', 'Matter', 'Permit route'],
    ['photo_file', 'Files', 'Passport photo file (link)'],
    ['cv_file', 'Files', 'CV file (link)'],
    ['diploma_files', 'Files', 'Diplomas and translations (links)'],
    ['passport_copy_file', 'Files', 'Passport copy (link)'],
    ['lease_file', 'Files', 'Lease / residence certificate / sublet agreement (link)'],
    ['assignment_contract_file', 'Files', 'Assignment contract or Letter of Assignment (link)'],
    // People who get updates on this matter (usually someone at the employer).
    ['contact_1_email', 'Forward updates to', 'Recipient 1: email address (this is what matters)'],
    ['contact_1_name', 'Forward updates to', 'Recipient 1: name (optional)'],
    ['contact_1_role', 'Forward updates to', 'Recipient 1: role, e.g. HR or mobility (optional)'],
    ['contact_1_updates', 'Forward updates to', 'Recipient 1: which updates (all, deadlines, status, requests; blank = all)'],
    ['contact_2_email', 'Forward updates to', 'Recipient 2: email address (this is what matters)'],
    ['contact_2_name', 'Forward updates to', 'Recipient 2: name (optional)'],
    ['contact_2_role', 'Forward updates to', 'Recipient 2: role, e.g. HR or mobility (optional)'],
    ['contact_2_updates', 'Forward updates to', 'Recipient 2: which updates (all, deadlines, status, requests; blank = all)'],
    ['contact_3_email', 'Forward updates to', 'Recipient 3: email address (this is what matters)'],
    ['contact_3_name', 'Forward updates to', 'Recipient 3: name (optional)'],
    ['contact_3_role', 'Forward updates to', 'Recipient 3: role, e.g. HR or mobility (optional)'],
    ['contact_3_updates', 'Forward updates to', 'Recipient 3: which updates (all, deadlines, status, requests; blank = all)']
  ].map(function (r) { return { id: r[0], section: r[1], label: r[2] }; });
}

/* ---------------- People who get updates -------------------------------- */

/** Approved contacts from a profile. A contact counts only when its email
 *  row is approved; kinds default to "all". */
function vtContactsFromProfile_(profile) {
  var out = [];
  for (var i = 1; i <= 3; i++) {
    var e = profile['contact_' + i + '_email'];
    if (!e || !String(e.value || '').trim() || !/^(y|yes|true|x|✓|approved)$/i.test(String(e.approved || '').trim())) continue;
    var email = String(e.value).trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) continue;
    var v = function (k) { var x = profile['contact_' + i + '_' + k]; return x ? String(x.value || '').trim() : ''; };
    var kinds = v('updates').toLowerCase().split(/[\s,;\/]+/).filter(function (k) {
      return ['all', 'deadlines', 'status', 'requests'].indexOf(k) !== -1;
    });
    out.push({ name: v('name'), role: v('role'), email: email, kinds: kinds.length ? kinds : ['all'] });
  }
  return out;
}

/** Signals that count as "requests" (something the authority asks for). */
var VT_REQUEST_STEPS = ['doc_request', 'status_request', 'rejection'];

/** Records what a new email changed, for contact updates. Called by scans. */
function vtRecordNews_(matter, findings, msg) {
  if (!matter.news) matter.news = [];
  findings.forEach(function (f) {
    matter.news.push({ at: msg.dateIso, step: f.step, date: f.date, kind: VT_REQUEST_STEPS.indexOf(f.step) !== -1 ? 'requests' : 'status',
                       title: f.title || f.step, snippet: f.snippet, defaulted: !!f.defaulted });
  });
  if (matter.news.length > 50) matter.news = matter.news.slice(-50);
}

/** The update one contact receives today, or null when there is nothing. */
function vtContactUpdate_(rules, matter, plan, todayIso, contact) {
  var want = function (k) { return contact.kinds.indexOf('all') !== -1 || contact.kinds.indexOf(k) !== -1; };
  var titles = {};
  rules.steps.forEach(function (s) { titles[s.id] = s.title; });
  var parts = [];
  if (want('status') || want('requests')) {
    var news = (matter.news || []).filter(function (n) { return want(n.kind); });
    if (news.length) {
      parts.push('New from the authorities:');
      news.forEach(function (n) {
        parts.push('- ' + (titles[n.step] || n.title) + ': ' + n.date + (n.defaulted ? ' (date not stated; placeholder)' : '') +
                   ' (email of ' + n.at + ')' + (n.snippet ? '\n    "' + n.snippet + '"' : ''));
      });
    }
  }
  if (want('deadlines')) {
    var lines = vtDigestLines_(rules, matter, plan, todayIso, false).map(function (l) { return l.split('\n')[0]; });
    if (lines.length) { if (parts.length) parts.push(''); parts.push('Upcoming deadlines:'); parts = parts.concat(lines); }
  }
  if (!parts.length) return null;
  var hello = contact.name ? 'Hello ' + contact.name.split(' ')[0] + ',' : 'Hello,';
  return {
    to: contact.email,
    subject: 'Immigration update: ' + rules.country + (matter.key !== 'unassigned' ? ' ' + matter.key : '') + ' (' + todayIso + ')',
    body: hello + '\n\nHere is the latest on the ' + rules.country + ' immigration matter' +
          (matter.key !== 'unassigned' ? ' (ref. ' + matter.key + ')' : '') + '.\n\n' + parts.join('\n') +
          '\n\nDates read from authority emails are automated; please check them against the originals.'
  };
}

/** Default field lists per form kind when a rule set doesn't list them. */
var VT_FORM_DEFAULT_FIELDS = {
  employer: ['family_name', 'given_names', 'date_of_birth', 'nationalities', 'passport_number', 'employer_name',
             'employer_address', 'host_name', 'host_address', 'assignment_job_title', 'assignment_tasks',
             'worksite_address', 'assignment_start', 'assignment_end', 'gross_pay_assignment', 'contact_person'],
  employee: ['family_name', 'birth_name', 'given_names', 'date_of_birth', 'place_of_birth', 'country_of_birth', 'sex',
             'nationalities', 'marital_status', 'passport_type', 'passport_number', 'passport_issue_date',
             'passport_expiry_date', 'passport_issuing_authority', 'home_address', 'phone', 'email',
             'current_occupation', 'employer_name', 'employer_address', 'assignment_start', 'assignment_end',
             'intended_address', 'costs_paid_by']
};

/**
 * Builds the packet Claude in Chrome (or a person) fills a form from.
 *   profile   { field_id: {value, approved} }   from the applicant profile
 *   matter    the tracker's matter, for suggestions only (may be null)
 * Returns { forms: [...], missing: [...], suggestions: [...] }.
 */
function vtFormPacket_(rules, route, profile, matter, onlyFormId) {
  var labels = {};
  vtApplicantFields_().forEach(function (f) { labels[f.id] = f.label; });
  var approved = function (id) { return vtProfileApproved_(profile, id); };
  var forms = vtFormsFor_(rules, route).filter(function (f) { return !onlyFormId || f.id === onlyFormId; });
  var missingAll = {};
  var packetForms = forms.map(function (f) {
    var ids = f.fields || VT_FORM_DEFAULT_FIELDS[f.filledBy] || VT_FORM_DEFAULT_FIELDS.employee;
    var fields = ids.map(function (id) {
      var ok = approved(id);
      if (!ok) missingAll[id] = true;
      return { id: id, label: labels[id] || id, value: ok ? String(profile[id].value) : null,
               status: ok ? 'approved' : (profile[id] && profile[id].value ? 'not approved' : 'missing') };
    });
    return { id: f.id, name: f.name, kind: f.kind, url: f.url, step: f.step || '', filledBy: f.filledBy || '',
             note: f.note || '', fields: fields };
  });

  // Facts from the visa emails, offered for approval, never used directly.
  var suggestions = [];
  if (matter) {
    var add = function (id, value, why) {
      if (!value) return;
      var cur = profile[id] && String(profile[id].value || '').trim();
      if (cur === String(value)) return;
      suggestions.push({ id: id, label: labels[id] || id, value: String(value), source: why });
    };
    add('case_reference', matter.key && matter.key !== 'unassigned' ? matter.key : null, 'reference number in the authority emails');
    add('route', matter.route, 'wording of the visa emails');
    add('assignment_start', matter.targetStart || (matter.actuals.arrival && matter.actuals.arrival.date), 'arrival / start date in the emails');
    var arrEmail = matter.actuals.arrival && matter.actuals.arrival.kind !== 'actual' && !matter.actuals.arrival.source ? matter.actuals.arrival.date : null;
    add('flight_arrival_date', arrEmail, 'arrival date in a visa email');
    add('flight_number', matter.flightHint && matter.flightHint.number, 'flight number in a visa email');
    add('assignment_end', matter.targetEnd || (matter.actuals.permit_expiry && matter.actuals.permit_expiry.date), 'permit end date in the emails');
  }
  return {
    country: rules.country, route: route || null, generated: new Date().toISOString(),
    rules: 'Fill only approved values. Leave missing fields blank. Never submit, pay, sign or attest.',
    forms: packetForms,
    missing: Object.keys(missingAll).map(function (id) { return { id: id, label: labels[id] || id }; }),
    suggestions: suggestions
  };
}

/** Parses the profile from rows [[field_id, section, label, value, approved, note], ...]. */
function vtProfileFromRows_(rows) {
  var out = {};
  rows.forEach(function (r) {
    if (!r || !r[0] || r[0] === 'field_id') return;
    out[String(r[0]).trim()] = { value: r[3] === undefined ? '' : r[3], approved: r[4] === undefined ? '' : r[4] };
  });
  return out;
}

/** Header + one row per field, for a new profile sheet or CSV. */
function vtProfileTemplateRows_() {
  var rows = [['field_id', 'section', 'label', 'value', 'approved (yes)', 'note']];
  vtApplicantFields_().forEach(function (f) { rows.push([f.id, f.section, f.label, '', '', '']); });
  return rows;
}


/** True when a profile field has a value and is marked approved. */
function vtProfileApproved_(profile, id) {
  var p = profile && profile[id];
  return !!p && String(p.value === undefined || p.value === null ? '' : p.value).trim() !== '' &&
         /^(y|yes|true|x|✓|approved)$/i.test(String(p.approved || '').trim());
}

/** A profile date (Sheets Date, or text such as 2027-03-01 or 1.3.2027) as YYYY-MM-DD. */
function vtProfileDate_(v) {
  if (v && typeof v.getFullYear === 'function') {
    return v.getFullYear() + '-' + ('0' + (v.getMonth() + 1)).slice(-2) + '-' + ('0' + v.getDate()).slice(-2);
  }
  var t = String(v || '').trim();
  var m = t.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
  var found = vtExtractDates_(t);
  return found.length ? found[0].iso : null;
}

/**
 * Copies the approved travel fields of the linked applicant profile onto the
 * matter, so the planner can count post-arrival deadlines from the flight.
 * Records a news line when the arrival moves (or is confirmed), which the
 * recipient updates pass on. Returns the list of change descriptions.
 */
function vtApplyTravel_(matter, profile, todayIso) {
  var changes = [];
  if (!profile) return changes;
  var val = function (id) { return vtProfileApproved_(profile, id) ? profile[id].value : null; };
  var news = function (title, date, snippet) {
    if (!matter.news) matter.news = [];
    matter.news.push({ at: todayIso, step: 'arrival', date: date, kind: 'status', title: title, snippet: snippet || '', defaulted: false });
    changes.push(title + ': ' + date + (snippet ? ' (' + snippet + ')' : ''));
  };

  var actual = val('actual_arrival_date') ? vtProfileDate_(val('actual_arrival_date')) : null;
  var cur = matter.actuals.arrival;
  if (actual && !(cur && cur.kind === 'actual' && cur.date === actual)) {
    matter.actuals.arrival = { date: actual, kind: 'actual', source: 'profile', snippet: 'Actual arrival confirmed in the applicant profile' };
    news('Arrival confirmed', actual, 'post-arrival deadlines now count from this date');
  }

  var planned = val('flight_arrival_date') ? vtProfileDate_(val('flight_arrival_date')) : null;
  if (planned) {
    var f = { arrival: planned, number: String(val('flight_number') || '').trim(),
              departure: String(val('flight_departure') || '').trim(),
              airport: String(val('flight_arrival_airport') || '').trim(),
              booking: String(val('flight_booking_ref') || '').trim() };
    var old = matter.flight;
    if (old && old.arrival && old.arrival !== planned) {
      if (!matter.flightHistory) matter.flightHistory = [];
      matter.flightHistory.push({ changedOn: todayIso, from: old.arrival, to: planned, number: f.number });
      if (!(matter.actuals.arrival && matter.actuals.arrival.kind === 'actual')) {
        news('Planned arrival changed', planned, 'was ' + old.arrival + '; post-arrival deadlines recalculated');
      }
    } else if (!old || !old.arrival) {
      changes.push('Flight on file: arrival ' + planned + (f.number ? ' (' + f.number + ')' : ''));
    }
    matter.flight = f;
  }
  return changes;
}

/** Confirms the actual arrival date by hand (e.g. the person emailed "landed"). */
function vtConfirmArrival_(matter, iso, todayIso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) throw new Error('Give the arrival date as YYYY-MM-DD.');
  matter.actuals.arrival = { date: iso, kind: 'actual', source: 'manual', snippet: 'Actual arrival confirmed by hand' };
  matter.done.confirm_arrival = true;
  if (!matter.news) matter.news = [];
  matter.news.push({ at: todayIso, step: 'arrival', date: iso, kind: 'status', title: 'Arrival confirmed',
                     snippet: 'post-arrival deadlines now count from this date', defaulted: false });
}

/** Remembers a flight number seen in a visa email (offered as a suggestion only). */
function vtNoteFlight_(matter, res, msg) {
  if (!res.flight) return 0;
  if (matter.flightHint && matter.flightHint.number === res.flight) return 0;
  matter.flightHint = { number: res.flight, messageId: msg.id, threadUrl: msg.threadUrl || '' };
  return 1;
}

// ===== GoogleAdapters.gs =====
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

// ===== Main.gs =====
/**
 * Visa Tracker: the functions you run (pick one in the Apps Script toolbar).
 *
 *   previewPlan     Safe. Scans visa emails and logs the plan and today's
 *                   reminders. Writes nothing to Calendar, sends nothing.
 *   runAll          Scan + calendar sync (respects DRY_RUN).
 *   sendDigest      Daily reminder email (needs DRY_RUN false, SEND_DIGEST true).
 *   installTriggers Hourly scan + daily digest, once you are happy.
 *   removeTriggers  Stops all automatic runs.
 *   exampleStartMatter  Optional: give a matter a start date and route so
 *                   the full backward plan appears (edit it first).
 *   resetTracker    Forgets what the script learned (calendar is untouched).
 *   sendRecipientUpdates  Updates to the approved addresses in a linked
 *                   applicant profile (needs SEND_RECIPIENT_UPDATES true).
 *   linkProfile     Connects a matter to an applicant profile. Its approved
 *                   flight fields then drive the post-arrival deadlines.
 *   confirmArrival  Confirms the actual arrival date (or fill
 *                   actual_arrival_date in the profile).
 *   exampleCreateProfile / exampleBuildPacket  Applicant profile and form
 *                   packets for Claude in Chrome (see FormsAndProfile.gs).
 */

function runAll() {
  scanEmail();
  syncCalendar();
}

function previewPlan() {
  scanEmail();
  var today = vtToIso_(new Date());
  vtForEachMatter_(function (rules, m) {
    var plan = vtBuildPlan_(rules, m);
    console.log('=== ' + rules.country + (vtRulesApproved_(rules) ? '' : ' [DRAFT RULES: preview only]') + ' / ' + m.key + ' (route: ' + (m.route || 'unknown') +
                ', start: ' + (m.targetStart || 'unknown') + ') ===');
    plan.forEach(function (it) {
      console.log(it.due + '  ' + (it.status === 'done' ? '[done] ' : '') + (it.critical ? 'CRITICAL: ' : '') + it.title +
                  '  <' + it.difficulty + ', ' + it.source + (it.defaulted ? ', date not found' : '') + '>' +
                  (it.basis ? '  [' + it.basis + ']' : ''));
    });
    var lines = vtDigestLines_(rules, m, plan, today);
    console.log('Reminders for today:\n' + (lines.length ? lines.join('\n') : '(none)'));
  });
}

/** Reads new visa emails and updates the matters. Writes only script storage. */
function scanEmail() {
  var idx = vtLoadIndex_();
  var now = Date.now();
  CONFIG.ENABLED_COUNTRIES.forEach(function (country) {
    var rules = vtCountryRules_(country);
    var since = idx.lastScan[country] || (now - CONFIG.FIRST_SCAN_LOOKBACK_DAYS * 86400000);
    var msgs = vtGmailFetch_(rules, since);
    var touched = {};
    msgs.forEach(function (msg) {
      var res = vtClassify_(rules, msg);
      if (!res.relevant || (!res.findings.length && !res.route && !res.flight)) return;
      var m = vtMatterFor_(idx, country, res.ref, msg.threadUrl);
      var n = vtApplyFindings_(m, res.findings, msg);
      if (n) vtRecordNews_(m, res.findings, msg);
      n += vtNoteFlight_(m, res, msg);
      if (res.route && !m.route) { m.route = res.route; n++; }
      console.log('[' + country + '/' + m.key + '] "' + msg.subject + '" (' + msg.dateIso + '): ' +
                  res.findings.map(function (f) { return f.step + '=' + f.date + (f.defaulted ? '?' : ''); }).join(', ') +
                  (n ? '' : ' (no change)'));
      vtSaveMatter_(m, idx);
      touched[m.key] = true;
    });
    idx.lastScan[country] = now;
    console.log(country + ': ' + msgs.length + ' visa email(s) read, ' + Object.keys(touched).length + ' matter(s) updated.');
  });
  vtSaveIndex_(idx);
}

/** Puts the plan on the "Visa Tracker" calendar (or logs it in DRY_RUN). */
function syncCalendar() {
  var cal = CONFIG.DRY_RUN ? null : vtGetCalendar_();
  var today = vtToIso_(new Date());
  var idx = vtLoadIndex_();
  vtForEachMatter_(function (rules, m) {
    if (!vtRulesApproved_(rules)) { console.log('Skipping ' + rules.country + ': its rule set is a DRAFT. Review and approve it first (research/approve-rules).'); return; }
    if (cal) vtReadDoneMarks_(cal, m);
    vtBuildPlan_(rules, m).forEach(function (it) {
      vtCalendarEntries_(rules, m, it).forEach(function (entry) {
        if (entry.kind === 'start' && entry.date < today && !m.events[entry.key]) return;
        if (!cal) {
          if (it.status === 'open') console.log('[DRY RUN] would place: ' + entry.date + '  ' + entry.title +
                                                '  reminders(min before): ' + entry.popupMinutes.join(','));
          return;
        }
        var log = vtUpsertEntry_(cal, m, entry, it.status);
        if (log) console.log(log);
      });
    });
    vtSaveMatter_(m, idx);
  });
  vtSaveIndex_(idx);
}

/** Sends one email listing what needs attention today. */
function sendDigest() {
  var today = vtToIso_(new Date());
  var live = !CONFIG.DRY_RUN && CONFIG.SEND_DIGEST;
  var lines = [], touched = [];
  vtForEachMatter_(function (rules, m) {
    if (!vtRulesApproved_(rules)) return; // draft rule sets never trigger reminders
    lines = lines.concat(vtDigestLines_(rules, m, vtBuildPlan_(rules, m), today, live));
    touched.push(m);
  });
  var urgent = vtDigestUrgent_(lines);
  if (!lines.length) { console.log('Nothing due today.'); return; }
  var body = 'Immigration deadlines needing attention (' + today + '):\n\n' + lines.join('\n') +
             '\n\nReminders get more frequent as a deadline nears and stop once the item is done.' +
             ' CRITICAL items (after-arrival registration and the like) go daily from a week out and repeat every day while overdue.' +
             '\nDates marked "from email" were read automatically: verify against the email.';
  if (CONFIG.DRY_RUN || !CONFIG.SEND_DIGEST) {
    console.log('[DRY RUN] digest NOT sent. It would say:\n' + body);
    return;
  }
  // The subject deliberately avoids the word "visa" so the digest can never be
  // forwarded back into, or read by, the tracker.
  MailApp.sendEmail(vtDigestRecipient_(), (urgent ? 'URGENT: ' : '') + 'Immigration deadlines: ' + lines.length + ' item(s) for ' + today, body);
  var idx = vtLoadIndex_();
  touched.forEach(function (m) { vtSaveMatter_(m, idx); });
  vtSaveIndex_(idx);
}

/** Sends each approved recipient in a matter's applicant profile the
 *  updates they asked for. Runs with the daily digest. */
function sendRecipientUpdates() {
  var today = vtToIso_(new Date());
  var live = !CONFIG.DRY_RUN && CONFIG.SEND_RECIPIENT_UPDATES;
  var idx = vtLoadIndex_();
  vtForEachMatter_(function (rules, m) {
    if (!m.profile || !vtRulesApproved_(rules)) return;
    var profile = vtProfileFor_(m);
    if (!profile) { console.log('Profile "' + m.profile + '" not found for ' + m.key); return; }
    var plan = vtBuildPlan_(rules, m);
    vtContactsFromProfile_(profile).forEach(function (c) {
      var u = vtContactUpdate_(rules, m, plan, today, c);
      if (!u) return;
      if (!live) { console.log('[PREVIEW] update NOT sent to ' + u.to + ':\n' + u.subject + '\n' + u.body); return; }
      MailApp.sendEmail(u.to, u.subject, u.body);
      console.log('Update sent to ' + u.to);
    });
    if (live) { m.news = []; vtSaveMatter_(m, idx); }
  });
  vtSaveIndex_(idx);
}

/** Connects a matter to an applicant profile (for forms and recipient updates). */
function linkProfile(country, matterKey, profileName) {
  if (!vtProps_().getProperty('vt:profile:' + profileName)) throw new Error('No profile "' + profileName + '".');
  var idx = vtLoadIndex_();
  var m = vtLoadMatter_(country, matterKey);
  if (!m) throw new Error('No matter ' + country + '/' + matterKey);
  m.profile = profileName;
  vtSaveMatter_(m, idx);
  vtSaveIndex_(idx);
  console.log('Linked ' + country + '/' + matterKey + ' to profile "' + profileName + '".');
}


/** Optional: give a matter its first work day and route. Edit, then run. */
function exampleStartMatter() {
  startMatter('Switzerland', 'unassigned', '2027-06-01', 'L_permit', '2028-05-31');
}

function startMatter(country, key, targetStartIso, route, targetEndIso) {
  var rules = vtCountryRules_(country);
  if (route && !rules.routes[route]) throw new Error('Unknown route "' + route + '". Options: ' + Object.keys(rules.routes).join(', '));
  var idx = vtLoadIndex_();
  var m = vtLoadMatter_(country, key) || vtNewMatter_(key, country);
  if (!m.created) m.created = new Date().toISOString();
  if (targetStartIso) m.targetStart = targetStartIso;
  if (targetEndIso) m.targetEnd = targetEndIso;
  if (route) m.route = route;
  vtSaveMatter_(m, idx);
  vtSaveIndex_(idx);
  console.log('Saved ' + country + '/' + key + '. Run previewPlan to see the timeline.');
}

function markDone(country, key, itemId) {
  var idx = vtLoadIndex_();
  var m = vtLoadMatter_(country, key);
  if (!m) throw new Error('No matter ' + country + '/' + key);
  m.done[itemId] = true;
  vtSaveMatter_(m, idx);
  vtSaveIndex_(idx);
}

/** Confirms the actual arrival date (post-arrival deadlines then count from it).
 *  Alternative: fill actual_arrival_date in the applicant profile. */
function exampleConfirmArrival() {
  confirmArrival('Switzerland', 'unassigned', '2027-06-01');
}

function confirmArrival(country, key, arrivalIso) {
  var idx = vtLoadIndex_();
  var m = vtLoadMatter_(country, key);
  if (!m) throw new Error('No matter ' + country + '/' + key);
  vtConfirmArrival_(m, arrivalIso, vtToIso_(new Date()));
  vtSaveMatter_(m, idx);
  vtSaveIndex_(idx);
  console.log('Arrival confirmed for ' + country + '/' + key + ': ' + arrivalIso + '. Run syncCalendar to move the post-arrival deadlines.');
}

function installTriggers() {
  removeTriggers();
  ScriptApp.newTrigger('runAll').timeBased().everyHours(CONFIG.SCAN_EVERY_HOURS).create();
  ScriptApp.newTrigger('sendDigest').timeBased().everyDays(1).atHour(CONFIG.DIGEST_HOUR).create();
  ScriptApp.newTrigger('sendRecipientUpdates').timeBased().everyDays(1).atHour(CONFIG.DIGEST_HOUR).create();
  console.log('Installed: runAll every ' + CONFIG.SCAN_EVERY_HOURS + 'h, sendDigest daily at ' + CONFIG.DIGEST_HOUR + ':00.');
}

function removeTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
}

function resetTracker() {
  vtProps_().getKeys().forEach(function (k) { if (k.indexOf('vt:') === 0) vtProps_().deleteProperty(k); });
  console.log('Tracker memory cleared. Calendar events were not touched.');
}

function vtForEachMatter_(fn) {
  var idx = vtLoadIndex_();
  idx.matters.forEach(function (id) {
    var i = id.indexOf(':');
    var country = id.slice(0, i), key = id.slice(i + 1);
    if (CONFIG.ENABLED_COUNTRIES.indexOf(country) === -1) return;
    var m = vtLoadMatter_(country, key);
    if (!m) return;
    // Flight / arrival from the linked applicant profile drives post-arrival deadlines.
    if (m.profile) {
      var changes = vtApplyTravel_(m, vtProfileFor_(m), vtToIso_(new Date()));
      if (changes.length) { console.log('[' + country + '/' + key + '] ' + changes.join('; ')); vtSaveMatter_(m, idx); vtSaveIndex_(idx); }
    }
    fn(vtCountryRules_(country), m);
  });
}

function vtProfileFor_(m) {
  var sh = m.profile && vtProfileSheet_(m.profile);
  return sh ? vtProfileFromRows_(sh.getDataRange().getValues()) : null;
}

// ===== FormsAndProfile.gs =====
/**
 * Visa Tracker (Google): applicant profiles and form-fill packets.
 *
 * A profile is a Google Sheet in the tracker account's Drive, one per
 * applicant, with a row per field: value + "approved (yes)". Fill it in only
 * when a real matter starts. A packet is written as a new tab in that sheet;
 * Claude in Chrome reads it to fill online forms (never submitting).
 */

function exampleCreateProfile() { createApplicantProfile('Applicant 1'); }
function exampleBuildPacket() { buildFormPacket('Switzerland', 'unassigned', 'Applicant 1', 'sem_d_visa'); }

/** The profile sheet for a name. Stored as a spreadsheet id (own file, tab
 *  "Profile") or as {ss, sheet} (a tab in the Visa Tracker spreadsheet). */
function vtProfileSheet_(name) {
  var raw = vtProps_().getProperty('vt:profile:' + name);
  if (!raw) return null;
  if (raw.charAt(0) === '{') { var r = JSON.parse(raw); return SpreadsheetApp.openById(r.ss).getSheetByName(r.sheet); }
  return SpreadsheetApp.openById(raw).getSheetByName('Profile');
}

/** Creates the profile as a tab in the given spreadsheet (sidebar version). */
function vtCreateProfileTab_(ss, name) {
  var tabName = ('Applicant: ' + name).slice(0, 90);
  var sh = ss.getSheetByName(tabName);
  if (!sh) {
    sh = ss.insertSheet(tabName);
    var rows = vtProfileTemplateRows_();
    sh.getRange(1, 1, rows.length, rows[0].length).setValues(rows);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, rows[0].length).setFontWeight('bold');
    sh.autoResizeColumns(1, 3);
    sh.setColumnWidth(4, 320);
  }
  vtProps_().setProperty('vt:profile:' + name, JSON.stringify({ ss: ss.getId(), sheet: tabName }));
  return sh;
}

/** Writes values into a profile sheet and marks them approved. */
function vtSetProfileValues_(sh, values) {
  var data = sh.getDataRange().getValues();
  Object.keys(values).forEach(function (id) {
    for (var i = 1; i < data.length; i++) {
      if (data[i][0] === id) {
        var v = values[id] === null || values[id] === undefined ? '' : String(values[id]);
        sh.getRange(i + 1, 4, 1, 2).setValues([[v, v ? 'yes' : '']]);
        return;
      }
    }
  });
}

function createApplicantProfile(name) {
  var key = 'vt:profile:' + name;
  if (vtProps_().getProperty(key)) throw new Error('Profile "' + name + '" already exists.');
  var ss = SpreadsheetApp.create('Visa Tracker: applicant profile: ' + name);
  var sh = ss.getSheets()[0].setName('Profile');
  var rows = vtProfileTemplateRows_();
  sh.getRange(1, 1, rows.length, rows[0].length).setValues(rows);
  sh.setFrozenRows(1);
  sh.getRange(1, 1, 1, rows[0].length).setFontWeight('bold');
  sh.autoResizeColumns(1, 3);
  sh.setColumnWidth(4, 320);
  vtProps_().setProperty(key, ss.getId());
  console.log('Created ' + ss.getUrl() + '\nFill in "value" and put "yes" in "approved" for each confirmed field.');
  return ss.getUrl();
}

/** Builds a packet for one form (or all forms when formId is omitted). */
function buildFormPacket(country, matterKey, profileName, formId) {
  var rules = vtCountryRules_(country);
  if (!vtRulesApproved_(rules)) throw new Error(country + ' rules are a DRAFT; approve them before filling forms.');
  var sh = vtProfileSheet_(profileName);
  if (!sh) throw new Error('No profile "' + profileName + '". Run createApplicantProfile first.');
  var ss = sh.getParent();
  var profile = vtProfileFromRows_(sh.getDataRange().getValues());
  var matter = vtLoadMatter_(country, matterKey);
  var route = (profile.route && profile.route.value) || (matter && matter.route) || null;
  var packet = vtFormPacket_(rules, route, profile, matter, formId);

  var tab = ss.insertSheet('Packet ' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HHmm'));
  var out = [['VISA TRACKER FORM PACKET', JSON.stringify(packet)], ['', ''],
             ['Form', 'Field', 'Value to enter', 'Status']];
  packet.forms.forEach(function (f) {
    out.push([f.name + ' (' + f.kind + ')', f.url, '', '']);
    f.fields.forEach(function (x) { out.push(['', x.label, x.value || '', x.status]); });
  });
  if (packet.suggestions.length) {
    out.push(['', '', '', '']);
    out.push(['Suggested from visa emails (copy into Profile and approve to use)', '', '', '']);
    packet.suggestions.forEach(function (x) { out.push(['', x.label, x.value, x.source]); });
  }
  out = out.map(function (r) { while (r.length < 4) r.push(''); return r.slice(0, 4); });
  out[0] = ['VISA TRACKER FORM PACKET', JSON.stringify(packet), '', ''];
  tab.getRange(1, 1, out.length, 4).setValues(out);
  console.log('Packet written to tab "' + tab.getName() + '" in ' + ss.getUrl());
  console.log(packet.missing.length ? 'Still missing or unapproved (' + packet.missing.length + '): ' +
              packet.missing.map(function (m) { return m.label; }).join('; ') : 'All fields approved.');
  return ss.getUrl();
}

// ===== Ui.gs =====
/**
 * Visa Tracker: the sidebar in the Visa Tracker spreadsheet.
 *
 * Nobody edits code or runs functions. Open the spreadsheet, choose
 * Visa Tracker > Open, click Start. The tracker sets itself up in preview
 * mode, then asks for the visa country, then the applicant. Nothing goes on
 * the calendar and no email is sent until someone clicks "Go live".
 */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Visa Tracker').addItem('Open panel', 'vtShowSidebar').addToUi();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var ready = false;
  try { ready = !!vtSettings_().setupDone && vtSettings_().sheetId === ss.getId(); } catch (e) { /* not yet allowed */ }
  try { vtBuildWelcome_(ss); } catch (e) { /* view-only, or a template preview */ }
  if (ready) {
    try { vtShowSidebar(); return; } catch (e) { /* fall through to the hint */ }
  }
  var w = ss.getSheetByName(VT_WELCOME);
  if (w) ss.setActiveSheet(w);
  ss.toast('Click "Visa Tracker" in the menu bar at the top, then "Open panel". Or click the blue button on this page.',
           'Start here', 30);
}

var VT_WELCOME = 'Start here';

/** The first tab: what this file is, an arrow up to the menu, and a button
 *  that opens the panel. Built once; copies carry it with them. */
function vtBuildWelcome_(ss) {
  if (ss.getSheetByName(VT_WELCOME)) return;
  var sh = ss.insertSheet(VT_WELCOME, 0);
  var rows = [
    ['⬆  Click  "Visa Tracker"  in the menu bar at the very top (right of "Help"), then  "Open panel".  Or use the blue button below.'],
    [''],
    ['Visa Tracker'],
    ['Keeps track of work-visa deadlines. It reads only the emails in your Gmail that have "Visa" in the subject line, puts the deadlines on a calendar, and reminds you, more often as each deadline gets close. Nothing goes on your calendar and no email is sent until you click "Go live".'],
    [''],
    ['1.  Opened this from a link? If you see "Make a copy" or "Use template" at the top, click it first. You get your own private copy.'],
    ['2.  Click the blue button below. The panel opens on the right side of the screen.'],
    ['3.  The first time, Google asks for permission: click Continue, choose your Google account, then on "Google hasn\'t verified this app" click Advanced, then "Go to Visa Tracker", then Allow. Then click the blue button again.'],
    ['4.  In the panel: click Start, pick the visa country, click Add applicant, and when the timeline looks right, click Go live.'],
    [''], [''], [''], [''],
    ['Your applicants\' details are kept in tabs in this spreadsheet. Only you can see them unless you share this file.']
  ];
  sh.getRange(1, 1, rows.length, 1).setValues(rows).setWrap(true).setVerticalAlignment('middle');
  sh.setColumnWidth(1, 760);
  sh.setHiddenGridlines(true);
  sh.getRange('A1').setFontSize(14).setFontWeight('bold').setBackground('#fff4c2').setFontColor('#5c3d00');
  sh.setRowHeight(1, 54);
  sh.getRange('A3').setFontSize(24).setFontWeight('bold');
  sh.getRange('A4').setFontSize(12).setFontColor('#3c4043');
  sh.setRowHeight(4, 64);
  sh.getRange('A6:A9').setFontSize(13);
  [6, 7, 8, 9].forEach(function (r) { sh.setRowHeight(r, 44); });
  sh.setRowHeight(8, 60);
  sh.getRange('A14').setFontSize(10).setFontColor('#5f6368');
  var img = sh.insertImage(Utilities.newBlob(Utilities.base64Decode(VT_BUTTON_PNG), 'image/png', 'open.png'), 1, 11);
  img.assignScript('vtShowSidebar');
  var first = ss.getSheetByName('Sheet1');
  if (first && first.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(first);
  ss.setActiveSheet(sh);
}

var VT_BUTTON_PNG = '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';

function vtShowSidebar() {
  SpreadsheetApp.getUi().showSidebar(HtmlService.createHtmlOutput(VT_SIDEBAR_HTML).setTitle('Visa Tracker'));
}

function vtSettings_() {
  var raw = vtProps_().getProperty('vt:settings');
  return raw ? JSON.parse(raw) : {};
}

function vtSaveSettings_(patch) {
  var st = vtSettings_();
  Object.keys(patch).forEach(function (k) { st[k] = patch[k]; });
  vtProps_().setProperty('vt:settings', JSON.stringify(st));
  vtApplySettings_();
  return st;
}

/**
 * A copy made with "Make a copy" may carry the original's script storage.
 * If this spreadsheet is not the one the tracker was set up in, start clean,
 * so nobody inherits another person's matters or settings.
 */
function vtFreshCopyCheck_() {
  var st = vtSettings_();
  var here = SpreadsheetApp.getActiveSpreadsheet().getId();
  if (st.sheetId && st.sheetId !== here) {
    vtProps_().getKeys().forEach(function (k) { if (k.indexOf('vt:') === 0) vtProps_().deleteProperty(k); });
    vtApplySettings_();
  }
}

/** Everything the sidebar shows. */
function vtUiState() {
  vtFreshCopyCheck_();
  var st = vtSettings_();
  var today = vtToIso_(new Date());
  var country = (st.ENABLED_COUNTRIES || [])[0] || '';
  var out = {
    setupDone: !!st.setupDone, live: st.DRY_RUN === false, paused: !!st.paused,
    country: country, me: Session.getEffectiveUser().getEmail(),
    countries: vtAvailableCountries_().map(function (n) {
      var r = vtCountryRules_(n);
      return { name: n, approved: vtRulesApproved_(r),
               routes: Object.keys(r.routes).map(function (id) { return { id: id, label: r.routes[id] }; }) };
    }),
    matters: []
  };
  if (!country) return out;
  var rules = vtCountryRules_(country);
  out.approved = vtRulesApproved_(rules);
  vtForEachMatter_(function (r, m) {
    if (m.country !== country) return;
    var plan = vtBuildPlan_(r, m);
    var info = vtArrivalInfo_(m);
    out.matters.push({
      key: m.key, applicant: m.applicant || m.key, route: m.route, start: m.targetStart, end: m.targetEnd,
      refs: m.refs || [], flight: m.flight || null, arrival: info,
      emails: m.contactEmails || [],
      reminders: vtDigestLines_(r, m, plan, today).map(function (l) { return l.split('\n')[0].replace(/^- \[[^\]]+\] /, ''); }),
      items: plan.filter(function (it) { return it.status === 'open'; }).slice(0, 40).map(function (it) {
        return { id: it.id, title: it.title, due: it.due, critical: !!it.critical, basis: it.basis || '', source: it.source };
      })
    });
  });
  return out;
}

/** Start: one click sets everything up, in preview mode. */
function vtUiStart() {
  vtFreshCopyCheck_();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var nm = ss.getName().replace(/^Copy of /, '').replace(/\s*\(.*make a copy.*\)\s*$/i, '');
  if (nm !== ss.getName()) ss.rename(nm);
  vtSaveSettings_({ setupDone: true, sheetId: SpreadsheetApp.getActiveSpreadsheet().getId(), DRY_RUN: true, SEND_DIGEST: true, SEND_RECIPIENT_UPDATES: true,
                    ENABLED_COUNTRIES: vtSettings_().ENABLED_COUNTRIES || [] });
  installTriggers();
  return vtUiState();
}

function vtUiSetCountry(name) {
  if (vtAvailableCountries_().indexOf(name) === -1) throw new Error('No rule set for ' + name + ' yet.');
  vtSaveSettings_({ ENABLED_COUNTRIES: [name] });
  return vtUiState();
}

/**
 * Saves an applicant (new or edited). f = { applicant, reference, route,
 * start, end, flightNumber, flightArrival, actualArrival, emails: [..] }.
 * What is typed here counts as approved; the applicant tab holds the rest.
 */
function vtUiSaveApplicant(f) {
  var country = (vtSettings_().ENABLED_COUNTRIES || [])[0];
  if (!country) throw new Error('Choose the visa country first.');
  var name = String(f.applicant || '').trim();
  if (!name) throw new Error('Enter the applicant\'s name.');
  var iso = function (v) { v = String(v || '').trim(); if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Error('Dates as YYYY-MM-DD.'); return v || null; };
  var emails = (f.emails || []).map(function (e) { return String(e || '').trim(); }).filter(Boolean);
  emails.forEach(function (e) { if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) throw new Error('Not an email address: ' + e); });

  var idx = vtLoadIndex_();
  var m = vtLoadMatter_(country, name) || vtNewMatter_(name, country);
  if (!m.created) m.created = new Date().toISOString();
  m.manual = true; m.applicant = name;
  if (f.route) m.route = f.route;
  m.targetStart = iso(f.start) || m.targetStart;
  m.targetEnd = iso(f.end) || m.targetEnd;
  var ref = String(f.reference || '').trim();
  if (ref && m.refs.indexOf(ref) === -1) m.refs.push(ref);
  m.contactEmails = emails;

  var sh = vtCreateProfileTab_(SpreadsheetApp.getActiveSpreadsheet(), name);
  var vals = { route: m.route || '', case_reference: ref, assignment_start: m.targetStart || '', assignment_end: m.targetEnd || '',
               flight_number: f.flightNumber || '', flight_arrival_date: iso(f.flightArrival) || '',
               actual_arrival_date: iso(f.actualArrival) || '' };
  for (var i = 1; i <= 3; i++) vals['contact_' + i + '_email'] = emails[i - 1] || '';
  vtSetProfileValues_(sh, vals);
  m.profile = name;
  vtApplyTravel_(m, vtProfileFor_(m), vtToIso_(new Date()));
  vtSaveMatter_(m, idx);
  vtSaveIndex_(idx);
  return vtUiState();
}

/** Reads the visa emails now and returns the refreshed state. */
function vtUiRefresh() {
  scanEmail();
  return vtUiState();
}

/** Go live: calendar entries and the morning email start. */
function vtUiGoLive() {
  var country = (vtSettings_().ENABLED_COUNTRIES || [])[0];
  if (!country) throw new Error('Choose the visa country first.');
  if (!vtRulesApproved_(vtCountryRules_(country))) throw new Error(country + '\'s steps are waiting for counsel\'s approval.');
  vtSaveSettings_({ DRY_RUN: false, paused: false });
  installTriggers();
  runAll();
  return vtUiState();
}

function vtUiPause(pause) {
  vtSaveSettings_({ paused: !!pause });
  if (pause) removeTriggers(); else installTriggers();
  return vtUiState();
}

function vtUiMarkDone(key, itemId) {
  markDone((vtSettings_().ENABLED_COUNTRIES || [])[0], key, itemId);
  if (CONFIG.DRY_RUN === false) syncCalendar();
  return vtUiState();
}

function vtUiConfirmArrival(key, iso) {
  confirmArrival((vtSettings_().ENABLED_COUNTRIES || [])[0], key, iso);
  if (CONFIG.DRY_RUN === false) syncCalendar();
  return vtUiState();
}

var VT_SIDEBAR_HTML = [
'<!DOCTYPE html><html><head><base target="_top"><style>',
'body{font:13px/1.45 Arial,sans-serif;color:#202124;margin:12px}',
'h2{font-size:15px;margin:14px 0 6px} .muted{color:#5f6368} .box{border:1px solid #dadce0;border-radius:8px;padding:10px;margin:8px 0}',
'button{background:#1a73e8;color:#fff;border:0;border-radius:4px;padding:7px 12px;cursor:pointer;margin:4px 4px 4px 0}',
'button.sec{background:#fff;color:#1a73e8;border:1px solid #dadce0} button.small{padding:3px 8px;font-size:12px}',
'label{display:block;margin-top:6px;font-size:12px;color:#5f6368} input,select{width:100%;box-sizing:border-box;padding:5px;border:1px solid #dadce0;border-radius:4px}',
'.crit{color:#b3261e;font-weight:bold} .badge{display:inline-block;padding:1px 6px;border-radius:10px;font-size:11px;font-weight:bold}',
'.prev{background:#fef7e0;color:#8a5a00} .live{background:#e6f4ea;color:#137333} .item{padding:5px 0;border-bottom:1px solid #f1f3f4}',
'#msg{margin:8px 0;color:#b3261e} #busy{display:none;color:#5f6368}',
'</style></head><body>',
'<div id="busy">Working...</div><div id="msg"></div><div id="app">Loading...</div>',
'<script>',
'var S=null;',
'function esc(s){return String(s==null?"":s).replace(/[&<>"]/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;","\\"":"&quot;"}[c];});}',
'function call(fn){var a=[].slice.call(arguments,1);document.getElementById("busy").style.display="block";document.getElementById("msg").textContent="";',
'  var r=google.script.run.withSuccessHandler(function(s){document.getElementById("busy").style.display="none";S=s;draw();})',
'   .withFailureHandler(function(e){document.getElementById("busy").style.display="none";document.getElementById("msg").textContent=e.message||e;});',
'  r[fn].apply(r,a);}',
'function v(id){var e=document.getElementById(id);return e?e.value:"";}',
'function draw(){var h="";',
' if(!S.setupDone){h+="<h2>Welcome</h2><p>Click Start. The tracker sets itself up: it reads only emails with <b>Visa</b> in the subject, and nothing goes on your calendar or out by email until you click Go live.</p><button onclick=\\"call(\'vtUiStart\')\\">Start</button>";}',
' else if(!S.country){h+="<h2>Which country is the visa for?</h2><p class=muted>Set up. Waiting for your visa country.</p><select id=c>";',
'  S.countries.forEach(function(c){h+="<option>"+esc(c.name)+"</option>";});',
'  h+="</select><button onclick=\\"call(\'vtUiSetCountry\',v(\'c\'))\\">Continue</button><p class=muted>Country not listed? Ask Claude to research it; it is added after counsel approves the steps.</p>";}',
' else{var c=S.countries.filter(function(x){return x.name==S.country;})[0]||{routes:[]};',
'  h+="<div>"+esc(S.country)+" &nbsp;<span class=\\"badge "+(S.live?"live\\">LIVE":"prev\\">PREVIEW")+"</span>"+(S.paused?" <span class=badge>PAUSED</span>":"")+"</div>";',
'  if(!S.approved)h+="<p class=crit>The steps for "+esc(S.country)+" are waiting for counsel\'s approval. Preview only.</p>";',
'  S.matters.forEach(function(m,mi){h+="<div class=box><b>"+esc(m.applicant)+"</b>"+(m.refs.length?" <span class=muted>"+esc(m.refs.join(", "))+"</span>":"");',
'   if(m.arrival)h+="<div class=muted>Arrival: "+esc(m.arrival.date)+(m.arrival.confirmed?" (confirmed)":" (planned)")+"</div>";',
'   h+="<h2>Today</h2>"+(m.reminders.length?m.reminders.map(function(r){return "<div class=item"+(/CRITICAL/.test(r)?" style=\'color:#b3261e\'":"")+">"+esc(r)+"</div>";}).join(""):"<div class=muted>Nothing needs attention today.</div>");',
'   h+="<h2>Open items</h2>";m.items.forEach(function(it,ii){h+="<div class=item>"+esc(it.due)+" "+(it.critical?"<span class=crit>CRITICAL</span> ":"")+esc(it.title)+(it.basis?"<div class=muted>"+esc(it.basis)+"</div>":"")+(it.id=="confirm_arrival"?"":"<br><button class=\\"sec small\\" onclick=\\"call(\'vtUiMarkDone\',S.matters["+mi+"].key,S.matters["+mi+"].items["+ii+"].id)\\">Done</button>")+"</div>";});',
'   h+="<h2>Landed?</h2><input id=\\"aa_"+mi+"\\" type=date><button class=sec onclick=\\"call(\'vtUiConfirmArrival\',S.matters["+mi+"].key,v(\'aa_"+mi+"\'))\\">Confirm actual arrival</button>";',
'   h+="<button class=sec onclick=\\"edit("+mi+")\\">Edit applicant, dates or flight</button></div>";});',
'  h+="<div id=form></div>";',
'  if(!S.matters.length){h+="<p class=muted>Add the applicant to see the full timeline. You can also just wait: the plan builds itself from the visa emails.</p>";}',
'  h+="<button onclick=\\"edit(null)\\">Add applicant</button><button class=sec onclick=\\"call(\'vtUiRefresh\')\\">Check emails now</button>";',
'  if(!S.live)h+="<h2>Ready?</h2><p class=muted>Go live puts the dates on a Visa Tracker calendar and emails "+esc(S.me)+" each morning when something needs attention.</p><button onclick=\\"call(\'vtUiGoLive\')\\">Go live</button>";',
'  else h+="<p><button class=sec onclick=\\"call(\'vtUiPause\',"+(!S.paused)+")\\">"+(S.paused?"Resume":"Pause")+" reminders</button></p>";',
' }',
' document.getElementById("app").innerHTML=h;}',
'function edit(mi){var key=mi===null?null:S.matters[mi].key;var m=mi===null?{emails:[],flight:null}:S.matters[mi];',
' var c=S.countries.filter(function(x){return x.name==S.country;})[0]||{routes:[]};',
' var f=function(id,lab,val,t){return "<label>"+lab+"</label><input id="+id+" type="+(t||"text")+" value=\\""+esc(val||"")+"\\">";};',
' var h="<div class=box><h2>"+(key?"Edit ":"New ")+"applicant</h2>"+f("ap","Applicant name",m.applicant)+f("rf","Authority reference (if known)",(m.refs||[])[0]);',
' if(key)h=h.replace("id=ap ","id=ap readonly ");',
' h+="<label>Permit route (if known)</label><select id=rt><option value=\\"\\">Not sure yet</option>"+c.routes.map(function(r){return "<option value=\\""+esc(r.id)+"\\""+(m.route==r.id?" selected":"")+">"+esc(r.label)+"</option>";}).join("")+"</select>";',
' h+=f("st","First work day",m.start,"date")+f("en","Assignment end",m.end,"date")+f("fn","Flight number",m.flight&&m.flight.number)+f("fa","Flight arrival date",m.flight&&m.flight.arrival,"date");',
' h+="<label>Send updates to (email addresses, e.g. HR at the employer)</label>"+[0,1,2].map(function(i){return "<input id=e"+i+" type=email value=\\""+esc(m.emails[i]||"")+"\\" style=\\"margin-top:4px\\">";}).join("");',
' h+="<button onclick=\\"save()\\">Save</button><button class=sec onclick=\\"draw()\\">Cancel</button></div>";',
' document.getElementById("form").innerHTML=h;document.getElementById("ap").focus();}',
'function save(){call("vtUiSaveApplicant",{applicant:v("ap"),reference:v("rf"),route:v("rt"),start:v("st"),end:v("en"),flightNumber:v("fn"),flightArrival:v("fa"),emails:[v("e0"),v("e1"),v("e2")]});}',
'google.script.run.withSuccessHandler(function(s){S=s;draw();}).withFailureHandler(function(e){document.getElementById("app").textContent=e.message||e;}).vtUiState();',
'</script></body></html>'
].join('\n');
