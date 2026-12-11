// Subscribable calendar feed: /cal/<private token>.ics
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { getApp } = require('../../lib/runtime.js');

export default async (req) => {
  const token = new URL(req.url).pathname.split('/').pop();
  try {
    const body = await getApp().calendarFeed(token);
    return new Response(body, { headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'private, max-age=900' } });
  } catch (e) { return new Response('Not found', { status: 404 }); }
};
