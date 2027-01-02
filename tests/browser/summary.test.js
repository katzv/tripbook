// Screen tests (C) for the trip summary (101–107), with the Google Maps stand-in.
'use strict';
process.env.TZ = 'Europe/Vienna';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openApp } = require('../harness/browser');
const { standardTrip, expense } = require('../harness/server');

const H = { lat: 48.2039, lng: 16.3696 };   // Hotel Sacher
const A = { lat: 48.1915, lng: 16.3809 };   // Belvedere
const B = { lat: 48.2166, lng: 16.3959 };   // Prater

function ci(tripId, name, type, local, pos, extra = {}) {
  return Object.assign({ tripId, name, type, timestamp: new Date(local + ':00+01:00').toISOString(),
    lat: pos ? pos.lat : null, lng: pos ? pos.lng : null }, extra);
}

const same = (p, q) => Math.abs(p.lat - q.lat) < 1e-6 && Math.abs(p.lng - q.lng) < 1e-6;
// The stand-in's driving distances: hotel → Belvedere 12 km, Belvedere → Prater 30 km, anything else 5 km.
function drive(from, to) {
  if (same(from, H) && same(to, A)) return 12;
  if (same(from, A) && same(to, B)) return 30;
  return 5;
}

const dayTrip = (s, id) => {
  s.saveCheckin(ci(id, 'Hotel Sacher', 'hotel', '2025-03-10T21:00', H));
  s.saveCheckin(ci(id, 'Belvedere', 'museum', '2025-03-11T10:00', A));
  s.saveCheckin(ci(id, 'No GPS cafe', 'restaurant', '2025-03-11T12:00', null));
  s.saveCheckin(ci(id, 'Prater', 'attraction', '2025-03-11T16:00', B));
};

async function openSummary(setup, opts = {}) {
  let id;
  const app = await openApp(Object.assign({ maps: { drive } }, opts, { setup: s => { id = standardTrip(s); if (setup) setup(s, id); } }));
  app.run(`openTrip(${JSON.stringify(id)})`);
  await app.settle(80);
  app.run("navigate('summary')");
  await app.settle(300);
  app.tripId = id;
  return app;
}

const active = app => app.document.querySelector('.view.active').id.replace('view-', '');
const driveDays = app => app.json('S.summaryDrive');

test('101.1 summary.open: the trip\'s Summary button opens the summary, with home and back', async () => {
  const app = await openSummary(dayTrip);
  assert.equal(active(app), 'summary');
  assert.ok(app.document.querySelector('#sumSpending'), 'spending section');
  assert.ok(app.document.querySelector('#sumHotels'), 'hotels section');
  assert.ok(app.document.querySelector('#summary-map'), 'map section');
  assert.ok(app.document.querySelector('#sumCalContent'), 'check-ins section');
  assert.ok(!app.document.getElementById('hHome').classList.contains('hide'));
  app.close();
});

test('102.1 summary.spending.matchesReport: the total, each category and the per-day average match the report', async () => {
  const app = await openSummary((s, id) => {
    s.addExpense(expense(id, { amountILS: 700 }));
    s.addExpense(expense(id, { type: 'Lodging', amountILS: 1200, expense: 'Hotel Sacher', info2: '2025-03-10 to 2025-03-13' }));
  });
  const t = app.document.getElementById('sumSpending').textContent.replace(/\s+/g, ' ');
  assert.match(t, /1,900/);            // total
  assert.match(t, /271(\.43)?\s*\/day/);  // 1,900 / 7 days
  assert.match(t, /Meals[^₪]*₪ ?700/);
  assert.match(t, /₪ ?200(\.00)? per night/);   // 1,200 / 6 nights
  app.close();
});

test('103.1 summary.hotels.shown: the hotel table lists each hotel with nights, price per night and breakfast', async () => {
  const app = await openSummary((s, id) => {
    s.addExpense(expense(id, { type: 'Lodging', amountILS: 600, expense: 'Hotel A', info2: '2025-03-09 to 2025-03-12', breakfastIncluded: true }));
    s.addExpense(expense(id, { type: 'Lodging', amountILS: 300, expense: 'hotel a ', info2: '2025-03-09 to 2025-03-12' }));
  });
  const rows = [...app.document.querySelectorAll('#sumHotels tbody tr')].map(r => [...r.cells].map(c => c.textContent.trim()));
  assert.equal(rows.length, 1, JSON.stringify(rows));
  const [name, , nights, perNight, breakfast] = rows[0];
  assert.deepEqual([name, nights, breakfast], ['Hotel A', '3', 'Yes']);
  assert.match(perNight, /^₪ ?300(\.00)?$/);
  app.close();
});

test('104.1 summary.map.sameAsTracker: the summary map shows the same numbered pins and route as the Tracker map', async () => {
  const app = await openSummary(dayTrip);
  const map = app.run('S.summaryMap');
  assert.ok(map, 'the summary map was drawn');
  const pins = app.maps.pinsOn(map).map(m => m.title);
  assert.deepEqual(pins, ['Hotel Sacher', 'Belvedere', 'Prater']);
  const [line] = app.maps.linesOn(map);
  assert.equal(line.path.length, 3);
  app.close();
});

test('105.1/105.2 drive.daySum / drive.skipsUnlocated: hotel → Belvedere 12 km and Belvedere → Prater 30 km make 42 km that day; the cafe without a location is skipped', async () => {
  const app = await openSummary(dayTrip);
  const day = driveDays(app).days.find(d => d.date === '2025-03-11');
  assert.equal(day.km, 42);
  assert.ok(!app.maps.routes.some(r => r.origin.lat == null || r.destination.lat == null));
  assert.match(app.document.getElementById('sumDrive').textContent, /42 km/);
  app.close();
});

test('105.3 drive.flightNotCounted: a flight-out followed by a flight-in adds 0 km and asks for no route', async () => {
  const app = await openSummary((s, id) => {
    s.saveCheckin(ci(id, 'VIE', 'flight-out', '2025-03-11T08:00', H));
    s.saveCheckin(ci(id, 'FCO', 'flight-in', '2025-03-11T10:00', { lat: 41.8, lng: 12.25 }));
  });
  assert.equal(driveDays(app).totalKm, 0);
  assert.equal(app.maps.routes.length, 0);
  app.close();
});

test('105.4 drive.tripTotal: the trip total is the sum of the days', async () => {
  const app = await openSummary((s, id) => {
    dayTrip(s, id);
    s.saveCheckin(ci(id, 'Schönbrunn', 'attraction', '2025-03-12T10:00', { lat: 48.1845, lng: 16.3122 }));
  });
  const d = driveDays(app);
  assert.equal(d.totalKm, d.days.reduce((a, x) => a + x.km, 0));
  assert.ok(d.totalKm > 42);
  assert.match(app.document.getElementById('sumDrive').textContent, new RegExp('Total[^0-9]*' + d.totalKm + ' km'));
  app.close();
});

test('105.5 drive.legsCached: each leg is asked for once; opening the summary again asks for nothing', async () => {
  const app = await openSummary(dayTrip);
  const asked = app.maps.routes.length;
  assert.equal(asked, 2);
  assert.equal(Object.keys(app.server.getDriveLegs(app.tripId)).length, 2);
  app.run("navigate('trip'); navigate('summary')");
  await app.settle(300);
  assert.equal(app.maps.routes.length, asked);
  assert.equal(driveDays(app).days.find(d => d.date === '2025-03-11').km, 42);
  app.close();
});

test('106.1 summary.checkins.sameAsTracker: the summary shows the Tracker\'s calendar, with the list view too', async () => {
  const app = await openSummary(dayTrip);
  const cal = app.document.getElementById('sumCalContent');
  assert.ok(cal.querySelector('.cal7-table'), 'calendar grid');
  assert.match(cal.textContent, /Belvedere/);
  app.run("S.trackerCalView = 'list'; buildCalendar()");
  assert.ok(cal.querySelector('.cal-list'), 'list view');
  assert.match(cal.textContent, /Prater/);
  app.close();
});

test('107.1/107.2 summary.export.choices: the export dialog offers spending, check-ins and map, and PDF or Google Sheet; it sends only what is ticked', async () => {
  const app = await openSummary(dayTrip);
  app.run('showSummaryExport()');
  const d = app.document;
  ['sxSpending', 'sxCheckins', 'sxMap'].forEach(id => assert.ok(d.getElementById(id).checked, id + ' ticked by default'));
  assert.deepEqual([...d.querySelectorAll('input[name="sxFormat"]')].map(i => i.value), ['pdf', 'sheet']);
  d.getElementById('sxMap').checked = false;
  d.querySelector('input[name="sxFormat"][value="sheet"]').checked = true;
  app.run('doSummaryExport()');
  await app.settle(200);
  const call = app.calls.find(c => c.name === 'exportTripSummary');
  assert.ok(call, 'export was sent');
  const p = call.args[0];
  assert.deepEqual([p.format, p.parts.spending, p.parts.checkins, p.parts.map], ['sheet', true, true, false]);
  assert.ok(p.calendar && p.calendar.weeks.length, 'calendar laid out as in 75');
  app.close();
});

test('107.1 summary.export.nothingTicked: with nothing ticked the export does not start and says why', async () => {
  const app = await openSummary(dayTrip);
  app.run('showSummaryExport()');
  ['sxSpending', 'sxCheckins', 'sxMap'].forEach(id => { app.document.getElementById(id).checked = false; });
  app.run('doSummaryExport()');
  await app.settle(50);
  assert.ok(!app.calls.some(c => c.name === 'exportTripSummary'));
  assert.match(app.document.getElementById('toast').textContent, /choose/i);
  app.close();
});

test('107.3 summary.export.mapPicture: the map part sends a map picture address and a Google Maps link', async () => {
  const app = await openSummary(dayTrip);
  app.run('showSummaryExport()');
  app.run('doSummaryExport()');
  await app.settle(200);
  const p = app.calls.find(c => c.name === 'exportTripSummary').args[0];
  assert.match(p.map.imageUrl, /^https:\/\/maps\.googleapis\.com\/maps\/api\/staticmap\?/);
  assert.match(p.map.link, /^https:\/\/www\.google\.com\/maps\/dir\//);
  assert.equal(p.drive.totalKm, 42);
  app.close();
});
