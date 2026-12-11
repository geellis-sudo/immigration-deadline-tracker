#!/usr/bin/env node
// Puts a built-in country (e.g. Switzerland) through the same counsel review
// as a researched one: writes the summary page and the editable steps sheet.
// Once approved, the reviewed version replaces the built-in one.
//
//   node export-for-review.mjs Switzerland
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCore, rulesToJson } from './lib/core.mjs';
import { validateRules, isOfficialUrl } from './lib/validate.mjs';
import { writeRuleSet } from './lib/emit.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const country = process.argv[2];
if (!country) { console.log('Usage: node export-for-review.mjs <Country>'); process.exit(1); }

const SWISS = {
  sem: 'https://www.sem.admin.ch/en/procedure-en',
  basis: 'https://www.sem.admin.ch/en/basis-for-admission-to-the-swiss-employment-market',
  faqWork: 'https://www.sem.admin.ch/en/faq-working',
  faqEntry: 'https://www.sem.admin.ch/en/faq-entry',
  zhApply: 'https://www.zh.ch/en/wirtschaft-arbeit/erwerbstaetigkeit-auslaender/arbeitsbewilligung-beantragen.html',
  zhNotes: 'https://www.zh.ch/content/dam/zhweb/bilder-dokumente/themen/wirtschaft-arbeit/erwerbstaetigkeit-von-auslaendern/drittstaaten-angeh%C3%B6rige/explanatory_notes_gainful_employment_third_country_nationals_en.pdf',
  zhDirective: 'https://www.zh.ch/content/dam/zhweb/bilder-dokumente/themen/migration-integration/einreise-aufenthalt/weisungen/Aufenthalt%20mit%20Erwerbst%C3%A4tigkeit%20aus%20Drittstaaten_IW_AIG.pdf',
  embWhere: 'https://www.schweiz-vereinigtestaaten.eda.admin.ch/en/where-to-apply-visa-work-in-switzerland',
  embDocs: 'https://www.schweiz-vereinigtestaatenvonamerika.eda.admin.ch/en/documents-visa-work-switzerland',
  embAuth: 'https://www.schweiz-vereinigtestaaten.eda.admin.ch/en/authorized-visa',
  embC: 'https://www.schweiz-vereinigtestaatenvonamerika.eda.admin.ch/dam/en/eda-cms/GTZ6CkOR4Aq1/Checklist-Authorized-less-than-90-days_for-website.pdf',
  visaList: 'https://www.sem.admin.ch/dam/en/sd-web/VmF9OQbEilgA/sem-anh01-liste1-e.pdf'
};
const SWISS_STEP_SOURCES = {
  route: ['basis', 'visaList', 'zhNotes'], passport_check: ['embDocs'], documents: ['zhApply', 'zhNotes'],
  file_canton: ['zhApply', 'sem'], approval: ['sem', 'faqWork'], decision_chase: ['sem'], authorization_expiry: ['embAuth'],
  d_visa_apply: ['embWhere', 'embDocs'], d_visa_claim: ['embAuth'], c_visa_apply: ['embWhere', 'embC'], c_visa_last_day: ['embC'],
  housing: ['basis'], arrival: ['faqEntry'], register_booking: ['faqEntry'], register: ['faqEntry', 'zhNotes'],
  biometrics: ['faqEntry'], l_permit_receipt: ['faqEntry'], permit_expiry: ['zhDirective'], extension: ['zhDirective'], l_cap: ['zhDirective']
};

const { run } = loadCore();
const live = rulesToJson(run(`vtCountryRules_(${JSON.stringify(country)})`));
const json = {
  country: live.country, code: live.code,
  summary: country === 'Switzerland'
    ? 'A U.S. citizen sent to Switzerland by a U.S. employer needs a cantonal work permit plus a Swiss visa for work over 8 days per calendar year. Up to 120 days in 12 months is quota-free; longer stays need a quota-based L permit (up to 1 year) or B permit and a national D visa. Plan 8 to 12 weeks from a complete file to arrival.'
    : '',
  routes: Object.entries(live.routes).map(([id, label]) => ({ id, label })),
  steps: live.steps.map(s => ({
    id: s.id, title: s.title, difficulty: s.difficulty, critical: !!s.critical,
    when: s.when ? { from: s.when.from, days: s.when.days, businessDays: !!s.when.businessDays } : { from: 'none', days: 0, businessDays: false },
    notLaterThan: s.notLaterThan ? { from: s.notLaterThan.from, days: s.notLaterThan.days, businessDays: !!s.notLaterThan.businessDays } : { from: 'none', days: 0, businessDays: false },
    routes: s.routes || [], doneWhen: s.doneWhen || [], note: s.note || '',
    sourceUrls: country === 'Switzerland' ? (SWISS_STEP_SOURCES[s.id] || []).map(k => SWISS[k]) : []
  })),
  forms: live.forms || [],
  email: live.email,
  sources: country === 'Switzerland' ? Object.values(SWISS).map(url => ({ url, title: '', publisher: '', official: isOfficialUrl(url) })) : [],
  openQuestions: country === 'Switzerland' ? [
    'Canton: forms, fees and portals differ by canton; Zurich is the model. Which canton is the work site?',
    'Intra-group vs. external client posting (Art. 46 OASA is not an automatic exemption; GATS ICT needs about one year of prior group employment).',
    'U.S.-Swiss social security certificate of coverage, and Swiss health insurance for stays over 3 months.',
    'Biometric permit card for L and B holders at registration.',
    '2027 quotas (secondary sources report 4,000 L and 4,500 B, unchanged).'
  ] : []
};
json.review = {
  status: 'draft', generatedOn: new Date().toISOString().slice(0, 10),
  generatedBy: 'built-in rule set (from the December 2026 research doc)',
  scenario: 'U.S. citizen employed by a U.S. employer, posted to Switzerland', approvedBy: null, approvedOn: null, changes: []
};
json.review.validation = validateRules(json);
const files = writeRuleSet(json, path.resolve(path.join(here, '..', 'rules')));
console.log(`Review packet written.\n  Send to counsel: ${files.summary}\n  Counsel edits:   ${files.steps}\n` +
  `Until it is approved, ${country} runs in preview only. Approve with:\n  node approve-rules.mjs ${country} --by "Name" [--edits ${path.basename(files.steps)}]`);
