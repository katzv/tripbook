// Screen tests (C) for the expense form, the expense list and the report chart.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openApp } = require('../harness/browser');
const { standardTrip, expense } = require('../harness/server');

async function openTrip(setup, opts = {}) {
  let id;
  const app = await openApp(Object.assign({}, opts, { setup: s => { id = standardTrip(s); if (setup) setup(s, id); } }));
  app.run(`openTrip(${JSON.stringify(id)})`);
  await app.settle(80);
  app.tripId = id;
  return app;
}
const $ = (app, id) => app.document.getElementById(id);
const toast = app => $(app, 'toast');
const typeIn = (app, id, value) => { const el = $(app, id); el.value = value; el.dispatchEvent(new app.window.Event('input', { bubbles: true })); };

// Today's rate for EUR is 3.95 on 2025-03-10 in the server fakes; the page gets it at trip opening.
const NOW = '2025-03-10T10:00:00+01:00';

// ---- 23. New expense defaults ----

test('23.2 expense.form.lastCategory: after a Meals expense, the next new expense on that trip starts on Meals', async () => {
  const app = await openTrip(null, { now: NOW });
  app.run('showAddExpense()');
  $(app, 'fType').value = 'Meals';
  app.run('onTypeChange()');
  $(app, 'fName').value = 'Lunch'; $(app, 'fCurrency').value = 'ILS'; $(app, 'fAmount').value = '50';
  app.run('scheduleRate(); saveExpense()');
  await app.settle(80);
  app.run('showAddExpense()');
  assert.equal($(app, 'fType').value, 'Meals');
  app.close();
});

test('23.3 expense.form.firstCategory: the first expense ever on a device starts on the first category', async () => {
  const app = await openTrip(null, { now: NOW });
  app.run('showAddExpense()');
  assert.equal($(app, 'fType').selectedIndex, 0);
  assert.equal($(app, 'fType').value, 'Flight');
  app.close();
});

test('23.4 expense.form.amountFocus: the amount field has focus when the form opens, with a number keypad', async () => {
  const app = await openTrip(null, { now: NOW });
  app.run('showAddExpense()');
  await app.settle(30);
  assert.equal(app.document.activeElement && app.document.activeElement.id, 'fAmount');
  assert.equal($(app, 'fAmount').getAttribute('inputmode'), 'decimal');
  app.close();
});

// ---- 24. Live shekel value ----

test('24.1 expense.form.liveValue: typing 100 with EUR shows 398.95 ILS at once, without a server call', async () => {
  const app = await openTrip(null, { now: NOW });
  app.run("S.defaultRates.EUR = { rate: 3.95, source: 'live', date: '2025-03-10' }; showAddExpense()");
  const before = app.calls.length;
  $(app, 'fCurrency').value = 'EUR';
  typeIn(app, 'fAmount', '100');
  app.run('scheduleRate()');
  assert.equal($(app, 'fILS').value, '398.95');
  assert.equal(app.calls.length, before, 'no server call');
  app.close();
});

test('24.2 expense.form.liveValue.updates: the value follows every keystroke and every currency change', async () => {
  const app = await openTrip(null, { now: NOW });
  app.run("S.defaultRates.EUR = { rate: 3.95, source: 'live', date: '2025-03-10' }; showAddExpense()");
  $(app, 'fCurrency').value = 'EUR';
  for (const [typed, want] of [['1', '3.99'], ['10', '39.90'], ['100', '398.95']]) {
    typeIn(app, 'fAmount', typed); app.run('scheduleRate()');
    assert.equal($(app, 'fILS').value, want, typed);
  }
  $(app, 'fCurrency').value = 'ILS'; app.run('scheduleRate()');
  assert.equal($(app, 'fILS').value, '100.00');
  app.close();
});

// ---- 27. Rate source label ----

test('27.1 expense.form.rateLabel: the label names the source: live, stored, today\'s, the date\'s, manual, same currency, unavailable', async () => {
  const app = await openTrip(null, { now: NOW });
  app.run('showAddExpense()');
  const label = (src, date) => { app.run(`showRate(3.95, ${JSON.stringify(src)}, ${JSON.stringify(date || '2025-03-10')}, 'EUR')`); return $(app, 'rateBadge').textContent; };
  assert.match(label('live'), /live/);
  assert.match(label('cached'), /stored|cached/);
  assert.match(label('default'), /today/);
  assert.match(label('historical'), /Mar 10, 2025|rate of/i);
  assert.match(label('manual'), /manual/);
  assert.match(label('same'), /same currency/);
  assert.match(label('unavailable'), /unavailable/);
  assert.doesNotMatch(label('historical'), /unavailable/);
  app.close();
});

test('D2.4 rates.noEstimateWord: no converted value is labelled an estimate', async () => {
  const app = await openTrip(s => {}, { now: NOW });
  app.run('showAddExpense()');
  for (const src of ['live', 'cached', 'default', 'historical']) {
    app.run(`showRate(3.95, ${JSON.stringify(src)}, '2025-03-10', 'EUR')`);
    assert.doesNotMatch($(app, 'rateRow').textContent, /\best\b|estimat|approx/i, src);
  }
  app.close();
});

// ---- 31. Switching currency during a lookup ----

test('31.1 expense.form.switchDuringLookup: 100 EUR, then ILS before a slow EUR lookup returns → saved as 100 ILS', async () => {
  const app = await openTrip(null, { now: NOW });
  app.run('S.defaultRates = {}');          // no rate on the device: a lookup is needed
  app.net.delay = 900;
  app.run('showAddExpense()');
  $(app, 'fName').value = 'Taxi';
  $(app, 'fCurrency').value = 'EUR'; $(app, 'fAmount').value = '100';
  app.run('scheduleRate()');
  await new Promise(r => setTimeout(r, 700));   // the lookup has started
  $(app, 'fCurrency').value = 'ILS'; app.run('scheduleRate()');
  await new Promise(r => setTimeout(r, 1000));  // the EUR answer arrives late
  assert.equal($(app, 'fILS').value, '100.00');
  app.net.delay = 0;
  app.run('saveExpense()');
  await app.settle(100);
  const [e] = app.server.getExpenses(app.tripId);
  assert.deepEqual([e.currency, e.amountILS], ['ILS', 100]);
  app.close();
});

test('31.2 expense.form.amountChange: changing the amount after a lookup updates the shekel value', async () => {
  const app = await openTrip(null, { now: NOW });
  app.run('S.defaultRates = {}');
  app.run('showAddExpense()');
  $(app, 'fCurrency').value = 'EUR'; $(app, 'fAmount').value = '100';
  app.run('scheduleRate()');
  await new Promise(r => setTimeout(r, 800));
  await app.settle();
  assert.equal($(app, 'fILS').value, '398.95');
  typeIn(app, 'fAmount', '200'); app.run('scheduleRate()');
  assert.equal($(app, 'fILS').value, '797.90');
  app.close();
});

// ---- 35, 36. Lodging fields and the free-cancellation countdown ----

test('35.2 lodging.fieldsOnlyForLodging: stay dates, breakfast and free cancellation are offered only for Lodging', async () => {
  const app = await openTrip(null, { now: NOW });
  app.run('showAddExpense()');
  for (const t of ['Meals', 'Flight', 'Attractions']) {
    $(app, 'fType').value = t; app.run('onTypeChange()');
    assert.ok(!$(app, 'fBreakfastIncluded') && !$(app, 'fFreeCancelBefore') && !$(app, 'stayDrpDisplay'), t);
  }
  $(app, 'fType').value = 'Lodging'; app.run('onTypeChange()');
  assert.ok($(app, 'fBreakfastIncluded') && $(app, 'fFreeCancelBefore') && $(app, 'stayDrpDisplay'));
  app.close();
});

test('36.1 lodging.cancelCountdown: a deadline of 2025-03-05 seen on 2025-03-01 shows "4 days left"', async () => {
  const app = await openTrip((s, id) => s.addExpense(expense(id, { type: 'Lodging', expense: 'Hotel A', freeCancelBefore: '2025-03-05' })), { now: '2025-03-01T09:00:00+01:00' });
  assert.match(app.document.getElementById('expenseList').textContent, /4 days left/);
  app.close();
});

test('36.2 lodging.cancelCountdown.gone: on and after the deadline no countdown shows', async () => {
  for (const now of ['2025-03-05T09:00:00+01:00', '2025-03-06T09:00:00+01:00']) {
    const app = await openTrip((s, id) => s.addExpense(expense(id, { type: 'Lodging', expense: 'Hotel A', freeCancelBefore: '2025-03-05' })), { now });
    assert.doesNotMatch(app.document.getElementById('expenseList').textContent, /left|cancel/i, now);
    app.close();
  }
});

// ---- 39–43. The expense list ----

const three = (s, id) => {
  s.addExpense(expense(id, { date: '2025-03-10', expense: 'Lunch', type: 'Meals', amount: 20, currency: 'EUR', amountILS: 79.79 }));
  s.addExpense(expense(id, { date: '2025-03-12', expense: 'Museum', type: 'Attractions', amount: 15, currency: 'EUR', amountILS: 59.84 }));
  s.addExpense(expense(id, { date: '2025-01-15', expense: 'Flight TLV', type: 'Flight', amount: 1200, currency: 'ILS', amountILS: 1200 }));
};

test('39.1/43.1 expenses.groupedByDate: expenses are grouped by date, newest first; the January flight sits under its own date', async () => {
  const app = await openTrip(three, { now: NOW });
  const labels = [...app.document.querySelectorAll('#expenseList .dg-label')].map(l => l.textContent.trim());
  assert.deepEqual(labels, ['Mar 12, 2025', 'Mar 10, 2025', 'Jan 15, 2025']);
  app.close();
});

test('39.2 expenses.rowAmounts: each row shows the original amount and currency and the shekel value', async () => {
  const app = await openTrip(three, { now: NOW });
  const row = [...app.document.querySelectorAll('#expenseList .exp-card')].find(c => /Lunch/.test(c.textContent));
  assert.match(row.querySelector('.exp-orig').textContent, /20(\.00)? EUR/);
  assert.match(row.querySelector('.exp-ils').textContent, /₪\s?80$/);   // shekels are shown whole
  app.close();
});

test('40.1 expenses.header: above the list, the total in shekels, the number of expenses and the trip dates', async () => {
  const app = await openTrip(three, { now: NOW });
  const t = $(app, 'tripSummary').textContent.replace(/\s+/g, ' ');
  assert.match(t, /₪ 1,340/);
  assert.match(t, /3 expenses/);
  assert.match(t, /Mar 9, 2025 – Mar 15, 2025/);
  app.close();
});

test('41.1 expenses.filter: choosing Meals shows only Meals; All shows everything again', async () => {
  const app = await openTrip(three, { now: NOW });
  app.run("setFilter('Meals')");
  assert.deepEqual([...app.document.querySelectorAll('#expenseList .exp-name')].map(n => n.textContent), ['Lunch']);
  app.run("setFilter('All')");
  assert.equal(app.document.querySelectorAll('#expenseList .exp-card').length, 3);
  app.close();
});

test('41.2 expenses.filter.narrowScreen: the filter row scrolls sideways, with arrows, so every filter can be reached on 320 px', async () => {
  const app = await openTrip(three, { now: NOW });
  const chips = $(app, 'filterChips');
  const cs = app.window.getComputedStyle(chips);
  assert.match(cs.overflowX, /auto|scroll/);
  assert.equal(cs.flexWrap, 'nowrap');
  assert.ok($(app, 'chipsPrev') && $(app, 'chipsNext'), 'scroll arrows exist');
  app.close();
});

// ---- 46, 47, 50. Report chart and notes ----

async function report(setup) {
  const app = await openTrip(setup, { now: NOW });
  app.run('window.Chart = class { constructor(ctx, cfg) { window.__chart = cfg; } destroy() {} }');
  app.run('loadReport()');
  await app.settle(100);
  return app;
}

test('46.1 report.chart.slices: one slice per category with spending, largest first', async () => {
  const app = await report(three);
  const cfg = app.json('window.__chart.data');
  assert.deepEqual(cfg.labels, ['Flight', 'Meals', 'Attractions']);
  assert.deepEqual(cfg.datasets[0].data, [1200, 79.79, 59.84]);
  app.close();
});

test('47.1 report.chart.currency: switching the chart to EUR converts every category value', async () => {
  const app = await report(three);
  app.run("S.reportCurrency = 'EUR'; renderPieLegend()");
  const legend = $(app, 'pieLegend').textContent;
  const r = app.json('S._reportData');
  r.categories.forEach(c => assert.ok(legend.includes('€' + app.run(`fmt(${c.totalEUR})`)), c.type));
  app.close();
});

test('50.1 report.rateNote: the report states which rates it used and where they come from', async () => {
  const app = await report(three);
  assert.match(app.document.querySelector('.rep-note').textContent, /each expense's own date[^]*ECB/);
  app.close();
});

// ---- G5. Save feedback ----

test('G5.1 feedback.saveOk: a successful save shows a short confirmation that disappears by itself', async () => {
  const app = await openTrip(null, { now: NOW });
  app.run('showAddExpense()');
  $(app, 'fName').value = 'Coffee'; $(app, 'fCurrency').value = 'ILS'; $(app, 'fAmount').value = '12';
  app.run('scheduleRate(); saveExpense()');
  await app.settle(80);
  assert.ok(toast(app).classList.contains('show') && toast(app).classList.contains('ok'), toast(app).className);
  await new Promise(r => setTimeout(r, 3400));
  assert.ok(!toast(app).classList.contains('show'));
  app.close();
});

test('G5.2 feedback.saveFailed: a failed save says what failed and stays visible long enough to read', async () => {
  const app = await openTrip(null, { now: NOW, failing: ['addExpense'] });
  app.run('showAddExpense()');
  $(app, 'fName').value = 'Coffee'; $(app, 'fCurrency').value = 'ILS'; $(app, 'fAmount').value = '12';
  app.run('scheduleRate(); saveExpense()');
  await app.settle(80);
  assert.ok(toast(app).classList.contains('err'));
  assert.match(toast(app).textContent, /not saved|failed/i);
  await new Promise(r => setTimeout(r, 4000));
  assert.ok(toast(app).classList.contains('show'), 'still showing after 4 s');
  app.close();
});
