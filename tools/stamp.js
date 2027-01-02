// Writes the time of this upload into Version.html, shown on the home screen (G12).
// Run before every clasp push: node tools/stamp.js [outputFile] [isoTime]
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const out = process.argv[2] || path.join(__dirname, '..', 'Version.html');
const when = process.argv[3] || new Date().toISOString();
if (isNaN(new Date(when))) { console.error('Not a valid time: ' + when); process.exit(1); }
fs.writeFileSync(out, "<script>\n// Written by tools/stamp.js at each upload. Do not edit by hand.\nconst APP_UPDATED = '" + new Date(when).toISOString() + "';\n</script>\n");
console.log('App update time stamped: ' + new Date(when).toISOString());
