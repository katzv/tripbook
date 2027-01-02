// Screen tests (C) for the check-in form, the check-in list, the Tracker calendar and link repair.
'use strict';
process.env.TZ = 'Europe/Vienna';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openApp } = require('../harness/browser');
const { standardTrip } = require('../harness/server');

const HERE = { lat: 48.2082, lng: 16.3738 };
const nearby = [
  { place_id: 'ChIJsacher', name: 'Hotel Sacher', types: ['lodging', 'point_of_interest'], geometry: { location: { lat: () => 48.2039, lng: () => 16.3696 } } },
  { place_id: 'ChIJalb', name: 'Albertina', types: ['museum', 'point_of_interest'], geometry: { location: { lat: () => 48.2046, lng: () => 16.3681 } } }
];
const pred = (id, main, sub) => ({ place_id: id, structured_formatting: { main_text: main, secondary_text: sub } });

function ci(tripId, name, type, local, extra = {}) {
  return Object.assign({ tripId, name, type, timestamp: new Date(local + ':00+01:00').toISOString(), lat: 48.2, lng: 16.37 }, extra);
}

async function openTracker(setup, opts = {}) {
  let id;
  const app = await openApp(Object.assign({ maps: { places: opts.places || {} } }, opts, { setup: s => { id = standardTrip(s); if (setup) setup(s, id); } }));
  app.run(`openTrip(${JSON.stringify(id)}); navigate('tracker')`);
  await app.settle(100);
  app.tripId = id;
  return app;
}
const $ = (app, id) => app.document.getElementById(id);
const suggestions = app => [...app.document.querySelectorAll('#ciSuggest .suggest-item')];

// ---- 52. Device location ----

test('52.1 checkin.form.location: a new check-in asks for the device location and says "location found"', async () => {
  const app = await openTracker(null, { geo: HERE });
  app.run('showCheckinForm()');
  await app.settle(50);
  assert.deepEqual(app.json('S.gpsCoords'), HERE);
  assert.match($(app, 'gpsText').textContent, /location found/i);
  app.close();
});

test('52.2 checkin.form.noLocation: with location denied the form says so and still saves without a location', async () => {
  const app = await openTracker(null, { geo: null });
  app.run('showCheckinForm()');
  await app.settle(50);
  assert.match($(app, 'gpsText').textContent, /not available|denied|unavailable/i);
  $(app, 'ciName').value = 'Cafe Central';
  app.run('saveCheckinUI()');
  await app.settle(100);
  const [c] = app.server.loadCheckins(app.tripId);
  assert.equal(c.name, 'Cafe Central');
  assert.ok(c.lat == null || c.lat === '');
  app.close();
});

// ---- 53–55. Suggestions ----

test('53.1 checkin.form.nearby: with a location and nothing typed, nearby places are offered and one tap fills the form', async () => {
  const app = await openTracker(null, { geo: HERE, places: { nearby } });
  app.run('showCheckinForm()');
  await app.settle(80);
  assert.deepEqual(suggestions(app).map(s => s.dataset.name), ['Hotel Sacher', 'Albertina']);
  suggestions(app)[1].click();
  await app.settle(30);
  assert.equal($(app, 'ciName').value, 'Albertina');
  assert.equal(app.run('S.selectedType || document.getElementById("ciType").value'), 'museum');
  assert.deepEqual(app.json('S.gpsCoords'), { lat: 48.2046, lng: 16.3681 });
  app.close();
});

test('54.1 checkin.search.bias: typing searches near the device, or near the trip country without a location', async () => {
  for (const geo of [HERE, null]) {
    const app = await openTracker(null, { geo, places: { predictions: [pred('ChIJst', 'Stephansdom', 'Vienna')] } });
    app.run('showCheckinForm()');
    await app.settle(50);
    $(app, 'ciName').value = 'Steph';
    app.run('onCiNameInput()');
    await new Promise(r => setTimeout(r, 700));
    await app.settle();
    const req = app.maps.predictionRequests.at(-1);
    const c = req.locationBias.center;
    if (geo) assert.deepEqual([c.lat, c.lng], [HERE.lat, HERE.lng]);
    else assert.deepEqual([c.lat, c.lng], [47.5, 14.5]);   // Austria
    assert.deepEqual(suggestions(app).map(s => s.dataset.name), ['Stephansdom']);
    app.close();
  }
});

test('54.2 checkin.search.notLimited: the search is not limited to the trip country, so "Ben Gurion" finds the airport', async () => {
  const app = await openTracker(null, { geo: null, places: { predictions: [pred('ChIJbg', 'Ben Gurion Airport', 'Lod, Israel')] } });
  app.run('showCheckinForm()');
  await app.settle(50);
  $(app, 'ciName').value = 'Ben Gurion';
  app.run('onCiNameInput()');
  await new Promise(r => setTimeout(r, 700));
  await app.settle();
  const req = app.maps.predictionRequests.at(-1);
  assert.ok(!req.componentRestrictions && !req.locationRestriction, 'no country limit');
  assert.deepEqual(suggestions(app).map(s => s.dataset.name), ['Ben Gurion Airport']);
  app.close();
});

test('55.1 checkin.suggest.setsType: a hotel suggestion fills its location and sets Hotel; a museum sets Museum', async () => {
  const places = { details: { ChIJh: { lat: 48.2039, lng: 16.3696, types: ['lodging'] }, ChIJm: { lat: 48.2046, lng: 16.3681, types: ['museum'] } } };
  const app = await openTracker(null, { geo: null, places });
  for (const [id, name, want] of [['ChIJh', 'Hotel Sacher', 'hotel'], ['ChIJm', 'Albertina', 'museum']]) {
    app.run('showCheckinForm()');
    await app.settle(30);
    const el = app.document.createElement('div');
    Object.entries({ 'data-name': name, 'data-lat': '', 'data-lng': '', 'data-place-id': id, 'data-type': '' }).forEach(([k, v]) => el.setAttribute(k, v));
    app.run('selectSuggestion')(el);
    await app.settle(50);
    assert.equal($(app, 'ciType').value, want, name);
    assert.ok(app.json('S.gpsCoords').lat > 48, name + ' has a location');
  }
  app.close();
});

// ---- 61. The form keeps what was typed ----

test('61.1 checkin.form.kept: a typed name is still there after visiting the Planner and coming back', async () => {
  const app = await openTracker(null, { geo: null });
  app.run('showCheckinForm()');
  await app.settle(30);
  $(app, 'ciName').value = 'Naschmarkt';
  app.run("navBtn('planner')"); await app.settle(80);
  app.run("navBtn('tracker')"); await app.settle(80);
  assert.equal($(app, 'ciName').value, 'Naschmarkt');
  assert.notEqual($(app, 'ci-form-wrap').style.display, 'none');
  app.close();
});

test('61.2 checkin.form.clearedAfterSave: after saving, the form is empty again', async () => {
  const app = await openTracker(null, { geo: null });
  app.run('showCheckinForm()');
  await app.settle(30);
  $(app, 'ciName').value = 'Naschmarkt';
  app.run('saveCheckinUI()');
  await app.settle(100);
  app.run('showCheckinForm()');
  assert.equal($(app, 'ciName').value, '');
  app.close();
});

// ---- 62.3 Repair report ----

test('62.3 repair.report: the repair report lists what was changed and what was left as it was', async () => {
  const app = await openTracker((s, id) => {
    s.saveCheckin(ci(id, 'Belvedere', 'museum', '2025-03-10T10:00', { lat: 48.1915, lng: 16.3809, googlePlaceId: 'OLD' }));
    s.saveCheckin(ci(id, 'Nowhere Cafe', 'restaurant', '2025-03-10T12:00', { lat: 48.2, lng: 16.37 }));
  }, { places: { search: q => /Belvedere/.test(q) ? [{ place_id: 'NEW', name: 'Belvedere', lat: 48.1915, lng: 16.3809 }] : [] } });
  app.run('repairTrackerPlaceIds()');
  await app.settle(400);
  const t = $(app, 'modalBg').textContent.replace(/\s+/g, ' ');
  assert.match(t, /corrected 1 Place ID/);
  assert.match(t, /left 1 unmatched location unchanged/);
  assert.match(t, /Nowhere Cafe/);
  assert.equal(app.server.loadCheckins(app.tripId).find(c => c.name === 'Belvedere').googlePlaceId, 'NEW');
  app.close();
});

// ---- 63–68. The check-in list and calendar ----

const days = (s, id) => {
  s.saveCheckin(ci(id, 'Belvedere', 'museum', '2025-03-09T10:00'));
  s.saveCheckin(ci(id, 'Hotel Sacher', 'hotel', '2025-03-09T21:00', { googlePlaceId: 'ChIJsacher' }));
  s.saveCheckin(ci(id, 'No GPS cafe', 'restaurant', '2025-03-10T12:00', { lat: null, lng: null }));
  s.saveCheckin(ci(id, 'Prater', 'attraction', '2025-03-12T16:00', { googlePlaceId: 'ChIJprater' }));
};

test('63.2 checkinList.dayHeading: each day heading shows the weekday in English and Hebrew', async () => {
  const app = await openTracker(days);
  const labels = [...app.document.querySelectorAll('#ciList .dg-label')].map(l => l.textContent);
  assert.match(labels[0], /Sun \(יום א׳\)/);
  assert.match(labels[1], /Mon \(יום ב׳\)/);
  app.close();
});

test('64.1 checkinList.rowFields: each row shows its type, time and whether it has a location', async () => {
  const app = await openTracker(days);
  const rows = [...app.document.querySelectorAll('#ciList .ci-card')].map(r => r.textContent.replace(/\s+/g, ' '));
  const cafe = rows.find(r => /No GPS cafe/.test(r)), museum = rows.find(r => /Belvedere/.test(r));
  assert.match(museum, /Museum · .*10:00/);
  assert.match(museum, /📡 48\.2000, 16\.3700/);
  assert.match(cafe, /No location/);
  app.close();
});

async function calendar(setup) {
  const app = await openTracker(setup);
  app.run("switchTrackerTab('cal')");
  await app.settle(50);
  return app;
}
const calDays = app => [...app.document.querySelectorAll('#calContent .cal7-cell:not(.vacant) .cal7-hdr')].map(h => h.textContent.slice(0, 5));

test('65.1 trackerCal.weeks: weeks run Sunday to Saturday; each day lists its check-ins, with the hotel shown apart', async () => {
  const app = await calendar(days);
  const dow = [...app.document.querySelectorAll('#calContent .cal7-th')].map(th => th.textContent);
  assert.deepEqual(dow.slice(0, 7).map(d => d.slice(0, 3)), ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
  const sun = [...app.document.querySelectorAll('#calContent .cal7-cell')].find(c => /^09\/03/.test(c.querySelector('.cal7-hdr').textContent));
  assert.match(sun.querySelector('.cal7-body').textContent, /Belvedere/);
  assert.doesNotMatch(sun.querySelector('.cal7-body').textContent, /Hotel Sacher/);
  assert.match(sun.querySelector('.cal7-foot').textContent, /Hotel Sacher/);
  app.close();
});

test('66.1 trackerCal.defaultRange: by default the calendar runs from the first to the last check-in', async () => {
  const app = await calendar(days);
  assert.deepEqual(calDays(app), ['09/03', '10/03', '11/03', '12/03']);
  app.close();
});

test('66.2 trackerCal.narrow: narrowing to 03-10 … 03-11 with the single calendar shows only those days', async () => {
  const app = await calendar(days);
  app.run("openDrp('trackerCal'); drpClickDay('2025-03-10'); drpClickDay('2025-03-11'); drpConfirm()");
  assert.deepEqual(calDays(app), ['10/03', '11/03']);
  app.close();
});

test('68.1 trackerCal.links: check-in and hotel names in the calendar open Google Maps', async () => {
  const app = await calendar(days);
  const links = [...app.document.querySelectorAll('#calContent a')].map(a => [a.textContent.trim(), a.href]);
  const byName = n => links.find(([t]) => t.includes(n));
  assert.match(byName('Prater')[1], /^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=Prater&query_place_id=ChIJprater/);
  assert.match(byName('Hotel Sacher')[1], /^https:\/\/www\.google\.com\/maps\//);
  app.close();
});

// ---- G7.2 The "my location" control fits every screen ----

test('G7.2 map.myLocation.fits: the control sits inside the map\'s corner, so it shows on a 320 × 568 phone and a large window', async () => {
  const app = await openTracker(null, { maps: true });
  const btn = app.document.createElement('button');
  btn.className = 'map-location-btn';
  app.document.body.appendChild(btn);
  const cs = app.window.getComputedStyle(btn);
  assert.equal(cs.position, 'absolute');
  const right = parseFloat(cs.right), bottom = parseFloat(cs.bottom), size = parseFloat(cs.width);
  assert.ok(right >= 0 && right + size <= 320, 'fits 320 px across');
  assert.ok(bottom >= 0 && bottom + size <= 568 / 2, 'fits in a half-height map on a 568 px phone');
  assert.ok(!/%|vw|vh/.test(cs.right + cs.bottom), 'placed in px from the corner, whatever the window size');
  app.close();
});
