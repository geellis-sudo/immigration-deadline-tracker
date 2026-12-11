// Bundles the Google version into ONE file to paste into Apps Script.
// Run: node tools/build-single-file.js   ->  dist/VisaTracker.gs (+ dist/appsscript.json)
const fs = require('fs'), path = require('path');
const src = path.join(__dirname, '..', 'src'), out = path.join(__dirname, '..', 'dist');
const ORDER = ['Config.gs', 'Difficulty.gs', 'Dates.gs', 'Countries.gs', 'Planner.gs', 'Classifier.gs', 'Reminders.gs',
               'ApplicantProfile.gs', 'GoogleAdapters.gs', 'Main.gs', 'FormsAndProfile.gs', 'Ui.gs'];
const extra = fs.readdirSync(src).filter(f => f.endsWith('.gs') && !ORDER.includes(f));
if (extra.length) throw new Error('Add to ORDER: ' + extra.join(', '));
fs.mkdirSync(out, { recursive: true });
const head = '/**\n * Visa Tracker, single-file edition. Paste this whole file into Code.gs.\n' +
  ' * Paste into the Visa Tracker spreadsheet (Extensions > Apps Script), then use the Visa Tracker menu.\n' +
  ' * Built ' + new Date().toISOString().slice(0, 10) + ' from src/ by tools/build-single-file.js.\n */\n\n';
fs.writeFileSync(path.join(out, 'VisaTracker.gs'), head + ORDER.map(f =>
  '// ===== ' + f + ' =====\n' + fs.readFileSync(path.join(src, f), 'utf8').trim() + '\n').join('\n'));
fs.copyFileSync(path.join(src, 'appsscript.json'), path.join(out, 'appsscript.json'));
console.log('Wrote dist/VisaTracker.gs and dist/appsscript.json');
