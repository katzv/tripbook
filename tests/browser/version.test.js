// Tests for G12: the home screen shows when the app itself was last updated.
// IDs match docs/AcceptanceCriteria.md.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { openApp } = require('../harness/browser');

const ROOT = path.join(__dirname, '..', '..');

test('G12.1 version.home.showsUpdated: the home screen shows a small "App updated" line with the date and time', async () => {
  const app = await openApp();
  const el = app.document.getElementById('appUpdated');
  assert.ok(el, 'the line exists on the home screen');
  assert.ok(app.document.getElementById('view-trips').contains(el));
  const stamp = app.run('APP_UPDATED');
  assert.equal(el.textContent, app.run(`appUpdatedLine(${JSON.stringify(stamp)})`));
  assert.match(el.textContent, /^App updated [A-Z][a-z]{2} \d{1,2}, \d{4}, \d{2}:\d{2}$/);
  app.close();
});

test('G12.2 version.line.format: the line uses the app\'s usual date style and 24-hour time', async () => {
  const app = await openApp();
  const line = app.run(`appUpdatedLine(new Date(2027, 0, 2, 15, 50).toISOString())`);
  assert.equal(line, 'App updated Jan 2, 2027, 15:50');
  assert.equal(app.run(`appUpdatedLine('')`), '', 'no stamp, no line');
  app.close();
});

test('G12.3 version.stamp.writesTime: each upload stamps the current time into the app', () => {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tb-')), 'Version.html');
  execFileSync(process.execPath, [path.join(ROOT, 'tools', 'stamp.js'), out, '2027-01-02T13:50:00.000Z']);
  const html = fs.readFileSync(out, 'utf8');
  assert.match(html, /const APP_UPDATED = '2027-01-02T13:50:00.000Z';/);
  assert.ok(fs.readFileSync(path.join(ROOT, '.claspignore'), 'utf8').includes('tools/**'), 'the stamp tool itself is never uploaded');
});
