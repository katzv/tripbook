// Screen tests (C) for navigation (G4), progress (G11), offline entry (G2, 4, 51.2),
// instant saves (P1, P2) and notices about replaced changes (D7). IDs match docs/AcceptanceCriteria.md.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openApp } = require('../harness/browser');
const { standardTrip, expense } = require('../harness/server');

async function openTrip(opts = {}, setup) {
  let id;
  const app = await openApp(Object.assign({ setup: s => { id = standardTrip(s); if (setup) setup(s, id); } }, opts));
  app.run(`openTrip(${JSON.stringify(id)})`);
  await app.settle(80);
  app.tripId = id;
  return app;
}

function active(app) { return app.document.querySelector('.view.active').id.replace('view-', ''); }
function visible(el) { return !!el && !el.classList.contains('hide') && el.style.display !== 'none'; }

async function fillExpense(app, { name = 'Lunch', amount = '100', currency = 'EUR', type = 'Meals', date = '2025-03-10' } = {}) {
  app.run('showAddExpense()');
  await app.settle();
  const d = app.document;
  d.getElementById('fDate').value = date;
  d.getElementById('fName').value = name;
  d.getElementById('fType').value = type;
  d.getElementById('fCurrency').value = currency;
  d.getElementById('fAmount').value = amount;
  app.run('scheduleRate()');
  await app.settle(20);
}

// ---- G4 navigation ----

test('G4.1 nav.back.returnsToPrevious: Tracker → Planner → Back returns to the Tracker', async () => {
  const app = await openTrip();
  app.run("navBtn('tracker')"); await app.settle();
  app.run("navBtn('planner')"); await app.settle();
  app.run('goBack()'); await app.settle();
  assert.equal(active(app), 'tracker');
  app.run('goBack()'); await app.settle();
  assert.equal(active(app), 'trip');
  app.close();
});

test('G4.1 nav.back.fromForm: Back from the expense form returns to the list it was opened from', async () => {
  const app = await openTrip();
  app.run('showAddExpense()'); await app.settle();
  app.run('goBack()'); await app.settle();
  assert.equal(active(app), 'trip');
  app.close();
});

test('G4.2 nav.home.visibleExceptTripList: the home button shows on every page except the trip list', async () => {
  const app = await openTrip();
  const home = () => app.document.getElementById('hHome');
  for (const v of ['trip', 'tracker', 'planner']) {
    app.run(`navBtn('${v}')`); await app.settle();
    assert.ok(visible(home()), 'home shown on ' + v);
  }
  app.run('showAddExpense()'); await app.settle();
  assert.ok(visible(home()), 'home shown on the expense form');
  app.run("navigate('trips')"); await app.settle();
  assert.ok(!visible(home()), 'no home button on the trip list');
  app.close();
});

test('G4.2 nav.home.opensTripList: the home button opens the trip list', async () => {
  const app = await openTrip();
  app.run("navBtn('planner')"); await app.settle();
  app.document.getElementById('hHome').click(); await app.settle();
  assert.equal(active(app), 'trips');
  app.close();
});

test('G4.3 nav.phoneBack: the phone\'s back button does the same as the app\'s Back', async () => {
  const app = await openTrip();
  app.run("navBtn('tracker')"); await app.settle();
  app.run("navBtn('planner')"); await app.settle();
  await app.phoneBack();
  assert.equal(active(app), 'tracker');
  await app.phoneBack();
  assert.equal(active(app), 'trip');
  app.close();
});

// ---- P1 switching screens ----

test('P1.2 perf.switch.noServerCall: switching Expenses ↔ Plan ↔ Track a second time makes no server call', async () => {
  const app = await openTrip();
  for (const v of ['planner', 'tracker', 'trip']) { app.run(`navBtn('${v}')`); await app.settle(60); }
  const before = app.calls.length;
  for (const v of ['planner', 'tracker', 'trip', 'planner']) { app.run(`navBtn('${v}')`); }
  assert.equal(app.calls.length, before, 'no call while switching: ' + app.calls.slice(before).map(c => c.name));
  app.close();
});

// ---- G11 progress ----

function bar(app) { return app.document.getElementById('progressBar'); }
function barShown(app) { const b = bar(app); return !!b && b.classList.contains('show'); }

function startImport(app) {
  app.run('showImportJson()');
  const json = JSON.stringify({ title: 'Imported', country: 'Austria', currency: 'EUR', startDate: '2025-03-09', endDate: '2025-03-15',
    expenses: [{ date: '2025-03-10', description: 'Lunch', type: 'Meals', amount: 100, currency: 'EUR' }] });
  app.run(`_parseAndPreviewImport(${JSON.stringify(json)})`);
  app.document.querySelector('#importBtnRow .btn-primary').click();
}

test('G11.1/G11.2 progress.shownDuringImport / progress.label: a slow import shows a labelled bar until the trip appears', async () => {
  const app = await openApp({ delay: 1600 });
  startImport(app);
  await new Promise(r => setTimeout(r, 1250));
  assert.ok(barShown(app), 'bar shown after a second');
  assert.match(bar(app).textContent, /exchange rates/i);
  await new Promise(r => setTimeout(r, 600));
  await app.settle();
  assert.ok(!barShown(app), 'bar gone when done');
  assert.match(app.text(), /Imported/);
  app.close();
});

test('G11.3 progress.hiddenOnError: when the operation fails the bar goes and the error shows', async () => {
  const app = await openApp({ delay: 1300, failing: ['importFromJson'] });
  startImport(app);
  await new Promise(r => setTimeout(r, 1150));
  assert.ok(barShown(app));
  await new Promise(r => setTimeout(r, 400));
  await app.settle();
  assert.ok(!barShown(app));
  assert.match(app.document.getElementById('toast').textContent, /failed/i);
  app.close();
});

test('G11.4 progress.buttonDisabled: while the bar shows, the button that started it cannot be pressed again', async () => {
  const app = await openApp({ delay: 1300 });
  startImport(app);
  const btn = app.document.querySelector('#importBtnRow .btn-primary');
  assert.ok(!btn || btn.disabled, 'the import button is disabled or gone');
  app.close();
});

test('G11.5 progress.noneWhenQuick: an operation that finishes within a second shows no bar', async () => {
  const app = await openApp({ delay: 200 });
  let seen = false;
  const w = app.window;
  const obs = new w.MutationObserver(() => { if (barShown(app)) seen = true; });
  obs.observe(w.document.body, { attributes: true, subtree: true, childList: true });
  startImport(app);
  await new Promise(r => setTimeout(r, 1200));
  assert.equal(seen, false);
  app.close();
});

// ---- G2 offline entry, P2 instant saves, 4 sync problems ----

function expenseCardText(app) {
  return Array.from(app.document.querySelectorAll('#expenseList .exp-card')).map(c => c.textContent.replace(/\s+/g, ' ').trim());
}

test('G2.1 offline.save.queues: saving an expense offline works, and it is listed as waiting to sync', async () => {
  const app = await openTrip();
  app.goOffline();
  await fillExpense(app);
  app.run('saveExpense()');
  await app.settle(60);
  assert.equal(active(app), 'trip');
  const cards = expenseCardText(app);
  assert.equal(cards.length, 1);
  assert.match(cards[0], /Lunch/);
  assert.match(cards[0], /waiting to sync/i);
  assert.equal(app.server.getExpenses(app.tripId).length, 0);
  app.close();
});

test('G2.2 offline.reconnect.syncs: when the network returns, waiting entries are sent by themselves and the mark disappears', async () => {
  const app = await openTrip();
  app.goOffline();
  await fillExpense(app);
  app.run('saveExpense()');
  await app.settle(60);
  app.goOnline();
  await app.settle(150);
  assert.equal(app.server.getExpenses(app.tripId).length, 1);
  const cards = expenseCardText(app);
  assert.equal(cards.length, 1);
  assert.doesNotMatch(cards[0], /waiting to sync/i);
  app.close();
});

test('G2.3 offline.reload.keepsQueue: entries made offline survive closing and reopening the app, then sync', async () => {
  const app = await openTrip();
  app.goOffline();
  await fillExpense(app);
  app.run('saveExpense()');
  await app.settle(60);
  const storage = app.storage();
  const server = app.server, tripId = app.tripId;
  assert.equal(JSON.parse(storage.tripbook_outbox || '[]').length, 1, 'kept on the device');
  app.close();
  const again = await openApp({ server, storage });
  await again.settle(150);
  assert.equal(server.getExpenses(tripId).length, 1);
  assert.equal(JSON.parse(again.storage().tripbook_outbox || '[]').length, 0);
  again.close();
});

test('G2.4/28.3 offline.expense.ratedAfterSync: an expense saved offline gets its date\'s rate and the fee after sync', async () => {
  const app = await openTrip();
  app.goOffline();
  await fillExpense(app, { date: '2025-03-10' });
  app.run('saveExpense()');
  await app.settle(60);
  app.goOnline();
  await app.settle(150);
  const [e] = app.server.getExpenses(app.tripId);
  assert.deepEqual([e.rate, e.amountILS], [3.95, 398.95]);
  app.close();
});

test('51.2 checkin.offline.queues: a check-in made offline is listed as waiting, then synced', async () => {
  const app = await openTrip();
  app.run("navBtn('tracker')"); await app.settle();
  app.goOffline();
  app.run('showCheckinForm()'); await app.settle();
  app.document.getElementById('ciName').value = 'Belvedere';
  app.run('saveCheckinUI()');
  await app.settle(60);
  assert.match(app.document.getElementById('ciList').textContent, /Belvedere[\s\S]*waiting to sync/i);
  assert.equal(app.server.loadCheckins(app.tripId).length, 0);
  app.goOnline();
  await app.settle(150);
  assert.equal(app.server.loadCheckins(app.tripId).length, 1);
  assert.doesNotMatch(app.document.getElementById('ciList').textContent, /waiting to sync/i);
  app.close();
});

test('P2.1 perf.save.showsBeforeServer: after Save the entry is in the list at once, before the server answers', async () => {
  const app = await openTrip();
  app.net.delay = 400;   // the server is slow from here on
  await fillExpense(app, { name: 'Quick', currency: 'ILS' });
  app.run('saveExpense()');
  await new Promise(r => setTimeout(r, 30));
  assert.equal(active(app), 'trip');
  assert.match(expenseCardText(app).join('|'), /Quick/);
  await new Promise(r => setTimeout(r, 800));
  assert.equal(app.server.getExpenses(app.tripId).length, 1);
  app.close();
});

test('P2.2/4.1 perf.save.failureVisible / offline.reject.keepsEntry: a save the server rejects stays in the list, marked failed with the reason', async () => {
  const app = await openTrip({ failing: ['addExpense'] });
  await fillExpense(app, { name: 'Rejected', currency: 'ILS' });
  app.run('saveExpense()');
  await app.settle(80);
  const card = expenseCardText(app).find(t => /Rejected/.test(t));
  assert.ok(card, 'the entry did not disappear');
  assert.match(card, /not saved/i);
  assert.match(card, /addExpense failed/);
  assert.match(app.document.getElementById('toast').textContent, /not saved|failed/i);
  app.close();
});

test('4.3 offline.failed.retryOrDiscard: a failed entry can be retried, and is removed only after it is saved or deleted', async () => {
  const app = await openTrip({ failing: ['addExpense'] });
  await fillExpense(app, { name: 'Retry me', currency: 'ILS' });
  app.run('saveExpense()');
  await app.settle(80);
  const retry = () => app.document.querySelector('#expenseList .sync-retry');
  assert.ok(retry(), 'a Retry button is shown');
  retry().click();
  await app.settle(80);
  assert.ok(retry(), 'still failing: kept');
  assert.match(expenseCardText(app).join('|'), /Retry me/);
  app.close();

  const ok = await openTrip({ failing: ['addExpense'] });
  await fillExpense(ok, { name: 'Discard me', currency: 'ILS' });
  ok.run('saveExpense()');
  await ok.settle(80);
  ok.document.querySelector('#expenseList .sync-discard').click();
  await ok.settle();
  const modal = ok.document.querySelector('#modalBg.open .modal');
  assert.ok(modal, 'deleting asks for confirmation');
  Array.from(modal.querySelectorAll('button')).find(b => /Delete$/.test(b.textContent.trim())).click();
  await ok.settle();
  assert.equal(expenseCardText(ok).length, 0);
  assert.equal(JSON.parse(ok.storage().tripbook_outbox || '[]').length, 0);
  ok.close();
});

test('4.3 offline.failed.retrySucceeds: retrying once the server accepts it saves the entry and clears the mark', async () => {
  const app = await openTrip({ offline: false });
  app.goOffline();
  await fillExpense(app, { name: 'Later', currency: 'ILS' });
  app.run('saveExpense()');
  await app.settle(60);
  app.net.offline = false; // back online, but no "online" event yet
  app.document.querySelector('#expenseList .sync-retry').click();
  await app.settle(120);
  assert.equal(app.server.getExpenses(app.tripId).length, 1);
  assert.doesNotMatch(expenseCardText(app).join('|'), /waiting|not saved/i);
  app.close();
});

test('4.2/D7.4 offline.conflict.notifies: an offline edit that reaches the server after someone else\'s change tells the user', async () => {
  const app = await openTrip({}, (s, id) => s.addExpense(expense(id, { expense: 'Original', amount: 50, currency: 'ILS', amountILS: 50, rate: 1, rateSource: 'same', by: 'other-device' })));
  app.run(`editExpense(${JSON.stringify(app.server.getExpenses(app.tripId)[0].id)})`);
  await app.settle();
  app.goOffline();
  app.document.getElementById('fName').value = 'Mine';
  app.run('saveExpense()');
  await app.settle(60);
  const e = app.server.getExpenses(app.tripId)[0];
  app.server.updateExpense(Object.assign({}, e, { expense: 'Theirs', by: 'other-device', basedOn: e.rev }));
  app.goOnline();
  await app.settle(150);
  assert.match(app.document.getElementById('toast').textContent, /someone else|another device|replaced/i);
  app.close();
});

test('D7.1 concurrency.loserNotified: a device whose change was replaced is told when it next opens the trip', async () => {
  const app = await openTrip();
  const dev = app.run('deviceId()');
  const id = app.tripId;
  const eid = app.server.addExpense(expense(id, { expense: 'Mine', by: dev })).id;
  const v = app.server.getExpenses(id)[0];
  app.server.updateExpense(expense(id, { id: eid, expense: 'Mine, edited', by: dev, basedOn: v.rev }));
  app.server.updateExpense(expense(id, { id: eid, expense: 'Theirs', by: 'other-device', basedOn: v.rev }));
  app.run("navigate('trips')"); await app.settle();
  app.run(`openTrip(${JSON.stringify(id)})`); await app.settle(80);
  assert.match(app.document.getElementById('toast').textContent, /Mine, edited[\s\S]*replaced/);
  app.close();
});

test('D7.2 concurrency.deletedWhileEditing: saving an expense someone else deleted tells the user, and it stays deleted', async () => {
  const app = await openTrip({}, (s, id) => s.addExpense(expense(id, { expense: 'Gone' })));
  const eid = app.server.getExpenses(app.tripId)[0].id;
  app.run(`editExpense(${JSON.stringify(eid)})`);
  await app.settle();
  app.server.deleteExpense(eid, app.tripId);
  app.document.getElementById('fName').value = 'Edited';
  app.run('saveExpense()');
  await app.settle(80);
  assert.match(app.document.getElementById('toast').textContent, /deleted/i);
  assert.equal(app.server.getExpenses(app.tripId).length, 0);
  assert.doesNotMatch(expenseCardText(app).join('|'), /Edited/);
  app.close();
});

test('P1.1 perf.switch.fast: with a trip loaded, each switch Expenses ↔ Plan ↔ Track takes 0.3 s or less, 10 times in a row', async () => {
  const app = await openTrip();
  for (const v of ['planner', 'tracker', 'trip']) { app.run(`navBtn('${v}')`); await app.settle(60); }
  const times = [];
  for (let i = 0; i < 10; i++) {
    for (const v of ['planner', 'tracker', 'trip']) {
      const t0 = process.hrtime.bigint();
      app.run(`navBtn('${v}')`);
      times.push(Number(process.hrtime.bigint() - t0) / 1e6);
    }
  }
  assert.ok(Math.max(...times) <= 300, 'slowest switch ' + Math.max(...times).toFixed(1) + ' ms');
  app.close();
});

// ---- Code review fixes: entries changed or deleted while their first save is on its way ----

const localId = app => app.json("outboxItems().map(i => i.clientId)")[0];
const until = ms => new Promise(r => setTimeout(r, ms));

test('G2.5/P2.1 offline.editWhileSending: editing a new expense while its first save is on its way saves the edit', async () => {
  const app = await openTrip();
  app.net.delay = 300;
  await fillExpense(app, { name: 'Ten', amount: '10', currency: 'ILS' });
  app.run('saveExpense()');
  await until(50);
  app.run(`editExpense(${JSON.stringify(localId(app))})`);
  app.document.getElementById('fAmount').value = '100';
  app.run('scheduleRate(); saveExpense()');
  await until(1200);
  await app.settle(100);
  const list = app.server.getExpenses(app.tripId);
  assert.equal(list.length, 1);
  assert.deepEqual([list[0].amount, list[0].amountILS], [100, 100]);
  assert.equal(app.json('outboxItems()').length, 0);
  app.close();
});

test('G2.5 offline.editAfterSync: a form opened on an entry that syncs meanwhile saves as an edit, not a second copy', async () => {
  const app = await openTrip();
  app.goOffline();
  await fillExpense(app, { name: 'Ten', amount: '10', currency: 'ILS' });
  app.run('saveExpense()');
  await app.settle(50);
  app.run(`editExpense(${JSON.stringify(localId(app))})`);
  app.goOnline();
  await app.settle(150);
  assert.equal(app.server.getExpenses(app.tripId).length, 1, 'synced meanwhile');
  app.document.getElementById('fAmount').value = '20';
  app.run('scheduleRate(); saveExpense()');
  await app.settle(150);
  const list = app.server.getExpenses(app.tripId);
  assert.equal(list.length, 1);
  assert.equal(list[0].amount, 20);
  app.close();
});

test('G2.6 offline.deleteWhileSending: deleting a new expense while its first save is on its way leaves nothing behind', async () => {
  const app = await openTrip();
  app.net.delay = 300;
  await fillExpense(app, { name: 'Oops', amount: '10', currency: 'ILS' });
  app.run('saveExpense()');
  await until(50);
  app.run(`S.currentExpenseId = ${JSON.stringify(localId(app))}; doDeleteExpense()`);
  await until(1200);
  await app.settle(100);
  assert.equal(app.server.getExpenses(app.tripId).length, 0);
  app.run('S._expTrip = null; loadExpenses(true)');
  await until(700);
  assert.ok(!app.text().includes('Oops'));
  app.close();
});

test('G2.6 offline.checkinDeleteWhileSending: the same holds for a check-in', async () => {
  const app = await openTrip();
  app.run("navigate('tracker'); showCheckinForm()");
  await app.settle(50);
  app.net.delay = 300;
  app.document.getElementById('ciName').value = 'Oops cafe';
  app.run('saveCheckinUI()');
  await until(50);
  app.run(`doDeleteCheckin(${JSON.stringify(localId(app))})`);
  await until(1200);
  await app.settle(100);
  assert.equal(app.server.loadCheckins(app.tripId).length, 0);
  app.close();
});

test('44.2 report.freshAfterChange: the report shows a new expense when it is opened again', async () => {
  const app = await openTrip({}, (s, id) => s.addExpense(expense(id, { amountILS: 1000 })));
  app.run("switchExpenseTab('report')"); await app.settle(100);
  assert.match(app.document.getElementById('reportContent').textContent, /1,000/);
  app.run("switchExpenseTab('list')");
  await fillExpense(app, { name: 'More', amount: '500', currency: 'ILS' });
  app.run('saveExpense()');
  await app.settle(200);
  app.run("switchExpenseTab('report')"); await app.settle(100);
  assert.match(app.document.getElementById('reportContent').textContent, /1,500/);
  app.close();
});

test('26.2/28.2 expense.edit.keepsRate: editing only the note of a rated expense keeps its rate and value, even with no rate service', async () => {
  const app = await openTrip({ serverOptions: { outage: true } }, (s, id) =>
    s.addExpense(expense(id, { amount: 100, currency: 'EUR', amountILS: 398.95, rate: 3.95, rateSource: 'historical', rateDate: '2025-03-10' })));
  app.run('S.defaultRates = {}');
  const eid = app.server.getExpenses(app.tripId)[0].id;
  app.run(`editExpense(${JSON.stringify(eid)})`);
  app.document.getElementById('fNotes').value = 'Booking 123';
  app.run('saveExpense()');
  await app.settle(150);
  const e = app.server.getExpenses(app.tripId)[0];
  assert.deepEqual([e.info3, e.amountILS, e.rate, e.rateSource], ['Booking 123', 398.95, 3.95, 'historical']);
  app.close();
});

test('107.4 summary.export.thisTripOnly: after switching trips, the export holds only the open trip\'s check-ins', async () => {
  let a, b;
  const app = await openApp({ setup: s => {
    a = standardTrip(s, { title: 'A' });
    b = standardTrip(s, { title: 'B' });
    s.saveCheckin({ tripId: a, name: 'Only in A', type: 'place', timestamp: '2025-03-10T10:00', lat: 48.2, lng: 16.37 });
  } });
  app.run(`openTrip(${JSON.stringify(a)}); navigate('tracker'); switchTrackerTab('cal')`);
  await app.settle(150);
  assert.ok(app.json('S.calWeeks').length);
  app.run(`openTrip(${JSON.stringify(b)}); navigate('summary')`);
  await app.settle(300);
  app.run('showSummaryExport(); doSummaryExport()');
  await app.settle(200);
  const p = app.calls.filter(c => c.name === 'exportTripSummary').at(-1).args[0];
  assert.equal(p.tripId, b);
  assert.ok(!JSON.stringify(p).includes('Only in A'), 'no data from trip A');
  app.close();
});

test('G2.6 offline.deleteWhileSending.sendFails: if that first save then fails, nothing is left waiting on the device', async () => {
  const app = await openTrip();
  app.net.delay = 300;
  await fillExpense(app, { name: 'Oops', amount: '10', currency: 'ILS' });
  app.run('saveExpense()');
  await until(50);
  app.net.offline = true;   // the save on its way fails with a dropped connection
  app.run(`S.currentExpenseId = ${JSON.stringify(localId(app))}; doDeleteExpense()`);
  await until(800);
  assert.equal(app.json('outboxItems()').length, 0);
  app.close();
});
