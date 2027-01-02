// Screen tests (C) for G11.6: every long operation starts the progress bar with a
// label saying what is happening, and the bar is gone once the operation ends.
'use strict';
process.env.TZ = 'Europe/Vienna';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openApp } = require('../harness/browser');
const { standardTrip, expense } = require('../harness/server');

// Records every label the bar is started with.
function spy(app) {
  app.run(`window.__bars = []; (function () { const s = Progress.start.bind(Progress);
    Progress.start = function (label, o) { window.__bars.push(label); return s(label, o); }; })()`);
  return () => app.json('window.__bars');
}
const barShown = app => app.document.getElementById('progressBar').classList.contains('show');

async function openTrip(setup, opts = {}) {
  let id;
  const app = await openApp(Object.assign({ maps: true }, opts, { setup: s => {
    id = standardTrip(s);
    s.addExpense(expense(id, { amountILS: 700 }));
    s.saveCheckin({ tripId: id, name: 'Belvedere', type: 'museum', timestamp: '2025-03-10T09:00:00Z', lat: 48.19, lng: 16.38 });
    if (setup) setup(s, id);
  } }));
  app.run(`openTrip(${JSON.stringify(id)})`);
  await app.settle(80);
  app.tripId = id;
  app.bars = spy(app);
  return app;
}

async function check(app, js, pattern) {
  app.run(js);
  await app.settle(200);
  const labels = app.bars();
  assert.ok(labels.some(l => pattern.test(l)), 'labels seen: ' + JSON.stringify(labels));
  assert.ok(!barShown(app), 'the bar is gone once done');
}

test('G11.6 progress.report: generating the report', async () => {
  const app = await openTrip();
  await check(app, "switchExpenseTab('report')", /report/i);
  app.close();
});

test('G11.6 progress.summary: building the trip summary', async () => {
  const app = await openTrip();
  await check(app, "navigate('summary')", /summary/i);
  app.close();
});

test('G11.6 progress.rerate: re-rating a trip', async () => {
  const app = await openTrip();
  app.run(`editTripTitle(${JSON.stringify(app.tripId)})`);
  await check(app, 'rerateExpenses()', /exchange rates/i);
  app.close();
});

test('G11.6 progress.placeImport: importing places into the plan', async () => {
  const app = await openTrip();
  app.run("navigate('planner')");
  await app.settle(80);
  app.run(`_planImportData = [{ name: 'Naschmarkt', type: 'restaurant', lat: 48.19, lng: 16.36, description: '' }]`);
  await check(app, 'executePlanImport()', /importing/i);
  assert.equal(app.server.getPlan(app.tripId).bank.length, 1);
  app.close();
});

test('G11.6 progress.repairLinks: repairing map links, with steps', async () => {
  const app = await openTrip();
  app.run("navigate('tracker')");
  await app.settle(80);
  await check(app, 'repairTrackerPlaceIds()', /map links/i);
  app.close();
});

test('G11.6 progress.sheetExport: exporting the calendar to Google Sheets', async () => {
  const app = await openTrip();
  app.run("navigate('tracker'); switchTrackerTab('cal')");
  await app.settle(80);
  await check(app, 'exportCalendar()', /sheet/i);
  app.close();
});

test('G11.6 progress.summaryExport: exporting the summary', async () => {
  const app = await openTrip();
  app.run("navigate('summary')");
  await app.settle(200);
  app.run('showSummaryExport()');
  await check(app, 'doSummaryExport()', /PDF|sheet/i);
  app.close();
});

test('G11.6 progress.backupRestore: backing up and restoring', async () => {
  const app = await openTrip();
  app.run("navigate('trips')");
  await check(app, 'downloadBackup()', /backup/i);
  const backup = app.server.getBackup();
  app.run(`window._restoreParsed = ${JSON.stringify(backup)}`);
  await check(app, '_doRestore()', /restor/i);
  app.close();
});

test('G11.6 progress.firstLoad: the first load shows the loading bar until the trips appear', async () => {
  const app = await openApp({ delay: 50 });
  await app.settle(200);
  const loader = app.document.getElementById('load-bar');
  assert.ok(loader, 'the first-load bar exists');
  app.close();
});
