// Puts the deadlines straight into the person's own calendar, after they say
// yes on Google's or Microsoft's permission screen. No invites to accept and
// no feed to paste: the tracker adds, moves and removes the events itself.
//
// Google: permission calendar.app.created ("make secondary calendars and see,
//   edit and delete their events"). The tracker can only touch the one
//   "Immigration deadlines" calendar it creates, never the person's own
//   calendars or events.
// Microsoft (Outlook.com / Microsoft 365): permission Calendars.ReadWrite. The
//   tracker creates its own "Immigration deadlines" calendar and only ever
//   writes to that calendar's id.
//
// The refresh token is kept encrypted (ENC_KEY) because the calendar has to
// keep updating as dates move. Disconnecting, or deleting the account,
// removes the tracker's calendar and revokes the permission.
const crypto = require('crypto');
const { seal, unseal, signState, readState } = require('./forwarding');

const GOOGLE_CAL_SCOPE = 'https://www.googleapis.com/auth/calendar.app.created openid email';
const MS_CAL_SCOPE = 'Calendars.ReadWrite offline_access openid email';
const GC = 'https://www.googleapis.com/calendar/v3';
const MG = 'https://graph.microsoft.com/v1.0/me';

const addDays = (isoDate, n) => { const d = new Date(isoDate + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const fingerprint = (e) => crypto.createHash('sha1').update(JSON.stringify([e.date, e.title, e.description, e.alarmsDays])).digest('hex').slice(0, 16);

function createCalendarSync({ env, http }) {
  http = http || fetch;
  const base = (env.BASE_URL || 'http://localhost:8888').replace(/\/$/, '');
  const key = env.ENC_KEY || 'dev-only-key-change-me';
  const form = (o) => new URLSearchParams(o).toString();
  const json = async (r) => {
    if (r.status === 204) return {};
    const t = await r.text(); let j = {}; try { j = JSON.parse(t); } catch (e) { j = { raw: t }; }
    if (!r.ok) { const e = new Error((j.error && (j.error.message || j.error_description || j.error)) || ('HTTP ' + r.status)); e.status = r.status; throw e; }
    return j;
  };
  const redirect = (p) => base + '/api/calendar/' + p + '/callback';

  function authUrl(provider, accountId) {
    const state = signState(key, { a: accountId, p: provider, k: 'cal', exp: Date.now() + 15 * 60000 });
    if (provider === 'google') {
      if (!env.GOOGLE_CLIENT_ID) throw new Error('Google Calendar connection is not configured yet.');
      return 'https://accounts.google.com/o/oauth2/v2/auth?' + form({ client_id: env.GOOGLE_CLIENT_ID, redirect_uri: redirect('google'),
        response_type: 'code', scope: GOOGLE_CAL_SCOPE, access_type: 'offline', prompt: 'consent', include_granted_scopes: 'false', state });
    }
    if (provider === 'microsoft') {
      if (!env.MS_CLIENT_ID) throw new Error('Outlook calendar connection is not configured yet.');
      return 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize?' + form({ client_id: env.MS_CLIENT_ID, redirect_uri: redirect('microsoft'),
        response_type: 'code', scope: MS_CAL_SCOPE, response_mode: 'query', prompt: 'select_account', state });
    }
    throw new Error('Unknown provider');
  }

  async function token(provider, params) {
    const url = provider === 'google' ? 'https://oauth2.googleapis.com/token' : 'https://login.microsoftonline.com/common/oauth2/v2.0/token';
    const extra = provider === 'google' ? { client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET }
                                        : { client_id: env.MS_CLIENT_ID, client_secret: env.MS_CLIENT_SECRET, scope: MS_CAL_SCOPE };
    return json(await http(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form(Object.assign(params, extra)) }));
  }

  /** Fresh access token; keeps a rotated refresh token (Microsoft rotates them). */
  async function access(cal) {
    const t = await token(cal.provider, { refresh_token: unseal(key, cal.sealed), grant_type: 'refresh_token' });
    if (t.refresh_token) cal.sealed = seal(key, t.refresh_token);
    return t.access_token;
  }
  const H = (at) => ({ Authorization: 'Bearer ' + at, 'Content-Type': 'application/json' });

  // ---- Provider-specific calendar and event calls -----------------------
  const api = {
    google: {
      async createCalendar(at, name) { return (await json(await http(GC + '/calendars', { method: 'POST', headers: H(at), body: JSON.stringify({ summary: name, description: 'Added by the deadline tracker. It keeps these dates up to date; you do not need to edit them.' }) }))).id; },
      async deleteCalendar(at, id) { await json(await http(GC + '/calendars/' + encodeURIComponent(id), { method: 'DELETE', headers: H(at) })); },
      body(e) {
        return { summary: e.title, description: e.description || '', start: { date: e.date }, end: { date: addDays(e.date, 1) }, transparency: 'transparent',
          reminders: { useDefault: false, overrides: (e.alarmsDays || []).slice(0, 5).map(d => ({ method: 'popup', minutes: Math.max(0, d * 1440 - 540) })) } };
      },
      async create(at, cal, e) { return (await json(await http(GC + '/calendars/' + encodeURIComponent(cal) + '/events', { method: 'POST', headers: H(at), body: JSON.stringify(this.body(e)) }))).id; },
      async update(at, cal, id, e) { await json(await http(GC + '/calendars/' + encodeURIComponent(cal) + '/events/' + encodeURIComponent(id), { method: 'PUT', headers: H(at), body: JSON.stringify(this.body(e)) })); },
      async remove(at, cal, id) { await json(await http(GC + '/calendars/' + encodeURIComponent(cal) + '/events/' + encodeURIComponent(id), { method: 'DELETE', headers: H(at) })); },
      async revoke(cal) { try { await http('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(unseal(key, cal.sealed)), { method: 'POST' }); } catch (e) { /* best effort */ } }
    },
    microsoft: {
      async createCalendar(at, name) { return (await json(await http(MG + '/calendars', { method: 'POST', headers: H(at), body: JSON.stringify({ name }) }))).id; },
      async deleteCalendar(at, id) { await json(await http(MG + '/calendars/' + encodeURIComponent(id), { method: 'DELETE', headers: H(at) })); },
      body(e) {
        // Outlook allows one reminder per event: the earliest one.
        const first = Math.max(0, ...(e.alarmsDays || [1]));
        return { subject: e.title, body: { contentType: 'text', content: e.description || '' }, isAllDay: true, showAs: 'free',
          start: { dateTime: e.date + 'T00:00:00', timeZone: 'UTC' }, end: { dateTime: addDays(e.date, 1) + 'T00:00:00', timeZone: 'UTC' },
          isReminderOn: true, reminderMinutesBeforeStart: Math.max(0, first * 1440 - 540) };
      },
      async create(at, cal, e) { return (await json(await http(MG + '/calendars/' + encodeURIComponent(cal) + '/events', { method: 'POST', headers: H(at), body: JSON.stringify(this.body(e)) }))).id; },
      async update(at, cal, id, e) { await json(await http(MG + '/events/' + encodeURIComponent(id), { method: 'PATCH', headers: H(at), body: JSON.stringify(this.body(e)) })); },
      async remove(at, cal, id) { await json(await http(MG + '/events/' + encodeURIComponent(id), { method: 'DELETE', headers: H(at) })); },
      async revoke() { /* Microsoft has no revoke endpoint for a single app; deleting the token is enough. */ }
    }
  };

  /** OAuth return: keep the token (encrypted) and create the tracker's own calendar. */
  async function callback(provider, code, a, calendarName) {
    const t = await token(provider, { code, redirect_uri: redirect(provider), grant_type: 'authorization_code' });
    if (!t.refresh_token) throw new Error('The calendar permission did not include offline access. Please try again.');
    const cal = { provider, sealed: seal(key, t.refresh_token), name: calendarName, events: {}, status: 'connected', at: new Date().toISOString() };
    cal.calendarId = await api[provider].createCalendar(t.access_token, calendarName);
    a.calendar = cal;
    return cal;
  }

  /** Makes the tracker's calendar match `events` ({key,date,title,description,alarmsDays}). Returns counts. */
  async function sync(a, events) {
    const cal = a.calendar;
    if (!cal || cal.status !== 'connected') return { skipped: true };
    const p = api[cal.provider], at = await access(cal), want = {};
    const out = { added: 0, moved: 0, removed: 0 };
    events.forEach(e => { want[e.key] = e; });
    for (const k of Object.keys(want)) {
      const e = want[k], fp = fingerprint(e), have = cal.events[k];
      if (have && have.fp === fp) continue;
      if (have) {
        try { await p.update(at, cal.calendarId, have.id, e); cal.events[k] = { id: have.id, fp, date: e.date }; out.moved++; continue; }
        catch (err) { if (err.status !== 404 && err.status !== 410) throw err; } // deleted by the person: add it again
      }
      cal.events[k] = { id: await p.create(at, cal.calendarId, e), fp, date: e.date }; out.added++;
    }
    for (const k of Object.keys(cal.events)) {
      if (want[k]) continue;
      try { await p.remove(at, cal.calendarId, cal.events[k].id); } catch (err) { if (err.status !== 404 && err.status !== 410) throw err; }
      delete cal.events[k]; out.removed++;
    }
    cal.lastSync = new Date().toISOString();
    return out;
  }

  /** Removes the tracker's calendar and the permission. */
  async function disconnect(a) {
    const cal = a.calendar;
    if (!cal) return;
    try { const at = await access(cal); await api[cal.provider].deleteCalendar(at, cal.calendarId); } catch (e) { /* calendar may already be gone */ }
    await api[cal.provider].revoke(cal);
    delete a.calendar;
  }

  return { authUrl, readState: (s) => readState(key, s), callback, sync, disconnect };
}

module.exports = { createCalendarSync, GOOGLE_CAL_SCOPE, MS_CAL_SCOPE };
