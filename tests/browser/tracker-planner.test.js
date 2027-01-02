// Screen tests (C) for the day's hotel, route, calendar links, names, My Maps export, currency and duplicates.
'use strict';
process.env.TZ = 'Europe/Vienna'; // the trip's own time zone, so days are fixed
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openApp } = require('../harness/browser');
const { standardTrip } = require('../harness/server');

const NEW = { todo: 'not built yet (status: new)' };

function ci(tripId, name, type, local, extra = {}) {
  // Times are given as Vienna local time, as the check-in form records them.
  return Object.assign({ tripId, name, type, timestamp: new Date(local + ':00+01:00').toISOString(), lat: 48.2, lng: 16.37 }, extra);
}

async function openTracker(addCheckins) {
  let id;
  const app = await openApp({ setup: s => { id = standardTrip(s); addCheckins(s, id); } });
  app.run(`openTrip(${JSON.stringify(id)}); navigate('tracker')`);
  await app.settle(100);
  app.tripId = id;
  return app;
}

function dayOf(app, ds) {
  app.run('buildCalendar()');
  return app.run('S.calWeeks').flat().find(d => d.ds === ds);
}

// ---- D6. A day's hotel ----

const twoHotels = (s, id) => {
  s.saveCheckin(ci(id, 'Hotel A', 'hotel', '2025-03-10T15:00'));
  s.saveCheckin(ci(id, 'Hotel B', 'hotel', '2025-03-10T21:00'));
  s.saveCheckin(ci(id, 'Prater', 'attraction', '2025-03-11T10:00'));
};

test('D6.1 dayHotel.latestWins: two hotels on 03-10 at 15:00 and 21:00 → the day\'s hotel is B', async () => {
  const app = await openTracker(twoHotels);
  assert.equal(dayOf(app, '2025-03-10').hotel.name, 'Hotel B');
  app.close();
});

test('D6.2 dayHotel.carriesOver: no hotel check-in on 03-11 → that day\'s hotel is still B', async () => {
  const app = await openTracker(twoHotels);
  const day = dayOf(app, '2025-03-11');
  assert.equal(day.hotel && day.hotel.name, 'Hotel B');
  app.close();
});

test('D6.3 dayHotel.override: choosing Hotel A for 03-10 uses A in the calendar, the next day\'s carry-over and the route, and is kept', async () => {
  const app = await openTracker(twoHotels);
  const a = app.server.loadCheckins(app.tripId).find(c => c.name === 'Hotel A');
  app.run(`chooseDayHotel('2025-03-10')`);
  app.run(`saveDayHotel('2025-03-10', ${JSON.stringify(a.id)})`);
  await app.settle(50);
  assert.equal(dayOf(app, '2025-03-10').hotel.name, 'Hotel A');
  assert.equal(dayOf(app, '2025-03-11').hotel.name, 'Hotel A');
  const order = app.json('trackerRouteOrder(trackerCheckins())').map(c => c.name);
  assert.deepEqual(order, ['Hotel A', 'Prater']);   // without the choice: Hotel B, Prater
  assert.deepEqual(app.server.getDayHotels(app.tripId), { '2025-03-10': a.id });
  app.run(`saveDayHotel('2025-03-10', '')`);
  await app.settle(50);
  assert.equal(dayOf(app, '2025-03-10').hotel.name, 'Hotel B');
  assert.deepEqual(app.server.getDayHotels(app.tripId), {});
  app.close();
});

test('D6.4 dayHotel.overrideChoicesSameDay: the choice lists only hotels checked in that day, and only days with two or more offer it', async () => {
  const app = await openTracker((s, id) => {
    twoHotels(s, id);
    s.saveCheckin(ci(id, 'Hotel C', 'hotel', '2025-03-12T20:00'));
  });
  app.run('buildCalendar()');
  app.run(`chooseDayHotel('2025-03-10')`);
  const names = [...app.document.querySelectorAll('.day-hotel-choice')].map(b => b.textContent);
  assert.equal(names.length, 3, names.join(' | '));   // "latest of the day" + A + B
  assert.ok(names.some(n => /Hotel A/.test(n)) && names.some(n => /Hotel B/.test(n)));
  assert.ok(!names.some(n => /Hotel C/.test(n)));
  assert.equal(app.run(`_dayHotelChangeBtn(S.calWeeks.flat().find(d => d.ds === '2025-03-12'))`), '');
  assert.notEqual(app.run(`_dayHotelChangeBtn(S.calWeeks.flat().find(d => d.ds === '2025-03-10'))`), '');
  app.close();
});

test('D6.3 dayHotel.inBackup: the chosen hotels are part of the backup and come back on restore', () => {
  const { createServer } = require('../harness/server');
  const s = createServer();
  const id = standardTrip(s);
  const c = s.saveCheckin(ci(id, 'Hotel A', 'hotel', '2025-03-10T15:00'));
  s.saveDayHotel(id, '2025-03-10', c.id);
  const b = s.getBackup();
  assert.deepEqual(b.data[id].dayHotels, { '2025-03-10': c.id });
  s.deleteTrip(id);
  assert.deepEqual(s.getDayHotels(id), {});
  s.restoreBackup(JSON.parse(JSON.stringify(b)));
  assert.deepEqual(s.getDayHotels(id), { '2025-03-10': c.id });
});

test('D6.5 dayHotel.stopsAtFlightOut: the day with a flight-out check-in has no carried-over hotel', async () => {
  const app = await openTracker((s, id) => {
    s.saveCheckin(ci(id, 'Hotel B', 'hotel', '2025-03-10T21:00'));
    s.saveCheckin(ci(id, 'VIE', 'flight-out', '2025-03-11T10:00'));
  });
  assert.equal(dayOf(app, '2025-03-11').hotel, null);
  app.close();
});

test('D6.6 dayHotel.notPastLastCheckin: days after the last check-in get no carried-over hotel', async () => {
  const app = await openTracker(twoHotels);
  app.run("S.calFilterTo = '2025-03-13'");
  assert.equal(dayOf(app, '2025-03-13').hotel, null);
  app.close();
});

test('75.3/D6.2 sheetExport.sendsDayHotel: the calendar export sends each day\'s hotel, carried-over ones included', async () => {
  const app = await openTracker(twoHotels);
  app.run('buildCalendar(); exportCalendar()');
  await app.settle();
  const call = app.calls.find(c => c.name === 'exportCalendarToSheet');
  const days = call.args[0].weeks.flat();
  assert.equal(days.find(d => d.dd === '11').hotel.name, 'Hotel B');
  app.close();
});

// ---- 70. Route starts at the hotel ----

test('70.1 route.order.startsAtPrevHotel: day 2\'s route begins at day 1\'s hotel', async () => {
  const app = await openTracker((s, id) => {
    s.saveCheckin(ci(id, 'Belvedere', 'museum', '2025-03-10T10:00'));
    s.saveCheckin(ci(id, 'Hotel B', 'hotel', '2025-03-10T21:00'));
    s.saveCheckin(ci(id, 'Prater', 'attraction', '2025-03-11T10:00'));
  });
  const order = app.json('trackerRouteOrder(S.checkins)').map(c => c.name);
  assert.deepEqual(order, ['Belvedere', 'Hotel B', 'Prater']);
  app.close();
});

test('70.2/D6.2 route.order.carriedHotel: a two-night stay starts days 2 and 3 at the same hotel', async () => {
  const app = await openTracker((s, id) => {
    s.saveCheckin(ci(id, 'Hotel B', 'hotel', '2025-03-10T21:00'));
    s.saveCheckin(ci(id, 'Prater', 'attraction', '2025-03-11T10:00'));
    s.saveCheckin(ci(id, 'Schönbrunn', 'attraction', '2025-03-12T10:00'));
  });
  const order = app.json('trackerRouteOrder(S.checkins)').map(c => c.name);
  assert.deepEqual(order, ['Hotel B', 'Prater', 'Hotel B', 'Schönbrunn']);
  app.close();
});

test('69.3 trackerMap.numbering: a hotel visited on two mornings keeps one pin with one number', async () => {
  const app = await openTracker((s, id) => {
    s.saveCheckin(ci(id, 'Hotel B', 'hotel', '2025-03-10T21:00'));
    s.saveCheckin(ci(id, 'Prater', 'attraction', '2025-03-11T10:00'));
    s.saveCheckin(ci(id, 'Schönbrunn', 'attraction', '2025-03-12T10:00'));
  });
  const pins = app.json('trackerRoutePins(trackerRouteOrder(S.checkins)).map(p => [p.checkin.name, p.number])');
  assert.deepEqual(pins, [['Hotel B', 1], ['Prater', 2], ['Schönbrunn', 3]]);
  app.close();
});

// ---- 68. Google Maps links in the calendar ----

test('68.2 trackerCal.links.exactPlace: a check-in picked from Google links to that exact place', async () => {
  const app = await openTracker((s, id) => s.saveCheckin(ci(id, 'Belvedere', 'museum', '2025-03-10T10:00', { googlePlaceId: 'ChIJ1' })));
  app.run('buildCalendar()');
  const link = [...app.document.querySelectorAll('#calContent a')].find(a => a.textContent.includes('Belvedere'));
  assert.match(link.href, /query_place_id=ChIJ1/);
  app.close();
});

test('68.2 trackerCal.links.exactPlace: a hotel picked from Google also links to that exact place', async () => {
  const app = await openTracker((s, id) => s.saveCheckin(ci(id, 'Hotel Sacher', 'hotel', '2025-03-10T21:00', { googlePlaceId: 'ChIJH' })));
  app.run('buildCalendar()');
  const link = app.document.querySelector('#calContent .cal7-foot a');
  assert.match(link.href, /query_place_id=ChIJH/);
  app.close();
});

test('68.2 trackerCal.links.searchFallback: a typed-in check-in links to a search by its name', async () => {
  const app = await openTracker((s, id) => s.saveCheckin(ci(id, 'Cafe Central', 'restaurant', '2025-03-10T10:00')));
  app.run('buildCalendar()');
  const link = [...app.document.querySelectorAll('#calContent a')].find(a => a.textContent.includes('Cafe Central'));
  assert.match(link.href, /query=Cafe%20Central$/);
  app.close();
});

// ---- 64. Local and English names ----

test('64.2 names.localAndEnglish: Pravčická brána shows as "Pravčická brána (Pravčická Archway)"', async () => {
  const app = await openTracker(() => {});
  assert.equal(app.run('trackerLocationLabel({ name: "Pravcicka Archway" })'), 'Pravčická brána (Pravčická Archway)');
  app.close();
});

test('64.3 names.anyPlace: any place whose Google name differs shows both names', async () => {
  const app = await openTracker(() => {});
  assert.equal(app.run('trackerLocationLabel({ name: "Stephansdom", googlePlaceName: "St. Stephen\'s Cathedral" })'), "Stephansdom (St. Stephen's Cathedral)");
  app.close();
});

test('64.3 names.lookedUp: picking a Google suggestion in a Czech trip saves the place\'s Czech name too, and shows both', async () => {
  let id;
  const app = await openApp({
    maps: { places: { localNames: { ChIJpb: { cs: 'Pravčická brána', en: 'Pravčická Archway' } } } },
    setup: s => { id = standardTrip(s, { title: 'Czechia', country: 'Czech Republic', currency: 'CZK' }); }
  });
  app.run(`openTrip(${JSON.stringify(id)}); navigate('tracker'); showCheckinForm()`);
  await app.settle(100);
  const el = app.document.createElement('div');
  Object.entries({ 'data-name': 'Pravčická Archway', 'data-lat': '50.88', 'data-lng': '14.28', 'data-place-id': 'ChIJpb', 'data-type': 'attraction' })
    .forEach(([k, v]) => el.setAttribute(k, v));
  app.run('selectSuggestion')(el);
  await app.settle(50);
  assert.equal(app.maps.placeLookups.at(-1).requestedLanguage, 'cs');
  app.run('saveCheckinUI()');
  await app.settle(100);
  const c = app.server.loadCheckins(id)[0];
  assert.deepEqual([c.localName, c.googlePlaceName], ['Pravčická brána', 'Pravčická Archway']);
  assert.equal(app.run('trackerLocationLabel')(c), 'Pravčická brána (Pravčická Archway)');
  app.close();
});

test('64.3 names.noLookupInEnglish: in a trip to an English-speaking country no second name is looked up', async () => {
  let id;
  const app = await openApp({ maps: { places: {} }, setup: s => { id = standardTrip(s, { title: 'UK', country: 'United Kingdom', currency: 'GBP' }); } });
  app.run(`openTrip(${JSON.stringify(id)}); navigate('tracker'); showCheckinForm()`);
  await app.settle(100);
  const el = app.document.createElement('div');
  Object.entries({ 'data-name': 'Big Ben', 'data-lat': '51.5', 'data-lng': '-0.12', 'data-place-id': 'ChIJbb' }).forEach(([k, v]) => el.setAttribute(k, v));
  app.run('selectSuggestion')(el);
  await app.settle(50);
  assert.equal(app.maps.placeLookups.length, 0);
  app.close();
});

// ---- 73, 74. My Maps export ----

async function exportKml(app) {
  app.run('exportTrackerKml()');
  await app.settle();
  const blobs = app.run('window.__downloads') || [];
  return blobs.length ? blobs[blobs.length - 1].text() : null;
}

const kmlTrip = (s, id) => {
  s.saveCheckin(ci(id, 'Hotel "Sacher" & Spa <Wien>', 'hotel', '2025-03-10T21:00'));
  s.saveCheckin(ci(id, 'Belvedere', 'museum', '2025-03-10T10:00'));
  s.saveCheckin(ci(id, 'No GPS', 'place', '2025-03-10T12:00', { lat: null, lng: null }));
};

test('73.1 kml.singleFolder / kml.allLocatedIncluded: one folder named after the trip, with every located check-in', async () => {
  const app = await openTracker(kmlTrip);
  const kml = await exportKml(app);
  assert.equal((kml.match(/<Folder>/g) || []).length, 1);
  assert.match(kml, /<Folder><name>Austria 2025<\/name>/);
  assert.equal((kml.match(/<Placemark>/g) || []).length, 2);
  assert.doesNotMatch(kml, /No GPS/);
  app.close();
});

test('73.2 kml.safeText: quotes, & and < > in names are escaped', async () => {
  const app = await openTracker(kmlTrip);
  const kml = await exportKml(app);
  assert.match(kml, /Hotel &quot;Sacher&quot; &amp; Spa &lt;Wien&gt;/);
  app.close();
});

test('74.1 kml.iconsSupported / kml.hotelPurple: icons come from Google\'s My Maps set, and hotels are purple', async () => {
  const app = await openTracker(kmlTrip);
  const kml = await exportKml(app);
  (kml.match(/<href>[^<]+<\/href>/g) || []).forEach(h => assert.match(h, /^<href>https:\/\/maps\.google\.com\/mapfiles\/kml\//));
  assert.match(kml, /<Style id="ci-hotel-normal"><IconStyle><color>ffA21F7B<\/color>/);
  app.close();
});

// ---- 6. Suggest currency ----

test('6.1 currency.suggest.map: Austria → EUR, Czechia → CZK, Japan → JPY', async () => {
  const app = await openTracker(() => {});
  assert.deepEqual(['Austria', 'Czechia', 'Japan'].map(c => app.run(`countryToCur(${JSON.stringify(c)})`)), ['EUR', 'CZK', 'JPY']);
  app.close();
});

test('6.2 currency.suggest.mapUnknown: an unknown country gives no suggestion', async () => {
  const app = await openTracker(() => {});
  assert.equal(app.run('countryToCur("Atlantis")') || '', '');
  app.close();
});

// ---- 77. Bank duplicates ----

async function bankWith(place) {
  let id;
  const app = await openApp({ setup: s => { id = standardTrip(s); s.savePlanPlace(Object.assign({ tripId: id }, place)); } });
  app.run(`openTrip(${JSON.stringify(id)}); navigate('planner')`);
  await app.settle(100);
  return app;
}

test('77.2 plan.dup.warns: "Belvedere" within about 20 m of an existing "Belvedere" is found as a duplicate', async () => {
  const app = await bankWith({ name: 'Belvedere', type: 'museum', lat: 48.19100, lng: 16.38100 });
  assert.ok(app.run('_findDuplicatePlanPlace(" belvedere ", 48.19109, 16.38100)'), 'about 10 m away should warn');
  app.close();
});

test('77.3 plan.dup.farNoWarn: the same name 500 m away is not a duplicate', async () => {
  const app = await bankWith({ name: 'Belvedere', type: 'museum', lat: 48.19100, lng: 16.38100 });
  assert.equal(app.run('_findDuplicatePlanPlace("Belvedere", 48.19550, 16.38100)'), null);
  app.close();
});
