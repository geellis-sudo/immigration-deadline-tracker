// Loads the shared, provider-neutral core (the same files the Google version
// runs) into one sandbox and returns its functions. No logic is duplicated.
const fs = require('fs'), path = require('path'), vm = require('vm');

const CORE_FILES = ['Config.gs', 'Difficulty.gs', 'Dates.gs', 'Countries.gs', 'Planner.gs', 'Classifier.gs', 'Reminders.gs', 'ApplicantProfile.gs'];

// Generated rule sets (research/) live as JSON files in RULES_DIR (default ../rules).
function loadJsonRules(ctx, rulesDir) {
  const dir = rulesDir || process.env.RULES_DIR || path.join(__dirname, '..', '..', 'rules');
  if (!fs.existsSync(dir)) return;
  const reg = vm.runInContext('VT_JSON_RULES', ctx);
  fs.readdirSync(dir).filter(f => f.endsWith('.json')).forEach(f => {
    const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    if (j && j.country) reg[j.country] = j;
  });
}

function loadCore(overrides, rulesDir) {
  const dirs = [path.join(__dirname, '..', 'core-gs'), path.join(__dirname, '..', '..', 'src')];
  const dir = dirs.find(d => fs.existsSync(path.join(d, 'Classifier.gs')));
  if (!dir) throw new Error('Core files not found. Run `npm run build` from the outlook folder.');
  const ctx = vm.createContext({ console });
  CORE_FILES.forEach(f => vm.runInContext(fs.readFileSync(path.join(dir, f), 'utf8'), ctx, { filename: f }));
  if (overrides) Object.assign(vm.runInContext('CONFIG', ctx), overrides);
  loadJsonRules(ctx, rulesDir);
  const get = (name) => vm.runInContext(name, ctx);
  return {
    CONFIG: get('CONFIG'),
    tiers: get('vtTiers_'),
    countryRules: get('vtCountryRules_'),
    newMatter: get('vtNewMatter_'),
    buildPlan: get('vtBuildPlan_'),
    classify: get('vtClassify_'),
    applyFindings: get('vtApplyFindings_'),
    subjectAllowed: get('vtSubjectAllowed_'),
    calendarEntries: get('vtCalendarEntries_'),
    digestLines: get('vtDigestLines_'),
    addDays: get('vtAddDays_'),
    rulesApproved: get('vtRulesApproved_'),
    hydrateRules: get('vtHydrateRules_'),
    formPacket: get('vtFormPacket_'),
    profileFromRows: get('vtProfileFromRows_'),
    profileTemplateRows: get('vtProfileTemplateRows_'),
    applicantFields: get('vtApplicantFields_'),
    contactsFromProfile: get('vtContactsFromProfile_'),
    contactUpdate: get('vtContactUpdate_'),
    recordNews: get('vtRecordNews_'),
    applyTravel: get('vtApplyTravel_'),
    confirmArrival: get('vtConfirmArrival_'),
    noteFlight: get('vtNoteFlight_'),
    digestUrgent: get('vtDigestUrgent_'),
    arrivalInfo: get('vtArrivalInfo_')
  };
}

module.exports = { loadCore, CORE_FILES };
