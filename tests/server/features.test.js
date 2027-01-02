// Server tests (U) for the conversion fee (D3), nights (D5), offline sync (28.3),
// the trip summary (102, 103, 105), backup and restore (108, 109). IDs match docs/AcceptanceCriteria.md.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createServer, makeStore, standardTrip, expense } = require('../harness/server');

// ---- D3 conversion fee ----

test('D3.3 fee.notOnManual: a hand-typed shekel amount is kept, whatever fee is set, and re-rating leaves it alone', () => {
  const s = createServer();
  const id = standardTrip(s);
  s.addExpense(expense(id, { amountILS: 410, rate: 4.1, rateSource: 'manual', fee: 3 }));
  s.rerateImportedExpenses(id);
  assert.equal(s.getExpenses(id)[0].amountILS, 410);
});

test('D3.4 fee.olderTrips: a trip saved before fees existed counts as 0%, so its amounts never change by themselves', () => {
  const s = createServer();
  const id = standardTrip(s);
  const trips = JSON.parse(s.store.getProperty('trips'));
  delete trips[0].fee;
  s.store.setProperty('trips', JSON.stringify(trips));
  s.addExpense(expense(id, { amountILS: 1 }));
  s.rerateImportedExpenses(id);
  assert.equal(s.getExpenses(id)[0].amountILS, 395);
});

test('D4.2 report.usdEur.withFee: 2 × 100 EUR on 03-10 and 03-11 at 1% → EUR total 202.00', () => {
  const s = createServer();
  const id = standardTrip(s);
  s.addExpense(expense(id, { date: '2025-03-10', amountILS: 398.95 }));
  s.addExpense(expense(id, { date: '2025-03-11', rate: 4, amountILS: 404 }));
  assert.equal(s.getReport(id).totalEUR, 202);
});

// ---- D5 nights ----

test('D5.2 avg.lodgingPerNight: 1,200 ILS of lodging on the 6-night trip → 200 ILS, with USD and EUR per night too', () => {
  const s = createServer();
  const id = standardTrip(s);
  s.addExpense(expense(id, { type: 'Lodging', amountILS: 1200 }));
  const lodging = s.getReport(id).categories.find(c => c.type === 'Lodging');
  assert.equal(lodging.perNightILS, 200);
  assert.ok(lodging.perNightEUR > 0 && lodging.perNightUSD > 0);
});

test('D5.4 nights.zeroSafe: a one-day trip has 0 nights and no per-night average', () => {
  const s = createServer();
  const id = standardTrip(s, { startDate: '2025-03-10', endDate: '2025-03-10' });
  s.addExpense(expense(id, { type: 'Lodging', amountILS: 500 }));
  const r = s.getReport(id);
  assert.equal(r.nights, 0);
  assert.equal(r.categories.find(c => c.type === 'Lodging').perNightILS, null);
});

// ---- 28.3 / G2.4 offline expenses get their rate after sync ----

test('28.3 offline.expense.ratedAfterSync: an expense saved offline gets its date\'s rate and the fee when it reaches the server', () => {
  const s = createServer();
  const id = standardTrip(s);
  s.addExpense(expense(id, { amountILS: 380, rate: 3.8, rateSource: 'pending' }));
  const e = s.getExpenses(id)[0];
  assert.deepEqual([e.rate, e.rateDate, e.rateSource, e.amountILS], [3.95, '2025-03-10', 'historical', 398.95]);
});

test('28.3/28.1 offline.expense.fallbackLabelled: with the service down, a synced expense takes the last stored rate and is marked as such', () => {
  const s = createServer();
  const id = standardTrip(s);
  s.getExchangeRate('EUR', 'ILS', '2025-03-10');
  s.fetch.outage = true;
  s.addExpense(expense(id, { date: '2025-03-12', amountILS: 380, rate: 3.8, rateSource: 'pending' }));
  const e = s.getExpenses(id)[0];
  assert.deepEqual([e.rate, e.rateSource, e.amountILS], [3.95, 'cached', 398.95]);
});

test('28.3 offline.expense.noRateYet: if the rate still cannot be found, the estimate is kept and marked unavailable', () => {
  const s = createServer({ outage: true });
  const id = standardTrip(s);
  s.addExpense(expense(id, { amountILS: 380, rate: 3.8, rateSource: 'pending' }));
  const e = s.getExpenses(id)[0];
  assert.deepEqual([e.rateSource, e.amountILS], ['unavailable', 380]);
});

test('G2.2/D7.4 offline.sync.noDuplicates: sending the same offline entry twice stores it once', () => {
  const s = createServer();
  const id = standardTrip(s);
  const a = s.addExpense(expense(id, { clientId: 'local-1' }));
  const b = s.addExpense(expense(id, { clientId: 'local-1' }));
  assert.equal(a.id, b.id);
  assert.equal(s.getExpenses(id).length, 1);
  const c1 = s.saveCheckin({ tripId: id, timestamp: '2025-03-10T10:00', name: 'A', type: 'place', clientId: 'local-2' });
  const c2 = s.saveCheckin({ tripId: id, timestamp: '2025-03-10T10:00', name: 'A', type: 'place', clientId: 'local-2' });
  assert.equal(c1.id, c2.id);
  assert.equal(s.loadCheckins(id).length, 1);
});

// ---- 64.3 local and English names ----

test('64.3 names.stored: a check-in keeps its local name next to its English name', () => {
  const s = createServer();
  const id = standardTrip(s);
  s.saveCheckin({ tripId: id, timestamp: '2025-03-10T10:00', name: 'Pravčická Archway', localName: 'Pravčická brána', type: 'attraction' });
  assert.equal(s.loadCheckins(id)[0].localName, 'Pravčická brána');
});

// ---- 102, 103 trip summary ----

test('102.1 summary.spending.matchesReport: the summary\'s spending is exactly the Report', () => {
  const s = createServer();
  const id = standardTrip(s);
  s.addExpense(expense(id, { amountILS: 398.95 }));
  s.addExpense(expense(id, { type: 'Lodging', amountILS: 1200 }));
  const sum = s.getTripSummary(id);
  assert.deepEqual(sum.report, s.getReport(id));
});

test('103.1 summary.hotels.perNight: Hotel A 03-09 to 03-12, 600 + 300 ILS → one row, 3 nights, 300 per night', () => {
  const s = createServer();
  const id = standardTrip(s);
  s.addExpense(expense(id, { type: 'Lodging', expense: 'Hotel A', amountILS: 600, info2: '2025-03-09 to 2025-03-12', breakfastIncluded: true }));
  s.addExpense(expense(id, { type: 'Lodging', expense: 'Hotel A', amountILS: 300, info2: '' }));
  const [h] = s.getTripSummary(id).hotels;
  assert.deepEqual([h.name, h.from, h.to, h.nights, h.totalILS, h.perNightILS, h.breakfast], ['Hotel A', '2025-03-09', '2025-03-12', 3, 900, 300, true]);
});

test('103.2 summary.hotels.mergeByName: "Hotel A" and " hotel  a " are the same hotel', () => {
  const s = createServer();
  const id = standardTrip(s);
  s.addExpense(expense(id, { type: 'Lodging', expense: 'Hotel A', amountILS: 600, info2: '2025-03-09 to 2025-03-11' }));
  s.addExpense(expense(id, { type: 'Lodging', expense: ' hotel  a ', amountILS: 300, info2: '2025-03-11 to 2025-03-12' }));
  const hotels = s.getTripSummary(id).hotels;
  assert.equal(hotels.length, 1);
  assert.deepEqual([hotels[0].nights, hotels[0].perNightILS, hotels[0].breakfast], [3, 300, false]);
});

test('103.1 summary.hotels.noDates: a hotel without any dates of stay is listed with no nights and no per-night price', () => {
  const s = createServer();
  const id = standardTrip(s);
  s.addExpense(expense(id, { type: 'Lodging', expense: 'Hotel B', amountILS: 500, info2: '' }));
  const [h] = s.getTripSummary(id).hotels;
  assert.deepEqual([h.name, h.nights, h.perNightILS], ['Hotel B', 0, null]);
});

test('103.1 summary.hotels.order: hotels are listed by their first night', () => {
  const s = createServer();
  const id = standardTrip(s);
  s.addExpense(expense(id, { type: 'Lodging', expense: 'Second', amountILS: 200, info2: '2025-03-12 to 2025-03-14' }));
  s.addExpense(expense(id, { type: 'Lodging', expense: 'First', amountILS: 300, info2: '2025-03-09 to 2025-03-12' }));
  assert.deepEqual(s.getTripSummary(id).hotels.map(h => h.name), ['First', 'Second']);
});

// ---- 105 driving legs are remembered ----

test('105.5 drive.legsCached: a leg saved once is returned for the trip, so it is never asked for again', () => {
  const s = createServer();
  const id = standardTrip(s);
  s.saveDriveLegs(id, { '48.2,16.3|48.1,16.4': 12.4 });
  s.saveDriveLegs(id, { '48.1,16.4|47.8,13.0': 300 });
  assert.deepEqual(s.getDriveLegs(id), { '48.2,16.3|48.1,16.4': 12.4, '48.1,16.4|47.8,13.0': 300 });
});

// ---- 108, 109 backup and restore ----

function fullTrip(s) {
  const id = standardTrip(s);
  s.addExpenseType('Spa');
  s.addExpense(expense(id, { type: 'Spa' }));
  s.saveCheckin({ tripId: id, timestamp: '2025-03-10T10:00', name: 'Belvedere', type: 'attraction', lat: 48.19, lng: 16.38 });
  s.saveCalDesc(id, '2025-03-10', 'Vienna');
  s.savePlanPlace({ tripId: id, name: 'Prater', type: 'attraction', lat: 48.21, lng: 16.4 });
  s.savePlanDayNote(id, '2025-03-11', 'Day trip');
  s.saveDriveLegs(id, { 'a|b': 5 });
  return id;
}

test('108.1 backup.complete: the backup holds every trip with its expenses, check-ins, day notes, plan, categories and settings', () => {
  const s = createServer();
  const id = fullTrip(s);
  const b = s.getBackup();
  assert.equal(b.app, 'TripBook');
  assert.deepEqual(b.trips.map(t => t.id), [id]);
  const d = b.data[id];
  assert.deepEqual([d.expenses.length, d.checkins.length, d.caldesc['2025-03-10'], d.plan.bank.length, d.plan.notes['2025-03-11'], d.drive['a|b']], [1, 1, 'Vienna', 1, 'Day trip', 5]);
  assert.deepEqual(b.settings.customTypes, ['Spa']);
});

test('108.2 backup.roundTrip: restoring a backup into an empty app gives identical data', () => {
  const s = createServer();
  const id = fullTrip(s);
  const backup = s.getBackup();
  const fresh = createServer();
  const r = fresh.restoreBackup(backup);
  assert.equal(r.restored, 1);
  const again = fresh.getBackup();
  delete again.createdAt; delete backup.createdAt;
  assert.deepEqual(again, backup);
  assert.equal(fresh.getTrips()[0].id, id);
});

test('109.1 restore.noOverwrite: restoring into an app with data never deletes or changes existing items', () => {
  const s = createServer();
  const id = fullTrip(s);
  const backup = s.getBackup();
  s.updateTrip({ id, title: 'Austria 2025', country: 'Austria', startDate: '2025-03-09', endDate: '2025-03-15' });
  s.addExpense(expense(id, { expense: 'Added after backup' }));
  const before = s.getBackup();
  s.restoreBackup(backup);
  const after = s.getBackup();
  assert.deepEqual(after.data[id], before.data[id], 'the existing trip is untouched');
  assert.equal(after.trips.length, 2, 'the backup copy is added as its own trip');
  const copy = after.trips.find(t => t.id !== id);
  assert.equal(after.data[copy.id].expenses.length, 1);
  assert.ok(after.data[copy.id].expenses.every(e => e.tripId === copy.id));
  assert.ok(after.data[copy.id].checkins.every(c => c.tripId === copy.id));
});

test('109.2 restore.titleSuffix: a restored trip whose title already exists gets " (2)", then " (3)"', () => {
  const s = createServer();
  fullTrip(s);
  const backup = s.getBackup();
  s.restoreBackup(backup);
  s.restoreBackup(backup);
  assert.deepEqual(s.getTrips().map(t => t.title).sort(), ['Austria 2025', 'Austria 2025 (2)', 'Austria 2025 (3)']);
});

test('109.2 restore.categoriesMerged: custom categories from the backup are added, none removed', () => {
  const s = createServer();
  s.addExpenseType('Gym');
  const other = createServer();
  fullTrip(other);
  s.restoreBackup(other.getBackup());
  assert.deepEqual(s.getSettings().customTypes, ['Gym', 'Spa']);
});

test('109.3 restore.badFileRejected: a damaged file is refused with an error, and nothing changes', () => {
  const s = createServer();
  fullTrip(s);
  const before = s.getBackup();
  assert.throws(() => s.restoreBackup({ app: 'Other' }), /not a TripBook backup/);
  assert.throws(() => s.restoreBackup({ app: 'TripBook', trips: [{ id: 'x', title: 'X' }], data: {} }), /damaged/);
  assert.throws(() => s.restoreBackup('not json'), /not a TripBook backup/);
  const after = s.getBackup();
  delete before.createdAt; delete after.createdAt;
  assert.deepEqual(after, before);
});

test('109.3 restore.storageFull.noPartialWrite: if storage fills up during a restore, nothing of the backup is kept', () => {
  const small = makeStore({ total: 9000 });
  const s = createServer({ store: small });
  const other = createServer();
  const id = standardTrip(other);
  for (let i = 0; i < 40; i++) other.addExpense(expense(id, { expense: 'Row ' + i + ' '.repeat(200) }));
  assert.throws(() => s.restoreBackup(other.getBackup()), /storage is full/i);
  assert.deepEqual(s.getTrips(), []);
  assert.deepEqual(small.getKeys().filter(k => k !== 'trips'), []);
});

// ---- 107 export the summary ----

function exportParams(id, extra = {}) {
  return Object.assign({
    tripId: id,
    parts: { spending: true, checkins: true, map: true },
    calendar: { weeks: [[
      { dd: '09', mm: '03', inRange: true, desc: 'Vienna', cis: [{ name: 'Belvedere', type: 'attraction', icon: '🏛️', color: '#795548' }], hotel: { name: 'Hotel Sacher', icon: '🏨' } },
    ]] },
    list: [{ date: '2025-03-09', label: 'Sun 09 Mar', items: [{ time: '10:00', name: 'Belvedere', icon: '🏛️', type: 'Attraction' }] }],
    map: { imageUrl: 'https://maps.googleapis.com/maps/api/staticmap?size=640x400&path=48.19,16.38|48.2,16.37', link: 'https://www.google.com/maps/dir/48.19,16.38/48.2,16.37' },
    drive: { days: [{ date: '2025-03-09', km: 42 }], totalKm: 42 },
  }, extra);
}

function summaryTrip(s) {
  const id = standardTrip(s);
  s.addExpense(expense(id, { amountILS: 398.95 }));
  s.addExpense(expense(id, { type: 'Lodging', expense: 'Hotel Sacher', amountILS: 900, info2: '2025-03-09 to 2025-03-12' }));
  return id;
}

test('107.1 summary.export.partsSelected: the sheet holds exactly the parts chosen', () => {
  const s = createServer();
  const id = summaryTrip(s);
  const r = s.exportTripSummary(Object.assign(exportParams(id), { format: 'sheet', parts: { spending: true, checkins: false, map: true } }));
  assert.equal(r.success, true);
  assert.match(r.url, /sheet\.example/);
  assert.deepEqual(s.sheet.sheets.map(x => x.name), ['Spending', 'Route map']);
});

test('107.1 summary.export.nothingChosen: choosing no part is refused', () => {
  const s = createServer();
  const id = summaryTrip(s);
  const r = s.exportTripSummary(Object.assign(exportParams(id), { format: 'sheet', parts: {} }));
  assert.equal(r.success, false);
  assert.equal(s.sheet.created, undefined);
});

test('107.1 summary.export.sheet: the spending sheet lists each category, the total, and the hotels with their price per night', () => {
  const s = createServer();
  const id = summaryTrip(s);
  s.exportTripSummary(Object.assign(exportParams(id), { format: 'sheet' }));
  const sp = s.sheet.sheets.find(x => x.name === 'Spending');
  const values = JSON.stringify(sp.ranges.map(r => r.calls.setValues));
  assert.match(values, /Meals/);
  assert.match(values, /Lodging/);
  assert.match(values, /1298\.95/, 'trip total in shekels');
  assert.match(values, /Hotel Sacher/);
  assert.match(values, /300/, 'price per night of the 3-night stay');
});

test('107.3 summary.export.sheetCalendar: the calendar part is laid out as in the calendar export (75)', () => {
  const s = createServer();
  const id = summaryTrip(s);
  s.exportTripSummary(Object.assign(exportParams(id), { format: 'sheet', parts: { checkins: true } }));
  const names = s.sheet.sheets.map(x => x.name);
  assert.deepEqual(names, ['Calendar', 'Check-ins']);
  const cal = s.sheet.sheets[0];
  const hdr = Array.from(cal.ranges.find(r => r.r === 1 && r.calls.setValues).calls.setValues[0][0][0]);
  assert.deepEqual(hdr, ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
  const day = cal.ranges.find(r => r.r === 2 && r.calls.setValues).calls.setValues[0][0][0][0];
  assert.equal(day, "'09/03  –  Vienna");
  const list = JSON.stringify(s.sheet.sheets[1].ranges.map(r => r.calls.setValues));
  assert.match(list, /Belvedere/);
});

test('107.3 summary.export.sheetMap: the map part is a picture with a link to open it in Google Maps, plus the driving distance', () => {
  const s = createServer();
  const id = summaryTrip(s);
  s.exportTripSummary(Object.assign(exportParams(id), { format: 'sheet', parts: { map: true } }));
  const m = s.sheet.sheets.find(x => x.name === 'Route map');
  assert.equal(m.images.length, 1);
  assert.match(m.images[0].blob.url, /staticmap/);
  const values = JSON.stringify(m.ranges.map(r => r.calls.setValues || r.calls.setFormula));
  assert.match(values, /google\.com\/maps\/dir/);
  assert.match(values, /42/);
});

test('107.2 summary.export.pdf: the PDF holds the chosen parts, with the map as a picture and a Google Maps link', () => {
  const s = createServer();
  const id = summaryTrip(s);
  const r = s.exportTripSummary(Object.assign(exportParams(id), { format: 'pdf' }));
  assert.equal(r.success, true);
  assert.equal(r.mimeType, 'application/pdf');
  assert.match(r.fileName, /Austria 2025.*\.pdf$/);
  assert.ok(r.data);
  const html = s.blobs[s.blobs.length - 1].data;
  assert.match(html, /Spending/);
  assert.match(html, /Hotel Sacher/);
  assert.match(html, /<img[^>]+src="data:image\/png;base64,/);
  assert.match(html, /google\.com\/maps\/dir/);
  assert.match(html, /Belvedere/);
  assert.match(html, /09\/03/);
});

test('107.1 summary.export.pdfPartsOnly: a PDF of only the spending leaves out check-ins and the map', () => {
  const s = createServer();
  const id = summaryTrip(s);
  s.exportTripSummary(Object.assign(exportParams(id), { format: 'pdf', parts: { spending: true } }));
  const html = s.blobs[s.blobs.length - 1].data;
  assert.match(html, /Spending/);
  assert.doesNotMatch(html, /Belvedere/);
  assert.doesNotMatch(html, /<img/);
});

// ---- Code review fixes: own edits, resent adds, no rate at all ----

test('D7.5 concurrency.ownEditNoConflict: two edits from the same device, both based on the old version, raise no conflict', () => {
  const s = createServer();
  const id = standardTrip(s);
  const { id: eid } = s.addExpense(expense(id, { by: 'dev-a' }));
  const opened = s.getExpenses(id)[0];
  const first = s.updateExpense(Object.assign({}, opened, { expense: 'Lunch 1', by: 'dev-a', basedOn: opened.rev }));
  const second = s.updateExpense(Object.assign({}, opened, { expense: 'Lunch 2', by: 'dev-a', basedOn: opened.rev }));
  assert.equal(first.conflict, false);
  assert.equal(second.conflict, false);
  assert.equal(s.getExpenses(id)[0].expense, 'Lunch 2');
  assert.deepEqual(s.takeNotices('dev-a'), []);
  assert.ok(eid);
});

test('G2.5/D7.4 offline.resend.newerValues: an add sent again with newer values keeps one entry, with the newer values', () => {
  const s = createServer();
  const id = standardTrip(s);
  const a = s.addExpense(expense(id, { clientId: 'local-9', amount: 10, amountILS: 39.9 }));
  const b = s.addExpense(expense(id, { clientId: 'local-9', amount: 100, amountILS: 398.95 }));
  assert.equal(a.id, b.id);
  assert.equal(s.getExpenses(id).length, 1);
  assert.equal(s.getExpenses(id)[0].amount, 100);
  s.saveCheckin({ tripId: id, timestamp: '2025-03-10T10:00', name: 'Cafe', type: 'place', clientId: 'local-c' });
  s.saveCheckin({ tripId: id, timestamp: '2025-03-10T10:00', name: 'Cafe Central', type: 'restaurant', clientId: 'local-c' });
  const cis = s.loadCheckins(id);
  assert.equal(cis.length, 1);
  assert.deepEqual([cis[0].name, cis[0].type], ['Cafe Central', 'restaurant']);
});

test('28.2 rate.none.refused: a foreign expense with no rate available and no shekel amount is refused with a clear reason', () => {
  const s = createServer({ outage: true });
  const id = standardTrip(s);
  const r = s.addExpense(expense(id, { amountILS: 0, rate: 0, rateSource: 'pending' }));
  assert.equal(r.success, false);
  assert.match(r.error, /shekel amount by hand/i);
  assert.equal(s.getExpenses(id).length, 0);
});

// ---- D3 the fee on each expense ----

test('D3.7 fee.perExpense.server: an expense rated on the server uses its own fee; one without a fee uses its trip\'s', () => {
  const s = createServer();
  const id = standardTrip(s);
  s.addExpense(expense(id, { expense: 'Two', amountILS: 0, rate: 0, rateSource: 'pending', fee: 2 }));
  s.addExpense(expense(id, { expense: 'Trip', amountILS: 0, rate: 0, rateSource: 'pending' }));
  const by = n => s.getExpenses(id).find(e => e.expense === n);
  assert.deepEqual([by('Two').amountILS, by('Two').fee], [402.9, 2]);
  assert.equal(by('Trip').amountILS, 398.95);
});

test('D3.7 fee.perExpense.rerate: re-rating keeps each expense\'s own fee', () => {
  const s = createServer();
  const id = standardTrip(s);
  s.addExpense(expense(id, { amountILS: 1, fee: 2 }));
  s.rerateImportedExpenses(id);
  assert.equal(s.getExpenses(id)[0].amountILS, 402.9);
});

test('D3.7 fee.tripEditNoRecalc: editing a trip never changes its expenses\' fees or shekel values', () => {
  const s = createServer();
  const id = standardTrip(s);
  s.addExpense(expense(id, { amountILS: 402.9, rate: 3.95, rateSource: 'historical', fee: 2 }));
  s.updateTrip({ id, title: 'Renamed', country: 'Austria', startDate: '2025-03-09', endDate: '2025-03-15', fee: 5 });
  const e = s.getExpenses(id)[0];
  assert.deepEqual([e.amountILS, e.fee], [402.9, 2]);
});
