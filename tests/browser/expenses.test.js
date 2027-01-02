// Screen tests (C) for expenses, rates and the report. They drive the real page in jsdom.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openApp } = require('../harness/browser');
const { standardTrip, expense } = require('../harness/server');

const NEW = { todo: 'not built yet (status: new)' };

async function openTrip(setup, opts = {}) {
  let id;
  const app = await openApp(Object.assign({ setup: s => { id = standardTrip(s); if (setup) setup(s, id); } }, opts));
  app.run(`openTrip(${JSON.stringify(id)})`);
  await app.settle(80);
  app.tripId = id;
  return app;
}

async function addExpense(app, { date = '2025-03-10', name = 'Lunch', type = 'Meals', amount = '100', currency = 'EUR', manualIls } = {}) {
  app.run('showAddExpense()');
  await app.settle();
  const d = app.document;
  d.getElementById('fDate').value = date;
  d.getElementById('fName').value = name;
  d.getElementById('fType').value = type;
  d.getElementById('fCurrency').value = currency;
  d.getElementById('fAmount').value = amount;
  app.run('scheduleRate()');
  await app.settle(50);
  if (manualIls != null) {
    d.getElementById('fILS').value = String(manualIls);
    app.run('onManualILS()');
  }
  app.run('saveExpense()');
  await app.settle(80);
  return app.server.getExpenses(app.tripId);
}

test('25.2 expense.save.ils: 100 ILS is saved as 100 ILS', async () => {
  const app = await openTrip();
  const [e] = await addExpense(app, { currency: 'ILS' });
  assert.deepEqual([e.amountILS, e.rate], [100, 1]);
  app.close();
});

test('25.1/D3.1 expense.save.rateAndFee: 100 EUR on 2025-03-10 uses that date\'s 3.95 plus the 1% fee: 398.95 ILS', async () => {
  const app = await openTrip();
  const [e] = await addExpense(app);
  assert.deepEqual([e.rate, e.amountILS], [3.95, 398.95]);
  app.close();
});

test('25.3 expense.save.weekendRate: an expense on Sat 2025-03-08 uses Friday\'s 3.90', async () => {
  const app = await openTrip();
  const [e] = await addExpense(app, { date: '2025-03-08' });
  assert.deepEqual([e.rate, e.rateDate, e.amountILS], [3.9, '2025-03-07', 393.9]);
  app.close();
});

test('26.1 expense.manualIls.entry: 410 ILS typed by hand for 100 EUR is saved as 410', async () => {
  const app = await openTrip();
  const [e] = await addExpense(app, { manualIls: 410 });
  assert.deepEqual([e.amountILS, e.rateSource], [410, 'manual']);
  app.close();
});

test('26.2 expense.manualIls.survivesEdit: editing only the note of a hand-typed expense keeps 410', async () => {
  const app = await openTrip((s, id) => s.addExpense(expense(id, { amountILS: 410, rate: 4.1, rateSource: 'manual' })));
  const eid = app.server.getExpenses(app.tripId)[0].id;
  app.run(`editExpense(${JSON.stringify(eid)})`);
  await app.settle();
  app.document.getElementById('fNotes').value = 'Booking ABC123';
  app.run('saveExpense()');
  await app.settle(80);
  const e = app.server.getExpenses(app.tripId)[0];
  assert.equal(e.info3, 'Booking ABC123');
  assert.equal(e.amountILS, 410);
  app.close();
});

test('28.1 expense.save.outage: with the service down, the last published rate is used', async () => {
  const app = await openTrip(s => { s.getExchangeRate('EUR', 'ILS', '2025-03-10'); s.fetch.outage = true; });
  const [e] = await addExpense(app, { date: '2025-03-12' });
  assert.deepEqual([e.rate, e.rateSource], [3.95, 'cached']);
  app.close();
});

test('28.2 expense.save.noRate: with no rate at all, a shekel amount typed by hand is saved', async () => {
  const app = await openTrip(null, { serverOptions: { outage: true } });
  const [e] = await addExpense(app, { manualIls: 400 });
  assert.deepEqual([e.amountILS, e.rateSource], [400, 'manual']);
  app.close();
});

test('30.1 expense.currencies.listed: the currency list offers all 39 currencies', async () => {
  const app = await openTrip();
  app.run('showAddExpense()');
  assert.equal(app.document.getElementById('fCurrency').options.length, 39);
  app.close();
});

test('32.1 categories.builtIn.all13: all 13 built-in categories are offered, Phone included', async () => {
  const app = await openTrip();
  app.run('showAddExpense()');
  const opts = [...app.document.getElementById('fType').options].map(o => o.value).filter(Boolean);
  assert.equal(opts.length, 13, opts.join(', '));
  assert.ok(opts.includes('Phone'));
  app.close();
});

// ---- Report (D5, 45, 48, 49) ----

async function openReport(setup) {
  const app = await openTrip(setup);
  app.run('loadReport()');
  await app.settle(80);
  return app;
}

test('D5.2/45.1 report.avgPerDay: 700 ILS of meals on the 7-day trip shows ₪100 per day', async () => {
  const app = await openReport((s, id) => s.addExpense(expense(id, { amountILS: 700 })));
  assert.match(app.text(), /ILS ₪ ?700 100(\.00)?\/day/);
  app.close();
});

test('D5.2/48.2 report.lodging.perNight: 1,200 ILS of lodging on the 6-night trip shows ₪200 per night', async () => {
  const app = await openReport((s, id) => s.addExpense(expense(id, { type: 'Lodging', amountILS: 1200 })));
  assert.match(app.text(), /₪200(\.00)?[^0-9]*night/);
  app.close();
});

test('D5.4 report.lodging.noNights: on a one-day trip the Lodging row shows – instead of a per-night figure', async () => {
  let id;
  const app = await openApp({ setup: s => {
    s.createTrip({ title: 'Day trip', country: 'Austria', startDate: '2025-03-10', endDate: '2025-03-10', currency: 'EUR' });
    id = s.getTrips()[0].id;
    s.addExpense(expense(id, { type: 'Lodging', amountILS: 300 }));
  } });
  app.run(`openTrip(${JSON.stringify(id)})`);
  await app.settle(80);
  app.run('loadReport()');
  await app.settle(80);
  assert.match(app.text(), /–\s*per night/);
  app.close();
});

test('49.2 report.hotelList.perNight: a 3-night stay of 900 ILS shows ₪300 per night; stays without dates are left out', async () => {
  const app = await openReport((s, id) => {
    s.addExpense(expense(id, { type: 'Lodging', expense: 'Hotel Sacher', amountILS: 900, info2: '2025-03-09 to 2025-03-12' }));
    s.addExpense(expense(id, { type: 'Lodging', expense: 'No Dates Inn', amountILS: 500, info2: '' }));
  });
  app.run('showHotelAverages()');
  await app.settle();
  const text = app.document.querySelector('#modalBg .modal').textContent;
  assert.match(text, /Hotel Sacher\s*₪300(\.00)? \(3 nights\)/);
  assert.doesNotMatch(text, /No Dates Inn/);
  app.close();
});

// ---- D3 the fee on each expense, set in the expense form ----

async function openForm(app, { currency = 'EUR', amount = '100', date = '2025-03-10' } = {}) {
  app.run('showAddExpense()');
  await app.settle();
  const d = app.document;
  d.getElementById('fDate').value = date;
  d.getElementById('fCurrency').value = currency;
  d.getElementById('fAmount').value = amount;
  app.run('scheduleRate()');
  await app.settle(50);
  return d;
}
const shown = el => !!el && el.style.display !== 'none' && !el.closest('[style*="display: none"], [style*="display:none"]');

test('D3.5 fee.field.inExpenseForm: a small fee field sits on the rate line for a foreign currency, and not for shekels', async () => {
  const app = await openTrip();
  let d = await openForm(app);
  const fee = d.getElementById('fFee');
  assert.ok(fee, 'the expense form has a fee field');
  assert.ok(d.getElementById('rateRow').contains(fee), 'on the rate line');
  assert.ok(shown(d.getElementById('feeWrap')));
  assert.equal(fee.value, '1');
  assert.ok(d.getElementById('feeWrap').classList.contains('fee-inline'), 'styled very small');
  const cs = app.window.getComputedStyle(d.getElementById('feeWrap'));
  assert.ok(parseFloat(cs.fontSize) <= 11, 'very small text');
  assert.ok(parseFloat(cs.minHeight) >= 44, 'still a 44 px tap area (G9)');
  d = await openForm(app, { currency: 'ILS' });
  assert.ok(!shown(d.getElementById('feeWrap')), 'hidden for shekels');
  app.close();
});

test('D3.5 fee.notOnTripForms: the new-trip form and Edit Trip have no fee field', async () => {
  const app = await openTrip();
  app.run("navigate('new-trip')");
  await app.settle();
  assert.equal(app.document.getElementById('fTripFee'), null);
  app.run(`editTripTitle(${JSON.stringify(app.tripId)})`);
  await app.settle();
  assert.equal(app.document.getElementById('fEditFee'), null);
  app.close();
});

test('D3.5 fee.changeThisExpense: changing the fee to 2% updates the shekel value at once and saves 402.90, leaving other expenses alone', async () => {
  const app = await openTrip((s, id) => s.addExpense(expense(id, { expense: 'Earlier', amountILS: 398.95, rate: 3.95, rateSource: 'historical', fee: 1 })));
  const d = await openForm(app);
  d.getElementById('fName').value = 'Dinner';
  d.getElementById('fType').value = 'Meals';
  d.getElementById('fFee').value = '2';
  d.getElementById('fFee').dispatchEvent(new app.window.Event('input'));
  await app.settle(20);
  const today = app.json('S.defaultRates.EUR').rate;   // the form shows today's estimate until saved (24)
  assert.equal(d.getElementById('fILS').value, (100 * today * 1.02).toFixed(2));
  app.run('saveExpense()');
  await app.settle(120);
  const list = app.server.getExpenses(app.tripId);
  const dinner = list.find(e => e.expense === 'Dinner');
  assert.deepEqual([dinner.amountILS, dinner.fee], [402.9, 2]);
  assert.equal(list.find(e => e.expense === 'Earlier').amountILS, 398.95);
  app.close();
});

test('D3.4 fee.startsAtLastUsed: a new expense starts with the last fee used on this trip; the first one starts at 1%', async () => {
  const app = await openTrip();
  let d = await openForm(app);
  assert.equal(d.getElementById('fFee').value, '1');
  d.getElementById('fName').value = 'Dinner';
  d.getElementById('fType').value = 'Meals';
  d.getElementById('fFee').value = '2.5';
  app.run('scheduleRate(); saveExpense()');
  await app.settle(120);
  d = await openForm(app);
  assert.equal(d.getElementById('fFee').value, '2.5');
  app.close();
});

test('D3.6 fee.editShowsOwn: editing shows the expense\'s own fee; an older expense without one shows the fee it was saved with', async () => {
  const app = await openTrip((s, id) => {
    s.addExpense(expense(id, { expense: 'New', amountILS: 403.89, rate: 3.95, rateSource: 'historical', fee: 2.25 }));
    s.addExpense(expense(id, { expense: 'Old', amountILS: 398.95, rate: 3.95, rateSource: 'historical' }));
  });
  const byName = n => app.server.getExpenses(app.tripId).find(e => e.expense === n).id;
  app.run(`editExpense(${JSON.stringify(byName('New'))})`);
  await app.settle();
  assert.equal(app.document.getElementById('fFee').value, '2.25');
  app.run(`editExpense(${JSON.stringify(byName('Old'))})`);
  await app.settle();
  assert.equal(app.document.getElementById('fFee').value, '1', 'the standard trip\'s 1%');
  app.close();
});

test('D3.6 fee.editRecalculates: changing only the fee of a saved expense keeps its rate and applies the new fee (100 EUR at 3.95, 3% → 406.85)', async () => {
  const app = await openTrip((s, id) => s.addExpense(expense(id, { amountILS: 398.95, rate: 3.95, rateSource: 'historical', rateDate: '2025-03-10', fee: 1 })));
  app.run('S.defaultRates = {}');
  app.run(`editExpense(${JSON.stringify(app.server.getExpenses(app.tripId)[0].id)})`);
  await app.settle();
  app.document.getElementById('fFee').value = '3';
  app.run('saveExpense()');
  await app.settle(120);
  const e = app.server.getExpenses(app.tripId)[0];
  assert.deepEqual([e.amountILS, e.rate, e.fee], [406.85, 3.95, 3]);
  app.close();
});
