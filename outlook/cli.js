#!/usr/bin/env node
// Usage (settings come from environment variables, see .env.example):
//   node cli.js preview                 scan + show the plan; writes nothing to Outlook
//   node cli.js run                     scan + calendar sync (respects DRY_RUN)
//   node cli.js digest                  daily reminder email (needs DRY_RUN=false, SEND_DIGEST=true)
//   node cli.js share                   give MAIN_ACCOUNT_EMAIL edit access to the calendar
//   node cli.js start Switzerland unassigned 2027-06-01 L_permit [2028-05-31]
//   node cli.js done Switzerland ZH-2027-0099 d_visa_apply
//   node cli.js confirm-arrival Switzerland ZH-2027-0099 2027-06-01   (actual arrival; post-arrival deadlines count from it)
//   node cli.js link Switzerland ZH-2027-0099 "Applicant 1.csv"   updates go to the profile's approved recipients
//   node cli.js profile-template "Applicant 1.csv"     blank applicant profile (fill + approve in Excel)
//   node cli.js packet Switzerland <matterKey|-> "Applicant 1.csv" [formId] [out.json]
//                                       form-fill packet for Claude in Chrome; lists missing fields
const fs = require('fs');
const { createTracker, settingsFromEnv } = require('./lib/tracker');
const { loadCore } = require('./lib/core');
const { parseCsv, toCsv } = require('./lib/csv');

(async () => {
  const [cmd, ...a] = process.argv.slice(2);
  if (cmd === 'profile-template') {
    if (fs.existsSync(a[0])) throw new Error(a[0] + ' already exists; not overwriting.');
    fs.writeFileSync(a[0], toCsv(loadCore().profileTemplateRows()));
    return console.log('Wrote ' + a[0] + '. Fill "value" and put "yes" in "approved" for each confirmed field.');
  }
  if (cmd === 'packet') {
    const core = loadCore();
    const rules = core.countryRules(a[0]);
    if (!core.rulesApproved(rules)) throw new Error(a[0] + ' rules are a DRAFT; approve them before filling forms.');
    const profile = core.profileFromRows(parseCsv(fs.readFileSync(a[2], 'utf8')));
    let matter = null;
    if (a[1] && a[1] !== '-') matter = await createTracker(settingsFromEnv(process.env)).matter(a[0], a[1]);
    const route = (profile.route && profile.route.value) || (matter && matter.route) || null;
    const packet = JSON.parse(JSON.stringify(core.formPacket(rules, route, profile, matter, a[3] || undefined)));
    const out = a[4] || 'form-packet.json';
    fs.writeFileSync(out, JSON.stringify(packet, null, 2));
    console.log('Wrote ' + out + ' (' + packet.forms.length + ' form(s)).');
    console.log(packet.missing.length ? 'Missing or unapproved: ' + packet.missing.map(m => m.label).join('; ') : 'All fields approved.');
    if (packet.suggestions.length) console.log('Suggestions from emails (approve in the profile to use): ' + packet.suggestions.map(x => x.label + ' = ' + x.value).join('; '));
    return;
  }
  const t = createTracker(settingsFromEnv(process.env));
  switch (cmd) {
    case 'preview': return t.preview();
    case 'run': return t.run();
    case 'digest': await t.digest(); return t.recipientUpdates();
    case 'link': return t.linkProfile(a[0], a[1], a[2]);
    case 'share': return t.share();
    case 'start': return t.startMatter(a[0], a[1], a[2], a[3], a[4]);
    case 'done': return t.markDone(a[0], a[1], a[2]);
    case 'confirm-arrival': return t.confirmArrival(a[0], a[1], a[2]);
    default: console.log('Commands: preview | run | digest | share | start | done | confirm-arrival (see top of cli.js)');
  }
})().catch(e => { console.error(e.message); process.exit(1); });
