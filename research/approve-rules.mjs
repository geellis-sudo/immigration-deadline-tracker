#!/usr/bin/env node
// Locks in the reviewed process. Applies counsel's edits from the steps
// sheet (if any), re-checks everything, and records who approved it and when.
// Only an approved process drives timelines, calendar entries and notices.
//
//   node approve-rules.mjs Germany --by "Jane Smith, immigration counsel"
//   node approve-rules.mjs Germany --by "Jane Smith" --edits ../rules/germany.steps.csv --note "Edited per call 12 Jan"
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateRules } from './lib/validate.mjs';
import { writeRuleSet, slug } from './lib/emit.mjs';
import { applyStepsCsv } from './lib/review.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const a = process.argv.slice(2);
const opt = (k) => { const i = a.indexOf('--' + k); return i === -1 ? null : a[i + 1]; };
const country = a[0];
const by = opt('by');
const dir = path.resolve(opt('rules-dir') || path.join(here, '..', 'rules'));
if (!country || !by) {
  console.log('Usage: node approve-rules.mjs <Country> --by "Approver name" [--edits steps.csv] [--note "..."]');
  process.exit(1);
}
const file = path.join(dir, slug(country) + '.json');
if (!fs.existsSync(file)) { console.error('No rule set at ' + file); process.exit(1); }
let json = JSON.parse(fs.readFileSync(file, 'utf8'));
if (json.review.status === 'approved') {
  console.error(`${country} is already approved (by ${json.review.approvedBy} on ${json.review.approvedOn}). Re-run research or export-for-review to start a new review.`);
  process.exit(1);
}
let changes = [];
const edits = opt('edits');
if (edits) {
  const r = applyStepsCsv(json, fs.readFileSync(path.resolve(edits), 'utf8'));
  json = r.json; changes = r.changes;
}
json.review.validation = validateRules(json);
if (json.review.validation.errors.length) {
  console.error('Not approved. Fix these first (in the steps sheet, then run again):');
  json.review.validation.errors.forEach(e => console.error('  - ' + e));
  process.exit(1);
}
json.review = Object.assign(json.review, {
  status: 'approved', approvedBy: by, approvedOn: new Date().toISOString(),
  changes: changes.length ? changes : ['Approved as gathered, no edits.'],
  approvalNote: opt('note') || ''
});
const files = writeRuleSet(json, dir);
fs.appendFileSync(path.join(dir, slug(country) + '.approvals.log'),
  `${json.review.approvedOn}\t${by}\t${changes.length} change(s)\t${opt('note') || ''}\n`);
console.log(`${country} approved by ${by}.`);
changes.forEach(c => console.log('  - ' + c));
console.log(`Live process: ${files.json}
Apps Script: paste ${path.basename(files.gs)} into the tracker project (replace any older copy).
Outlook: RULES_DIR points at ${dir}, so the next run uses it.
Approved summary for the file: ${files.summary}`);
