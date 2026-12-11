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
