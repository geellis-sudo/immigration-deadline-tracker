// Wires the app to Netlify Blobs, Postmark and the shared core.
const { createApp } = require('./app');
const { blobStore } = require('./store');
const { createMailer } = require('./mailer');
const { loadCore } = require('./core');
const { createForwarding } = require('./forwarding');
const { createSim } = require('./sim');
const { createCalendarSync } = require('./calendar-sync');
const { createStepExtractor } = require('./step-extractor');

let cached = null;
function parts() {
  if (cached) return cached;
  const env = process.env;
  const deps = { store: blobStore(), mailer: createMailer(env), core: loadCore(), env, forwarding: createForwarding({ env }), calendar: createCalendarSync({ env }), extractor: createStepExtractor({ env }) };
  cached = { app: createApp(deps), sim: createSim(deps) };
  return cached;
}
module.exports = { getApp: () => parts().app, getSim: () => parts().sim };
