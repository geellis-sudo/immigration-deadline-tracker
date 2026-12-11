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
