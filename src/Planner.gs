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
