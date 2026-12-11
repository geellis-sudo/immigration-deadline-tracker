// Calendar output: a subscribable feed (one link, updates itself when dates
// move) and single-event invites/cancellations for critical items.
const PROD = '-//Immigration Deadline Tracker//EN';

const esc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const d8 = (iso) => iso.replace(/-/g, '');
const stamp = (now) => now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
function fold(line) {
  const out = []; let s = line;
  while (Buffer.byteLength(s) > 74) { let n = 74; while (Buffer.byteLength(s.slice(0, n)) > 74) n--; out.push(s.slice(0, n)); s = ' ' + s.slice(n); }
  out.push(s); return out.join('\r\n');
}
const join = (lines) => lines.map(fold).join('\r\n') + '\r\n';

function nextDay(iso) { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); }

/** One all-day VEVENT. alarmsDays = days before (fires 9:00 the day before = -PT15H style offsets). */
function vevent(o, now) {
  const L = ['BEGIN:VEVENT', 'UID:' + o.uid, 'DTSTAMP:' + stamp(now), 'SEQUENCE:' + (o.seq || 0),
    'DTSTART;VALUE=DATE:' + d8(o.date), 'DTEND;VALUE=DATE:' + d8(nextDay(o.date)),
    'SUMMARY:' + esc(o.title), 'DESCRIPTION:' + esc(o.description), 'TRANSP:TRANSPARENT'];
  if (o.status) L.push('STATUS:' + o.status);
  if (o.organizer) L.push('ORGANIZER;CN=' + esc(o.organizerName || 'Deadline Tracker') + ':mailto:' + o.organizer);
  if (o.attendee) L.push('ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=FALSE:mailto:' + o.attendee);
  (o.alarmsDays || []).forEach(d => {
    L.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + esc(o.title), 'TRIGGER:-PT' + Math.max(1, d * 24 - 9) + 'H', 'END:VALARM');
  });
  L.push('END:VEVENT');
  return L;
}

function feed(name, events, now) {
  return join(['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:' + PROD, 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'X-WR-CALNAME:' + esc(name), 'REFRESH-INTERVAL;VALUE=DURATION:PT6H', 'X-PUBLISHED-TTL:PT6H']
    .concat(...events.map(e => vevent(e, now)), ['END:VCALENDAR']));
}

function invite(method, ev, now) {
  return join(['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:' + PROD, 'METHOD:' + method]
    .concat(vevent(Object.assign({}, ev, method === 'CANCEL' ? { status: 'CANCELLED', alarmsDays: [] } : { status: 'CONFIRMED' }), now), ['END:VCALENDAR']));
}

module.exports = { feed, invite };
