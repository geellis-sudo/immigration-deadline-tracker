// Loads the shared core (../../src) so the researcher validates against the
// exact code the tracker runs.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(here, '..', '..', 'src');
const FILES = ['Config.gs', 'Difficulty.gs', 'Dates.gs', 'Countries.gs', 'Planner.gs', 'Classifier.gs', 'Reminders.gs', 'ApplicantProfile.gs'];

export function loadCore() {
  const ctx = vm.createContext({ console });
  FILES.forEach(f => vm.runInContext(fs.readFileSync(path.join(SRC, f), 'utf8'), ctx, { filename: f }));
  return { ctx, run: (code) => vm.runInContext(code, ctx) };
}

/** A live rule set (with RegExp objects) -> JSON-safe form ({re, flags}). */
export function rulesToJson(rules) {
  return JSON.parse(JSON.stringify(rules, (k, v) => (v instanceof RegExp || (v && v.constructor && v.constructor.name === 'RegExp'))
    ? { re: v.source, flags: v.flags } : v));
}

export function applicantFieldIds() {
  const { run } = loadCore();
  return JSON.parse(JSON.stringify(run('vtApplicantFields_()'))).map(f => f.id);
}
