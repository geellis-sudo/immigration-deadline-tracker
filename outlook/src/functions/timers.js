// Azure Functions (Node, v4 model): hourly scan + calendar sync, and a daily
// digest at 07:00 in WEBSITE_TIME_ZONE (set it to your zone in the Function
// App settings, e.g. "Eastern Standard Time" on Windows plans).
const { app } = require('@azure/functions');
const { createTracker, settingsFromEnv } = require('../../lib/tracker');

app.timer('visaTrackerScan', {
  schedule: '0 5 * * * *', // every hour at :05
  handler: async (timer, context) => {
    await createTracker(settingsFromEnv(process.env), { log: (x) => context.log(x) }).run();
  }
});

app.timer('visaTrackerDigest', {
  schedule: '0 0 7 * * *', // daily 07:00
  handler: async (timer, context) => {
    const t = createTracker(settingsFromEnv(process.env), { log: (x) => context.log(x) });
    await t.digest();
    await t.recipientUpdates();
  }
});
