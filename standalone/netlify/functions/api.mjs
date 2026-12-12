// Web page API. Routes: /api/<action>. Signed-in calls carry "Authorization: Bearer <session>".
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { getApp, getSim } = require('../../lib/runtime.js');

const J = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export default async (req) => {
  const app = getApp();
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/(\.netlify\/functions\/)?api\/?/, '');
  try {
    // OAuth return from Google / Microsoft (browser redirect, no session header).
    const cb = path.match(/^connect\/(google|microsoft)\/callback$/);
    if (cb) {
      if (url.searchParams.get('error')) return Response.redirect(new URL('/?connect=cancelled', url).toString(), 302);
      await app.connectCallback(cb[1], url.searchParams.get('code'), url.searchParams.get('state'));
      return Response.redirect(new URL('/?connect=' + cb[1], url).toString(), 302);
    }
    const cc = path.match(/^calendar\/(google|microsoft)\/callback$/);
    if (cc) {
      if (url.searchParams.get('error')) return Response.redirect(new URL('/?calendar=cancelled', url).toString(), 302);
      const acct = await app.calendarCallback(cc[1], url.searchParams.get('code'), url.searchParams.get('state'));
      return Response.redirect(new URL((acct.simulation ? '/sim.html' : '/') + '?calendar=' + cc[1], url).toString(), 302);
    }
    const body = req.method === 'POST' ? await req.json().catch(() => ({})) : {};
    if (path === 'signup') return J(await app.signup(body.email, body.ack));
    if (path === 'login') return J(await app.login(body.token));
    const a = await app.auth((req.headers.get('authorization') || '').replace(/^Bearer\s+/i, ''));
    const go = path.match(/^connect\/(google|microsoft)$/);
    if (go) return J({ url: app.connectUrl(a, go[1]) });
    const cal = path.match(/^calendar\/(google|microsoft)$/);
    if (cal) return J({ url: app.calendarConnectUrl(a, cal[1]) });
    if (path === 'calendar/disconnect') return J(await app.calendarDisconnect(a));
    if (path.startsWith('sim/')) {
      const sim = getSim();
      switch (path) {
        case 'sim/state': return J(await sim.state(a));
        case 'sim/start': return J(await sim.start(a, body));
        case 'sim/advance': return J(await sim.advance(a, body.days));
        case 'sim/update': return J(await sim.update(a, body));
        case 'sim/done': return J(await sim.done(a, body.item));
        case 'sim/arrival': return J(await sim.arrival(a, body.date));
        case 'sim/delete': return J(await sim.remove(a));
        case 'sim/calendar/google': return J(await sim.calendarUrl(a, 'google'));
        case 'sim/calendar/microsoft': return J(await sim.calendarUrl(a, 'microsoft'));
      }
    }
    switch (path) {
      case 'state':
        try { await app.sendSummary(a, false); } catch (e) { console.error('summary email failed: ' + e.message); }
        return J(app.state(a));
      case 'summary': await app.sendSummary(a, true); return J(app.state(a));
      case 'country': return J(await app.setCountry(a, body.country));
      case 'applicant': return J(await app.saveApplicant(a, body));
      case 'sender': return J(await app.addSender(a, body.email));
      case 'done': return J(await app.markDone(a, body.item));
      case 'arrival': return J(await app.confirmArrival(a, body.date));
      case 'live': return J(await app.setLive(a, body.live));
      case 'pause': return J(await app.setPaused(a, body.paused));
      case 'delete': return J(await app.deleteAccount(a));
      case 'steps': return J(await app.editStep(a, body));
      case 'proposal': return J(await app.decideProposal(a, body.id, !!body.accept));
      case 'reads': await app.processPending(a); return J(app.state(await app.load(a.id)));
      default: return J({ error: 'Not found' }, 404);
    }
  } catch (e) {
    return J({ error: e.status ? e.message : 'Something went wrong. Please try again.' }, e.status || 500);
  }
};
