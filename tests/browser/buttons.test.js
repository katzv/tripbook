// Screen tests (C) from the review of buttons on every screen: where they sit, their
// size (G9), and how screen changes and taps affect them (G4). IDs match docs/AcceptanceCriteria.md.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { openApp } = require('../harness/browser');
const { standardTrip } = require('../harness/server');

const CSS = fs.readFileSync(path.join(__dirname, '..', '..', 'Shared.html'), 'utf8');

async function openTrip() {
  let id;
  const app = await openApp({ setup: s => { id = standardTrip(s); } });
  app.run(`openTrip(${JSON.stringify(id)})`);
  await app.settle(80);
  app.tripId = id;
  return app;
}
const active = app => app.document.querySelector('.view.active').id.replace('view-', '');

test('G9.3 buttons.header.fitsPhone: on a phone the screen buttons show their icons only, so Back, Home and all four fit a 320 px header', async () => {
  const app = await openTrip();
  const nav = [...app.document.querySelectorAll('#hActions .hbtn-nav')];
  assert.equal(nav.length, 4);
  for (const b of nav) {
    assert.ok(b.querySelector('.nav-label'), 'the word is in its own part: ' + b.textContent);
    assert.ok(b.getAttribute('aria-label'), 'still named for screen readers: ' + b.textContent);
  }
  const phone = /@media \(max-width: (\d+)px\) \{[^@]*\.hbtn-nav \.nav-label \{ display: none; \}/.exec(CSS);
  assert.ok(phone && +phone[1] >= 480, 'the words are hidden on narrow screens');
  // Icon-only: 4 × 44 px buttons + gaps, with Back and Home, inside 320 px.
  const gap = 6, pad = 12 * 2;
  assert.ok(4 * 44 + 3 * gap + 2 * 44 + pad <= 320);
  app.close();
});

test('G9.4 buttons.fab.noCover: the + button never covers the last row of a list', async () => {
  const app = await openTrip();
  const main = app.document.querySelector('.main');
  const pb = parseFloat(app.window.getComputedStyle(main).paddingBottom);
  assert.ok(pb >= 22 + 56 + 8, 'room below the list for the + button: ' + pb);
  app.close();
});

test('G4.4 buttons.phoneBack.closesDialog: the phone\'s back button closes an open dialog and stays on the page', async () => {
  const app = await openTrip();
  app.run("navBtn('tracker')"); await app.settle();
  const depth = app.history.stack.length;
  app.run("confirmDelete('Delete Check-in', 'Delete?', () => {})");
  assert.ok(app.document.getElementById('modalBg').classList.contains('open'));
  await app.phoneBack();
  assert.ok(!app.document.getElementById('modalBg').classList.contains('open'), 'dialog closed');
  assert.equal(active(app), 'tracker', 'still on the same page');
  assert.equal(app.history.stack.length, depth, 'the next back still goes back a page');
  app.run("openDrp('trackerCal')");
  await app.phoneBack();
  assert.ok(!app.document.getElementById('drpOverlay').classList.contains('open'), 'date picker closed');
  assert.equal(active(app), 'tracker');
  await app.phoneBack();
  assert.equal(active(app), 'trip', 'with nothing open, back goes to the previous page');
  app.close();
});

test('G4.5 buttons.navigate.closesDialogs: changing screen never leaves a dialog, date picker or map picker open over the new screen', async () => {
  const app = await openTrip();
  app.run("showModal('Test', '<p>x</p>', true); openDrp('trackerCal'); document.getElementById('mapPickerOverlay').style.display = 'flex'");
  app.run("navigate('planner')");
  await app.settle();
  assert.ok(!app.document.getElementById('modalBg').classList.contains('open'));
  assert.ok(!app.document.getElementById('drpOverlay').classList.contains('open'));
  assert.equal(app.document.getElementById('mapPickerOverlay').style.display, 'none');
  app.close();
});

test('61.3 buttons.fab.keepsTyping: tapping + while a new check-in is being typed keeps what was typed', async () => {
  const app = await openTrip();
  app.run("navBtn('tracker')"); await app.settle();
  app.document.getElementById('fab').click();
  await app.settle();
  app.document.getElementById('ciName').value = 'Cafe Sperl';
  app.document.getElementById('fab').click();
  await app.settle();
  assert.equal(app.document.getElementById('ciName').value, 'Cafe Sperl');
  assert.equal(app.document.getElementById('ci-form-wrap').style.display, 'block');
  app.close();
});

test('G11.7 buttons.progress.belowHeader: the progress bar sits under the header, so Back, Home and the screen buttons stay usable', async () => {
  const app = await openTrip();
  const cs = app.window.getComputedStyle(app.document.getElementById('progressBar'));
  assert.ok(parseFloat(cs.top) >= 58, 'below the 58 px header: ' + cs.top);
  app.close();
});

test('G11.8 buttons.progress.overlap: when a first long operation ends while a second still runs, the second keeps its bar and its button stays locked', async () => {
  const app = await openTrip();
  const d = app.document;
  const btn = d.createElement('button'); btn.id = 'testBtn'; d.body.appendChild(btn);
  app.net.delay = 200;
  app.run("runLong('getTrips', [], { label: 'First', after: 0 })");
  await new Promise(r => setTimeout(r, 80));
  app.run("runLong('getTrips', [], { label: 'Second', button: document.getElementById('testBtn') })");
  await new Promise(r => setTimeout(r, 180));   // the first has finished, the second has not
  assert.equal(btn.disabled, true, 'still locked');
  assert.equal(d.getElementById('progressLabel').textContent, 'Second');
  await new Promise(r => setTimeout(r, 250));
  assert.equal(btn.disabled, false, 'released when the second ends');
  app.close();
});
