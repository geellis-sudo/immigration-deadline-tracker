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
