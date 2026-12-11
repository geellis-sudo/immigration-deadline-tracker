// Once a day (schedule in netlify.toml): reminders, calendar invites, updates.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { getApp } = require('../../lib/runtime.js');

export default async () => {
  const out = await getApp().daily();
  console.log(JSON.stringify(out));
  return new Response('ok');
};
