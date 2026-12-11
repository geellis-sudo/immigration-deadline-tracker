/**
 * Visa Tracker: the functions you run (pick one in the Apps Script toolbar).
 *
 *   previewPlan     Safe. Scans visa emails and logs the plan and today's
 *                   reminders. Writes nothing to Calendar, sends nothing.
 *   runAll          Scan + calendar sync (respects DRY_RUN).
 *   sendDigest      Daily reminder email (needs DRY_RUN false, SEND_DIGEST true).
 *   installTriggers Hourly scan + daily digest, once you are happy.
 *   removeTriggers  Stops all automatic runs.
 *   exampleStartMatter  Optional: give a matter a start date and route so
 *                   the full backward plan appears (edit it first).
 *   resetTracker    Forgets what the script learned (calendar is untouched).
 *   sendRecipientUpdates  Updates to the approved addresses in a linked
 *                   applicant profile (needs SEND_RECIPIENT_UPDATES true).
 *   linkProfile     Connects a matter to an applicant profile. Its approved
 *                   flight fields then drive the post-arrival deadlines.
 *   confirmArrival  Confirms the actual arrival date (or fill
 *                   actual_arrival_date in the profile).
 *   exampleCreateProfile / exampleBuildPacket  Applicant profile and form
 *                   packets for Claude in Chrome (see FormsAndProfile.gs).
 */

function runAll() {
  scanEmail();
  syncCalendar();
}

function previewPlan() {
  scanEmail();
  var today = vtToIso_(new Date());
  vtForEachMatter_(function (rules, m) {
    var plan = vtBuildPlan_(rules, m);
    console.log('=== ' + rules.country + (vtRulesApproved_(rules) ? '' : ' [DRAFT RULES: preview only]') + ' / ' + m.key + ' (route: ' + (m.route || 'unknown') +
                ', start: ' + (m.targetStart || 'unknown') + ') ===');
    plan.forEach(function (it) {
      console.log(it.due + '  ' + (it.status === 'done' ? '[done] ' : '') + (it.critical ? 'CRITICAL: ' : '') + it.title +
                  '  <' + it.difficulty + ', ' + it.source + (it.defaulted ? ', date not found' : '') + '>' +
                  (it.basis ? '  [' + it.basis + ']' : ''));
    });
    var lines = vtDigestLines_(rules, m, plan, today);
    console.log('Reminders for today:\n' + (lines.length ? lines.join('\n') : '(none)'));
  });
}

/** Reads new visa emails and updates the matters. Writes only script storage. */
function scanEmail() {
  var idx = vtLoadIndex_();
  var now = Date.now();
  CONFIG.ENABLED_COUNTRIES.forEach(function (country) {
    var rules = vtCountryRules_(country);
    var since = idx.lastScan[country] || (now - CONFIG.FIRST_SCAN_LOOKBACK_DAYS * 86400000);
    var msgs = vtGmailFetch_(rules, since);
    var touched = {};
    msgs.forEach(function (msg) {
      var res = vtClassify_(rules, msg);
      if (!res.relevant || (!res.findings.length && !res.route && !res.flight)) return;
      var m = vtMatterFor_(idx, country, res.ref, msg.threadUrl);
      var n = vtApplyFindings_(m, res.findings, msg);
      if (n) vtRecordNews_(m, res.findings, msg);
      n += vtNoteFlight_(m, res, msg);
      if (res.route && !m.route) { m.route = res.route; n++; }
      console.log('[' + country + '/' + m.key + '] "' + msg.subject + '" (' + msg.dateIso + '): ' +
                  res.findings.map(function (f) { return f.step + '=' + f.date + (f.defaulted ? '?' : ''); }).join(', ') +
                  (n ? '' : ' (no change)'));
      vtSaveMatter_(m, idx);
      touched[m.key] = true;
    });
    idx.lastScan[country] = now;
    console.log(country + ': ' + msgs.length + ' visa email(s) read, ' + Object.keys(touched).length + ' matter(s) updated.');
  });
  vtSaveIndex_(idx);
}

/** Puts the plan on the "Visa Tracker" calendar (or logs it in DRY_RUN). */
function syncCalendar() {
  var cal = CONFIG.DRY_RUN ? null : vtGetCalendar_();
  var today = vtToIso_(new Date());
  var idx = vtLoadIndex_();
  vtForEachMatter_(function (rules, m) {
    if (!vtRulesApproved_(rules)) { console.log('Skipping ' + rules.country + ': its rule set is a DRAFT. Review and approve it first (research/approve-rules).'); return; }
    if (cal) vtReadDoneMarks_(cal, m);
    vtBuildPlan_(rules, m).forEach(function (it) {
      vtCalendarEntries_(rules, m, it).forEach(function (entry) {
        if (entry.kind === 'start' && entry.date < today && !m.events[entry.key]) return;
        if (!cal) {
          if (it.status === 'open') console.log('[DRY RUN] would place: ' + entry.date + '  ' + entry.title +
                                                '  reminders(min before): ' + entry.popupMinutes.join(','));
          return;
        }
        var log = vtUpsertEntry_(cal, m, entry, it.status);
        if (log) console.log(log);
      });
    });
    vtSaveMatter_(m, idx);
  });
  vtSaveIndex_(idx);
}

/** Sends one email listing what needs attention today. */
function sendDigest() {
  var today = vtToIso_(new Date());
  var live = !CONFIG.DRY_RUN && CONFIG.SEND_DIGEST;
  var lines = [], touched = [];
  vtForEachMatter_(function (rules, m) {
    if (!vtRulesApproved_(rules)) return; // draft rule sets never trigger reminders
    lines = lines.concat(vtDigestLines_(rules, m, vtBuildPlan_(rules, m), today, live));
    touched.push(m);
  });
  var urgent = vtDigestUrgent_(lines);
  if (!lines.length) { console.log('Nothing due today.'); return; }
  var body = 'Immigration deadlines needing attention (' + today + '):\n\n' + lines.join('\n') +
             '\n\nReminders get more frequent as a deadline nears and stop once the item is done.' +
             ' CRITICAL items (after-arrival registration and the like) go daily from a week out and repeat every day while overdue.' +
             '\nDates marked "from email" were read automatically: verify against the email.';
  if (CONFIG.DRY_RUN || !CONFIG.SEND_DIGEST) {
    console.log('[DRY RUN] digest NOT sent. It would say:\n' + body);
    return;
  }
  // The subject deliberately avoids the word "visa" so the digest can never be
  // forwarded back into, or read by, the tracker.
  MailApp.sendEmail(vtDigestRecipient_(), (urgent ? 'URGENT: ' : '') + 'Immigration deadlines: ' + lines.length + ' item(s) for ' + today, body);
  var idx = vtLoadIndex_();
  touched.forEach(function (m) { vtSaveMatter_(m, idx); });
  vtSaveIndex_(idx);
}

/** Sends each approved recipient in a matter's applicant profile the
 *  updates they asked for. Runs with the daily digest. */
function sendRecipientUpdates() {
  var today = vtToIso_(new Date());
  var live = !CONFIG.DRY_RUN && CONFIG.SEND_RECIPIENT_UPDATES;
  var idx = vtLoadIndex_();
  vtForEachMatter_(function (rules, m) {
    if (!m.profile || !vtRulesApproved_(rules)) return;
    var profile = vtProfileFor_(m);
    if (!profile) { console.log('Profile "' + m.profile + '" not found for ' + m.key); return; }
    var plan = vtBuildPlan_(rules, m);
    vtContactsFromProfile_(profile).forEach(function (c) {
      var u = vtContactUpdate_(rules, m, plan, today, c);
      if (!u) return;
      if (!live) { console.log('[PREVIEW] update NOT sent to ' + u.to + ':\n' + u.subject + '\n' + u.body); return; }
      MailApp.sendEmail(u.to, u.subject, u.body);
      console.log('Update sent to ' + u.to);
    });
    if (live) { m.news = []; vtSaveMatter_(m, idx); }
  });
  vtSaveIndex_(idx);
}

/** Connects a matter to an applicant profile (for forms and recipient updates). */
function linkProfile(country, matterKey, profileName) {
  if (!vtProps_().getProperty('vt:profile:' + profileName)) throw new Error('No profile "' + profileName + '".');
  var idx = vtLoadIndex_();
  var m = vtLoadMatter_(country, matterKey);
  if (!m) throw new Error('No matter ' + country + '/' + matterKey);
  m.profile = profileName;
  vtSaveMatter_(m, idx);
  vtSaveIndex_(idx);
  console.log('Linked ' + country + '/' + matterKey + ' to profile "' + profileName + '".');
}


/** Optional: give a matter its first work day and route. Edit, then run. */
function exampleStartMatter() {
  startMatter('Switzerland', 'unassigned', '2027-06-01', 'L_permit', '2028-05-31');
}

function startMatter(country, key, targetStartIso, route, targetEndIso) {
  var rules = vtCountryRules_(country);
  if (route && !rules.routes[route]) throw new Error('Unknown route "' + route + '". Options: ' + Object.keys(rules.routes).join(', '));
  var idx = vtLoadIndex_();
  var m = vtLoadMatter_(country, key) || vtNewMatter_(key, country);
  if (!m.created) m.created = new Date().toISOString();
  if (targetStartIso) m.targetStart = targetStartIso;
  if (targetEndIso) m.targetEnd = targetEndIso;
  if (route) m.route = route;
  vtSaveMatter_(m, idx);
  vtSaveIndex_(idx);
  console.log('Saved ' + country + '/' + key + '. Run previewPlan to see the timeline.');
}

function markDone(country, key, itemId) {
  var idx = vtLoadIndex_();
  var m = vtLoadMatter_(country, key);
  if (!m) throw new Error('No matter ' + country + '/' + key);
  m.done[itemId] = true;
  vtSaveMatter_(m, idx);
  vtSaveIndex_(idx);
}

/** Confirms the actual arrival date (post-arrival deadlines then count from it).
 *  Alternative: fill actual_arrival_date in the applicant profile. */
function exampleConfirmArrival() {
  confirmArrival('Switzerland', 'unassigned', '2027-06-01');
}

function confirmArrival(country, key, arrivalIso) {
  var idx = vtLoadIndex_();
  var m = vtLoadMatter_(country, key);
  if (!m) throw new Error('No matter ' + country + '/' + key);
  vtConfirmArrival_(m, arrivalIso, vtToIso_(new Date()));
  vtSaveMatter_(m, idx);
  vtSaveIndex_(idx);
  console.log('Arrival confirmed for ' + country + '/' + key + ': ' + arrivalIso + '. Run syncCalendar to move the post-arrival deadlines.');
}

function installTriggers() {
  removeTriggers();
  ScriptApp.newTrigger('runAll').timeBased().everyHours(CONFIG.SCAN_EVERY_HOURS).create();
  ScriptApp.newTrigger('sendDigest').timeBased().everyDays(1).atHour(CONFIG.DIGEST_HOUR).create();
  ScriptApp.newTrigger('sendRecipientUpdates').timeBased().everyDays(1).atHour(CONFIG.DIGEST_HOUR).create();
  console.log('Installed: runAll every ' + CONFIG.SCAN_EVERY_HOURS + 'h, sendDigest daily at ' + CONFIG.DIGEST_HOUR + ':00.');
}

function removeTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
}

function resetTracker() {
  vtProps_().getKeys().forEach(function (k) { if (k.indexOf('vt:') === 0) vtProps_().deleteProperty(k); });
  console.log('Tracker memory cleared. Calendar events were not touched.');
}

function vtForEachMatter_(fn) {
  var idx = vtLoadIndex_();
  idx.matters.forEach(function (id) {
    var i = id.indexOf(':');
    var country = id.slice(0, i), key = id.slice(i + 1);
    if (CONFIG.ENABLED_COUNTRIES.indexOf(country) === -1) return;
    var m = vtLoadMatter_(country, key);
    if (!m) return;
    // Flight / arrival from the linked applicant profile drives post-arrival deadlines.
    if (m.profile) {
      var changes = vtApplyTravel_(m, vtProfileFor_(m), vtToIso_(new Date()));
      if (changes.length) { console.log('[' + country + '/' + key + '] ' + changes.join('; ')); vtSaveMatter_(m, idx); vtSaveIndex_(idx); }
    }
    fn(vtCountryRules_(country), m);
  });
}

function vtProfileFor_(m) {
  var sh = m.profile && vtProfileSheet_(m.profile);
  return sh ? vtProfileFromRows_(sh.getDataRange().getValues()) : null;
}
