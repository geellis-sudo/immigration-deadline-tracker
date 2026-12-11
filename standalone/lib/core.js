// The shared tracker logic (same files as the Google and Outlook versions),
// loaded into a sandbox from the generated bundle.
const vm = require('vm');

function loadCore(opts) {
  opts = opts || {};
  const bundle = require('./core-bundle.js');
  const ctx = vm.createContext({ console });
  bundle.files.forEach(f => vm.runInContext(f.text, ctx, { filename: f.name }));
  if (opts.useRuleFiles !== false) {
    const reg = vm.runInContext('VT_JSON_RULES', ctx);
    (opts.rules || bundle.rules).forEach(j => { reg[j.country] = j; });
  }
  const g = (n) => vm.runInContext(n, ctx);
  return {
    CONFIG: g('CONFIG'), countryRules: g('vtCountryRules_'), availableCountries: g('vtAvailableCountries_'),
    rulesApproved: g('vtRulesApproved_'), newMatter: g('vtNewMatter_'), buildPlan: g('vtBuildPlan_'),
    classify: g('vtClassify_'), subjectAllowed: g('vtSubjectAllowed_'), applyFindings: g('vtApplyFindings_'),
    recordNews: g('vtRecordNews_'), noteFlight: g('vtNoteFlight_'), digestLines: g('vtDigestLines_'),
    digestUrgent: g('vtDigestUrgent_'), calendarEntries: g('vtCalendarEntries_'), applyTravel: g('vtApplyTravel_'),
    confirmArrival: g('vtConfirmArrival_'), arrivalInfo: g('vtArrivalInfo_'), contactsFromProfile: g('vtContactsFromProfile_'),
    contactUpdate: g('vtContactUpdate_'), addDays: g('vtAddDays_'), extractDates: g('vtExtractDates_'), tiers: g('vtTiers_'),
    criticalEscalation: g('vtCriticalEscalation_')
  };
}
module.exports = { loadCore };
