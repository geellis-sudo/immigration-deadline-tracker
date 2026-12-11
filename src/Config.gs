/**
 * Visa Tracker: settings.
 *
 * Safe by default: DRY_RUN is true, so the script only logs what it WOULD do.
 * Nothing is written to your calendar and no email is sent until you set
 * DRY_RUN to false (and SEND_DIGEST to true for the daily reminder email).
 */
var CONFIG = {
  // Master safety switch. true = log only (View > Executions / Logs).
  DRY_RUN: true,

  // Daily reminder digest email to yourself. Needs DRY_RUN false as well.
  SEND_DIGEST: false,

  // Blank = your own Gmail address (the account the script runs in).
  DIGEST_RECIPIENT: '',

  // Updates to the people listed in an applicant profile ("Forward updates
  // to", usually someone at the employer). Off until you turn it on; needs
  // DRY_RUN false too. Only approved addresses in the profile ever receive mail.
  SEND_RECIPIENT_UPDATES: false,

  // A dedicated calendar is created with this name, so visa dates never mix
  // with your main calendar and can be shared or hidden as one unit.
  CALENDAR_NAME: 'Visa Tracker',

  // First scan looks back this many days; later scans only read new mail.
  FIRST_SCAN_LOOKBACK_DAYS: 60,

  // Max threads read per scan (Apps Script quotas apply).
  MAX_THREADS_PER_SCAN: 100,

  // NOTE: the rule that only emails with "visa" in the subject are read is
  // hard-coded in Classifier.gs (VT_SUBJECT_RULE) and enforced again in
  // GmailAdapter.gs and is deliberately NOT
  // a setting here, so it cannot be switched off by editing CONFIG.

  // Country rule sets to run. Each name must exist in Countries.gs.
  ENABLED_COUNTRIES: ['Switzerland'],

  // Trigger schedule used by installTriggers().
  SCAN_EVERY_HOURS: 1,
  DIGEST_HOUR: 7,

  // Overdue items keep appearing in the digest for this many days.
  OVERDUE_NAG_DAYS: 14
};

/**
 * Choices made in the Visa Tracker sidebar (country, preview or live) are
 * saved in script storage and override the defaults above, so nobody has to
 * edit this file.
 */
function vtApplySettings_() {
  if (typeof PropertiesService === 'undefined') return;
  var raw = PropertiesService.getScriptProperties().getProperty('vt:settings');
  if (!raw) return;
  var st = JSON.parse(raw);
  ['DRY_RUN', 'SEND_DIGEST', 'SEND_RECIPIENT_UPDATES', 'DIGEST_RECIPIENT', 'ENABLED_COUNTRIES'].forEach(function (k) {
    if (st[k] !== undefined) CONFIG[k] = st[k];
  });
}
vtApplySettings_();
