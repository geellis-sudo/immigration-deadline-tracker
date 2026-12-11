// Tests the review pipeline without calling any API: validation, counsel
// edits, approval, and that only the approved process drives the plan.
// Run: node tests/research-test.mjs
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { validateRules } from '../research/lib/validate.mjs';
import { applyStepsCsv, stepsCsv, summaryHtml } from '../research/lib/review.mjs';
import { loadCore } from '../research/lib/core.mjs';

const require = createRequire(import.meta.url);
const { parseCsv, toCsv } = require('../outlook/lib/csv.js');
const here = path.dirname(fileURLToPath(import.meta.url));
const R = path.join(here, '..', 'research');
let pass = 0;
const t = (name, fn) => { fn(); pass++; console.log('ok   ' + name); };

const base = JSON.parse(fs.readFileSync(path.join(here, '..', 'rules', 'switzerland.json'), 'utf8'));

t('Shipped Swiss review copy is a valid DRAFT', () => {
  assert.strictEqual(base.review.status, 'draft');
  assert.deepStrictEqual(validateRules(base).errors, []);
});
t('Validation catches broken references, bad regex, unofficial-only sources', () => {
  const bad = JSON.parse(JSON.stringify(base));
  bad.steps[1].when = { from: 'nope', days: 3, businessDays: false };
  bad.email.signals[0].pattern = '(unclosed';
  bad.sources = [{ url: 'https://some-law-firm.example/blog' }];
  const v = validateRules(bad);
  assert.ok(v.errors.some(e => /not a step or anchor/.test(e)));
  assert.ok(v.errors.some(e => /invalid pattern/.test(e)));
  assert.ok(v.errors.some(e => /No official government source/.test(e)));
});
t('Steps sheet round-trips with no changes', () => {
  const { changes, json } = applyStepsCsv(base, stepsCsv(base));
  assert.deepStrictEqual(changes, []);
  assert.strictEqual(json.steps.length, base.steps.length);
});
t('Counsel edits: retime, drop, add, comment; summary shows draft banner', () => {
  const rows = parseCsv(stepsCsv(base)).filter(r => r.length > 1);
  const C = Object.fromEntries(rows[0].map((h, i) => [h.replace(/^\uFEFF/, ''), i]));
  for (const r of rows) {
    if (r[0] === 'register') { r[C.timing_days] = '10'; r[C.counsel_comment] = 'Zurich asks for 10 days in practice'; }
    if (r[0] === 'l_cap') r[C.include] = 'no';
    if (r[0] === 'extension') r[C.critical] = 'yes';
  }
  const add = rows[0].map(() => '');
  Object.assign(add, { [C.step_id]: 'tax_registration', [C.include]: 'yes', [C.title]: 'Register for source tax',
    [C.what_to_do]: 'Employer registers the employee for source tax', [C.difficulty]: 'simple', [C.timing_days]: '7', [C.timing_from]: 'register' });
  rows.push(add);
  const { json, changes } = applyStepsCsv(base, toCsv(rows));
  assert.ok(changes.some(c => /Edited "Register with the residents' office.*14 days after.*10 days after/.test(c)));
  assert.ok(changes.some(c => /Removed step "L permit 24-month/.test(c)));
  assert.ok(changes.some(c => /Edited "File permit extension.*marked CRITICAL/.test(c)));
  assert.ok(json.steps.find(x => x.id === 'register').critical, 'critical flag survives the round trip');
  assert.ok(changes.some(c => /Added step "Register for source tax"/.test(c)));
  assert.deepStrictEqual(validateRules(json).errors, []);
  assert.ok(/DRAFT FOR COUNSEL REVIEW/.test(summaryHtml(base)));
});
t('approve-rules: records approver, applies edits, the approved version drives the plan', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vt-'));
  for (const f of fs.readdirSync(path.join(here, '..', 'rules'))) if (f.startsWith('switzerland')) fs.copyFileSync(path.join(here, '..', 'rules', f), path.join(dir, f));
  const rows = parseCsv(fs.readFileSync(path.join(dir, 'switzerland.steps.csv'), 'utf8')).filter(r => r.length > 1);
  const td = rows[0].findIndex(h => /timing_days/.test(h));
  for (const r of rows) if (r[0] === 'register') r[td] = '10';
  fs.writeFileSync(path.join(dir, 'edited.csv'), toCsv(rows));
  execFileSync('node', [path.join(R, 'approve-rules.mjs'), 'Switzerland', '--by', 'A. Counsel', '--edits', path.join(dir, 'edited.csv'), '--rules-dir', dir]);
  const j = JSON.parse(fs.readFileSync(path.join(dir, 'switzerland.json'), 'utf8'));
  assert.strictEqual(j.review.status, 'approved'); assert.strictEqual(j.review.approvedBy, 'A. Counsel');
  assert.ok(/APPROVED by A\. Counsel/.test(fs.readFileSync(path.join(dir, 'switzerland.summary.html'), 'utf8')));
  assert.ok(fs.readFileSync(path.join(dir, 'switzerland.approvals.log'), 'utf8').includes('A. Counsel'));
  const { run } = loadCore();
  run(`VT_JSON_RULES['Switzerland'] = ${JSON.stringify(j)}`);
  const due = run(`(function(){var m=vtNewMatter_('A','Switzerland'); m.route='L_permit'; m.targetStart='2027-06-01';
    return vtBuildPlan_(vtCountryRules_('Switzerland'), m).filter(function(p){return p.id==='register';})[0].due;})()`);
  assert.strictEqual(due, '2027-06-11', 'counsel\'s 10-day registration window is what the calendar uses');
  // Approving twice is refused.
  assert.throws(() => execFileSync('node', [path.join(R, 'approve-rules.mjs'), 'Switzerland', '--by', 'X', '--rules-dir', dir], { stdio: 'pipe' }));
});
t('import-rules: a chat-gathered rule set becomes a DRAFT review packet', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vt-'));
  const g = JSON.parse(JSON.stringify(base)); delete g.review; g.country = 'Testland'; g.code = 'TL';
  fs.writeFileSync(path.join(dir, 'g.json'), JSON.stringify(g));
  execFileSync('node', [path.join(R, 'import-rules.mjs'), path.join(dir, 'g.json'), '--out', dir]);
  const j = JSON.parse(fs.readFileSync(path.join(dir, 'testland.json'), 'utf8'));
  assert.strictEqual(j.review.status, 'draft');
  assert.ok(fs.existsSync(path.join(dir, 'testland.summary.html')) && fs.existsSync(path.join(dir, 'testland.steps.csv')));
  assert.ok(fs.existsSync(path.join(dir, 'Country_Testland.gs')));
});
console.log(`\n${pass} passed`);
