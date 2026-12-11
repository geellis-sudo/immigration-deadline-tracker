// Copies the shared, provider-neutral core from ../src into ./core-gs so the
// Outlook package can be deployed on its own (Azure Functions zip deploy).
const fs = require('fs'), path = require('path');
const { CORE_FILES } = require('./lib/core');
const from = path.join(__dirname, '..', 'src'), to = path.join(__dirname, 'core-gs');
fs.mkdirSync(to, { recursive: true });
CORE_FILES.forEach(f => fs.copyFileSync(path.join(from, f), path.join(to, f)));
console.log('Copied ' + CORE_FILES.length + ' core files to core-gs/');
