#!/usr/bin/env node
// Gathers a country's work-visa process from official sources and drafts a
// Visa Tracker rule set for counsel review.
//
//   node research-country.mjs Germany
//   node research-country.mjs "United Kingdom" --nationality "United States" \
//        --scenario "U.S. employee seconded by a U.S. employer for 6-18 months"
//
// Output (in ../rules): <slug>.gathered.json (raw, never used for deadlines),
// <slug>.json + Country_<Name>.gs (DRAFT), <slug>.summary.html (send to
// counsel), <slug>.steps.csv (counsel edits). Nothing becomes live until
// approve-rules.mjs records who approved it.
//
// Credentials: `ant auth login` (or set ANTHROPIC_API_KEY). Uses web search and
// web fetch on Anthropic's servers; reads no email and no applicant data.
import Anthropic from '@anthropic-ai/sdk';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCore, rulesToJson, applicantFieldIds } from './lib/core.mjs';
import { validateRules, isOfficialUrl } from './lib/validate.mjs';
import { writeRuleSet, writeGathered } from './lib/emit.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const MODEL = 'claude-opus-5-5';
const FALLBACK = { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' };

function args() {
  const a = process.argv.slice(2);
  const opt = (k, d) => { const i = a.indexOf('--' + k); return i === -1 ? d : a[i + 1]; };
  const country = a.find((x, i) => !x.startsWith('--') && !(i > 0 && a[i - 1].startsWith('--')));
  if (!country) { console.log('Usage: node research-country.mjs <Country> [--nationality X] [--scenario "..."] [--out dir]'); process.exit(1); }
  const nationality = opt('nationality', 'United States');
  return {
    country, nationality,
    scenario: opt('scenario', `${nationality} citizen employed by a ${nationality} employer and sent to work in ${country}` +
                              ' (short business assignment up to long-term secondment), applying from ' + nationality),
    out: path.resolve(opt('out', path.join(here, '..', 'rules')))
  };
}

const obj = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const str = { type: 'string' }, int = { type: 'integer' }, bool = { type: 'boolean' };
const arr = (items) => ({ type: 'array', items });
const timing = obj({ from: str, days: int, businessDays: bool });
const SCHEMA = obj({
  country: str, code: str, summary: str,
  routes: arr(obj({ id: str, label: str })),
  steps: arr(obj({ id: str, title: str, difficulty: { type: 'string', enum: ['complex', 'moderate', 'simple', 'milestone'] }, critical: { type: 'boolean' },
    when: timing, notLaterThan: timing, routes: arr(str), doneWhen: arr(str), note: str, sourceUrls: arr(str) })),
  forms: arr(obj({ id: str, name: str, kind: { type: 'string', enum: ['online', 'pdf', 'portal'] }, url: str, step: str,
    filledBy: { type: 'string', enum: ['employer', 'employee'] }, routes: arr(str), fields: arr(str), note: str })),
  email: obj({ relevance: str, reference: str,
    routeHints: arr(obj({ route: str, pattern: str })),
    signals: arr(obj({ step: str, kind: { type: 'string', enum: ['actual', 'event', 'deadline'] }, pattern: str,
      cue: { type: 'string', enum: ['deadline', 'event', 'none'] },
      difficulty: { type: 'string', enum: ['complex', 'moderate', 'simple', 'milestone', 'none'] },
      defaultDays: int, title: str, adhoc: bool })) }),
  sources: arr(obj({ url: str, title: str, publisher: str })),
  openQuestions: arr(str)
});

const textOf = (msg) => msg.content.filter(b => b.type === 'text').map(b => b.text).join('\n').trim();

function checkStop(msg, phase) {
  if (msg.stop_reason === 'refusal') {
    throw new Error(`${phase}: the model declined (${(msg.stop_details && msg.stop_details.category) || 'no category'}).`);
  }
  if (msg.stop_reason === 'max_tokens') throw new Error(`${phase}: output was cut off (max_tokens).`);
}

async function gather(client, a) {
  const today = new Date().toISOString().slice(0, 10);
  const system = `You research work-authorization requirements for an immigration law firm. Today is ${today}.
Rules:
- Rely on official government sources: the ${a.country} embassy or consulates in ${a.nationality}, the national immigration or migration authority, labour-market authorities, and regional authorities where they decide permits. Use secondary sources (law firms, relocation providers) only to find official pages, and label anything taken from them as secondary.
- Give the URL for every fact. Say plainly when something is unclear, varies by region, or could not be confirmed.
- Do not invent forms, fees, deadlines or URLs.`;
  const prompt = `Scenario: ${a.scenario}.

Research the complete work-authorization process for ${a.country} and report, with a URL for each point:
1. The routes (permit/visa types) and the thresholds that decide between them (days of work, duration, quotas, salary, intra-company vs. local hire), and who files each.
2. Every step in order: documents to assemble (apostilles, translations, certificates), filing, decision, the entry visa, arrival, registration/biometrics, permit card, renewals and maximum durations. For each, typical timing (processing times, "within N days of arrival", validity of approvals) and how hard it is.
3. Hard deadlines and expiry rules (e.g. how long an approval or visa authorization stays valid).
4. Forms: exact names and direct URLs, and whether each is an online form, a fillable PDF, or a portal needing an account; who completes it.
5. What emails from the authorities look like: sender domains, the language(s), and typical wording for receipt of an application, approval, request for documents, appointment invitations, visa issued, rejection; and the format of case/reference numbers.
6. Fees.
End with a list of sources (URL and title) and a list of open questions for counsel.`;

  const tools = [
    { type: 'web_search_20260318', name: 'web_search', max_uses: 20 },
    { type: 'web_fetch_20260318', name: 'web_fetch', max_uses: 30 }
  ];
  const messages = [{ role: 'user', content: prompt }];
  for (let round = 0; round < 10; round++) {
    const msg = await client.beta.messages.stream({
      model: MODEL, max_tokens: 64000, system, messages, tools,
      thinking: { type: 'adaptive' }, output_config: { effort: 'high' }, ...FALLBACK
    }).finalMessage();
    checkStop(msg, 'Research');
    messages.push({ role: 'assistant', content: msg.content });
    if (msg.stop_reason === 'pause_turn') { process.stdout.write('.'); continue; }
    return textOf(msg);
  }
  throw new Error('Research did not finish after 10 rounds.');
}

async function structure(client, a, findings) {
  const { run } = loadCore();
  const example = rulesToJson(run('switzerlandRules_()'));
  const prompt = `Convert these research findings into a Visa Tracker rule set for ${a.country}.

Conventions (follow the Switzerland example below for style and granularity):
- routes: ids in lower_snake_case.
- steps: ids in lower_snake_case, in process order. difficulty: complex = third parties, apostilles, translations, housing, certificates (reminded 6 weeks ahead); moderate = prepare and file an application or book an appointment (3 weeks); simple = a form, payment, upload or call (1 week); milestone = something that happens, not a task. critical: true for steps whose deadline, if missed, can cost the permit or bring a fine, above all deadlines that run from arrival in the country (registration, biometrics, permit application after entry); such steps are reminded daily in the last week and every day while overdue. Use an "arrival" step (milestone, from target_start, 0 days) and count post-arrival steps from it so the tracker can recompute them from the flight.
- when: {from, days, businessDays}. from is "target_start" (first work day in ${a.country}), "target_end" (assignment end), another step id, or "none" when the date can only come from an authority email (then days 0). Negative days = before. Use the official processing times; where they give a range, plan for the cautious end.
- notLaterThan: a hard cap in the same form (e.g. before an approval expires); {from:"none",days:0,businessDays:false} when there is none.
- routes on a step: the route ids it applies to; [] = all routes. doneWhen: step ids whose occurrence completes it.
- note: what to do or bring, in one or two sentences.
- sourceUrls: the official URLs supporting the step.
- forms.fields: choose only from these applicant-profile field ids: ${applicantFieldIds().join(', ')}.
- email.relevance: a JavaScript regex source string (case-insensitive) that only matches emails about ${a.country} (country name in English and local languages, authority names, email domains). email.reference: a regex with one capture group for the case number.
- signals: regex source strings in English and the local language(s), for steps: "actual" (it happened; dated by the email), "event" (a date in the text; set cue "event" or "deadline"), "deadline" (a new task with a due date in the text; set difficulty, defaultDays and title). Include receipt, approval, approval/authorization expiry, visa issued, appointments, registration, permit card, requests for documents, rejection. Use cue "none" and difficulty "none", defaultDays 0, title "" and adhoc false where they do not apply.
- sources: every URL used. openQuestions: anything counsel must confirm.
- Do not add steps, forms or URLs that the findings do not support.

Switzerland example:
${JSON.stringify(example)}

Findings:
${findings}`;
  const msg = await client.beta.messages.stream({
    model: MODEL, max_tokens: 64000, messages: [{ role: 'user', content: prompt }],
    output_config: { effort: 'high', format: { type: 'json_schema', schema: SCHEMA } }, ...FALLBACK
  }).finalMessage();
  checkStop(msg, 'Structuring');
  return JSON.parse(textOf(msg));
}

const a = args();
const client = new Anthropic();
console.log(`Researching ${a.country} (this can take several minutes)`);
const findings = await gather(client, a);
console.log('\nStructuring the process...');
const gathered = await structure(client, a, findings);
gathered.country = gathered.country || a.country;
gathered.sources = (gathered.sources || []).map(s => Object.assign(s, { official: isOfficialUrl(s.url) }));
gathered.review = {
  status: 'draft', generatedOn: new Date().toISOString().slice(0, 10), generatedBy: `research-country (${MODEL})`,
  scenario: a.scenario, approvedBy: null, approvedOn: null, changes: [], findings
};
const raw = writeGathered(gathered, a.out);
const draft = JSON.parse(JSON.stringify(gathered));
delete draft.review.findings;
draft.review.validation = validateRules(draft);
const files = writeRuleSet(draft, a.out);
console.log(`\nDraft written. Nothing is live until it is approved.
  Send to counsel:   ${files.summary}
  Counsel edits:     ${files.steps}
  Raw gathered copy: ${raw}
  Errors: ${draft.review.validation.errors.length}, points to check: ${draft.review.validation.warnings.length + (draft.openQuestions || []).length}
Then: node approve-rules.mjs ${JSON.stringify(a.country)} --by "Name of approving attorney" [--edits ${path.basename(files.steps)}]`);
