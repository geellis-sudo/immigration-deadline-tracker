#!/usr/bin/env node
// Turns a rule set gathered by Claude in a chat (research-visa-country skill)
// into the same DRAFT review packet research-country.mjs produces.
//
//   node import-rules.mjs gathered.json [--scenario "..."] [--out ../rules]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateRules, isOfficialUrl } from './lib/validate.mjs';
import { writeRuleSet, writeGathered } from './lib/emit.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const a = process.argv.slice(2);
const opt = (k, d) => { const i = a.indexOf('--' + k); return i === -1 ? d : a[i + 1]; };
if (!a[0]) { console.log('Usage: node import-rules.mjs gathered.json [--scenario "..."] [--out dir]'); process.exit(1); }
const out = path.resolve(opt('out', path.join(here, '..', 'rules')));
const gathered = JSON.parse(fs.readFileSync(path.resolve(a[0]), 'utf8'));
gathered.sources = (gathered.sources || []).map(s => Object.assign(s, { official: isOfficialUrl(s.url) }));
gathered.review = {
  status: 'draft', generatedOn: new Date().toISOString().slice(0, 10), generatedBy: 'research-visa-country skill (Claude chat)',
  scenario: opt('scenario', gathered.scenario || ''), approvedBy: null, approvedOn: null, changes: []
};
delete gathered.scenario;
const raw = writeGathered(gathered, out);
const draft = JSON.parse(JSON.stringify(gathered));
draft.review.validation = validateRules(draft);
const files = writeRuleSet(draft, out);
console.log(`Draft written (not live).\n  Send to counsel: ${files.summary}\n  Counsel edits:   ${files.steps}\n  Raw copy:        ${raw}\n` +
  `  Errors: ${draft.review.validation.errors.length}${draft.review.validation.errors.map(e => '\n    - ' + e).join('')}`);
