// Screen tests (C) for the trip list, the new-trip form, the date picker (G3) and the trip import preview.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openApp } = require('../harness/browser');
const { standardTrip } = require('../harness/server');

const threeTrips = s => ['A', 'B', 'C'].forEach(t => standardTrip(s, { title: t }));
const cards = app => [...app.document.querySelectorAll('#trips-list .trip-card')];
const titles = app => cards(app).map(c => c.querySelector('.trip-card-title').textContent);
const toastText = app => app.document.getElementById('toast').textContent;

// ---- 2. First load ----

test('2.1 load.indicator: until the trips arrive the loading screen shows and the trip list is empty', async () => {
  const app = await openApp({ delay: 300, setup: threeTrips });
  await new Promise(r => setTimeout(r, 100));
  assert.notEqual(app.document.getElementById('loading').style.display, 'none');
  assert.equal(cards(app).length, 0);
  await new Promise(r => setTimeout(r, 700));
  await app.settle(400);
  assert.equal(app.document.getElementById('loading').style.display, 'none');
  assert.equal(cards(app).length, 3);
  app.close();
});

test('2.2 load.failure: when loading fails the loading screen goes and an error with Retry takes its place', async () => {
  const app = await openApp({ failing: ['getTrips'] });
  await app.settle(400);
  assert.equal(app.document.getElementById('loading').style.display, 'none');
  const list = app.document.getElementById('trips-list');
  assert.match(list.textContent, /could not load/i);
  assert.ok([...list.querySelectorAll('button')].some(b => /retry/i.test(b.textContent)));
  app.close();
});

// ---- 5. New trip ----

test('5.3 trip.create.needsTitle: a trip without a title is refused, with a message, and nothing is saved', async () => {
  const app = await openApp();
  app.run("navigate('new-trip')");
  app.run("addCtag('Austria')");
  app.document.getElementById('fTripCurrency').value = 'EUR';
  app.run('saveTrip()');
  await app.settle(50);
  assert.match(toastText(app), /title/i);
  assert.equal(app.server.getTrips().length, 0);
  app.close();
});

// ---- 7. Country suggestions ----

test('7.1/7.2 country.suggest: "aus", "AUS" and "Aus" match Austria and Australia in the country list', async () => {
  const app = await openApp();
  const options = [...app.document.querySelectorAll('#dl-countries option')].map(o => o.value);
  for (const q of ['aus', 'AUS', 'Aus']) {
    const hits = options.filter(o => o.toLowerCase().startsWith(q.toLowerCase()));
    assert.ok(hits.includes('Austria') && hits.includes('Australia'), q + ': ' + hits.join(', '));
  }
  assert.equal(app.document.getElementById('ctagInput').getAttribute('list'), 'dl-countries');
  app.close();
});

// ---- 8. Trip cards ----

test('8.1 tripCard.fields: each card shows countries, currency, date range and 7 days for the standard trip', async () => {
  const app = await openApp({ setup: s => standardTrip(s, { country: 'Austria, Czech Republic' }) });
  await app.settle(100);
  const t = cards(app)[0].textContent.replace(/\s+/g, ' ');
  assert.match(t, /Austria, Czech Republic/);
  assert.match(t, /EUR/);
  assert.match(t, /Mar 9, 2025 – Mar 15, 2025/);
  assert.match(t, /7 days/);
  app.close();
});

test('8.2 tripCard.noDates: a trip without dates shows no day count', async () => {
  const app = await openApp({ setup: s => standardTrip(s, { startDate: '', endDate: '' }) });
  await app.settle(100);
  assert.doesNotMatch(cards(app)[0].textContent, /days/);
  app.close();
});

// ---- 9–11. Reordering trips ----

// Cards are 100 px tall, one under another (jsdom has no layout, so the test gives them one).
function layOut(app) {
  cards(app).forEach((c, i) => {
    Object.defineProperty(c, 'offsetHeight', { configurable: true, value: 100 });
    c.getBoundingClientRect = () => ({ top: i * 100, left: 0, width: 300, height: 100, bottom: i * 100 + 100, right: 300 });
  });
}
function pointer(app, type, el, y, kind = 'touch') {
  const e = { pointerId: 1, pointerType: kind, button: 0, clientX: 10, clientY: y, currentTarget: el, target: el, preventDefault() {}, stopPropagation() {} };
  app.window[{ down: 'startTripReorder', move: 'moveTripReorder', up: 'finishTripReorder' }[type]](e, type === 'down' ? el.closest('.trip-card').dataset.tripId : undefined);
}
function drag(app, fromIdx, toY, kind) {
  layOut(app);
  const handle = cards(app)[fromIdx].querySelector('.trip-drag-handle');
  pointer(app, 'down', handle, fromIdx * 100 + 50, kind);
  pointer(app, 'move', handle, fromIdx * 100 + 70, kind);
  pointer(app, 'move', handle, toY, kind);
  pointer(app, 'up', handle, toY, kind);
}

test('9.3 trip.reorder.touchAndMouse: dragging C above A works with a finger and with a mouse, and is saved', async () => {
  for (const kind of ['touch', 'mouse']) {
    const app = await openApp({ setup: threeTrips });
    await app.settle(100);
    drag(app, 2, 10, kind);
    await app.settle(50);
    assert.deepEqual(titles(app), ['C', 'A', 'B'], kind);
    assert.deepEqual(app.server.getTrips().map(t => t.title), ['C', 'A', 'B'], kind);
    app.close();
  }
});

test('10.1 trip.reorder.saveFails: when saving the new order fails, the list goes back and an error shows', async () => {
  const app = await openApp({ setup: threeTrips, failing: ['updateTripOrder'] });
  await app.settle(100);
  drag(app, 2, 10);
  await app.settle(50);
  assert.deepEqual(titles(app), ['A', 'B', 'C']);
  assert.match(toastText(app), /could not save trip order/i);
  app.close();
});

test('11.1 trip.reorder.scrollIgnored: a swipe on a card that is not on the handle reorders nothing and saves nothing', async () => {
  const app = await openApp({ setup: threeTrips });
  await app.settle(100);
  layOut(app);
  const handle = cards(app)[0].querySelector('.trip-drag-handle');
  pointer(app, 'down', handle, 50);
  pointer(app, 'move', handle, 52);      // a wobble under 6 px is not a drag
  pointer(app, 'up', handle, 52);
  await app.settle(50);
  assert.deepEqual(titles(app), ['A', 'B', 'C']);
  assert.ok(!app.calls.some(c => c.name === 'updateTripOrder'));
  app.close();
});

test('11.2 trip.tapOpens: a short tap on a trip opens it without reordering', async () => {
  const app = await openApp({ setup: threeTrips });
  await app.settle(100);
  cards(app)[1].click();
  await app.settle(80);
  assert.equal(app.run('S.currentTrip.title'), 'B');
  assert.ok(!app.calls.some(c => c.name === 'updateTripOrder'));
  app.close();
});

// ---- 12, 13, 14. Edit, default screen, delete ----

test('12.1 trip.update.titleImmediate: a new title from the trip list shows at once, before the server answers', async () => {
  const app = await openApp({ setup: s => standardTrip(s) });
  await app.settle(100);
  app.net.delay = 500;
  app.run(`editTripTitle(${JSON.stringify(app.server.getTrips()[0].id)})`);
  app.document.getElementById('fEditTitle').value = 'Vienna 2025';
  app.run('saveTripEdits()');
  await new Promise(r => setTimeout(r, 20));
  assert.deepEqual(titles(app), ['Vienna 2025']);
  await new Promise(r => setTimeout(r, 700));
  assert.equal(app.server.getTrips()[0].title, 'Vienna 2025');
  app.close();
});

test('13.1 trip.defaultView: a trip set to Planner, Tracker, Report or Expenses opens there', async () => {
  for (const [view, active, tab] of [['planner', 'planner'], ['tracker', 'tracker'], ['report', 'trip', 'report'], ['trip', 'trip']]) {
    const app = await openApp({ setup: s => standardTrip(s, { defaultView: view }) });
    await app.settle(100);
    const id = app.server.getTrips()[0].id;
    app.server.updateTrip(Object.assign({}, app.server.getTrips()[0], { defaultView: view }));
    app.run(`S.trips[0].defaultView = ${JSON.stringify(view)}; openTrip(${JSON.stringify(id)})`);
    await app.settle(100);
    assert.equal(app.document.querySelector('.view.active').id, 'view-' + active, view);
    if (tab) assert.ok(app.document.getElementById('tab-exp-report').classList.contains('on'), 'report tab');
    app.close();
  }
});

test('13.2 trip.defaultView.none: a trip with no setting opens in Expenses', async () => {
  const app = await openApp({ setup: s => standardTrip(s) });
  await app.settle(100);
  app.run(`delete S.trips[0].defaultView; openTrip(S.trips[0].id)`);
  await app.settle(100);
  assert.equal(app.document.querySelector('.view.active').id, 'view-trip');
  app.close();
});

test('14.1 trip.delete.confirm: deleting a trip asks first; Cancel keeps everything', async () => {
  const app = await openApp({ setup: s => standardTrip(s) });
  await app.settle(100);
  app.run('confirmDelTrip(S.trips[0].id)');
  const buttons = [...app.document.querySelectorAll('#modalBg button')];
  assert.ok(buttons.some(b => /Delete$/.test(b.textContent.trim())));
  buttons.find(b => b.textContent.trim() === 'Cancel').click();
  await app.settle(50);
  assert.equal(app.server.getTrips().length, 1);
  assert.equal(cards(app).length, 1);
  app.close();
});

// ---- 16. Import preview ----

const importJson = JSON.stringify({ title: 'Prague', country: 'Czech Republic', currency: 'CZK', startDate: '2025-05-01', endDate: '2025-05-05',
  expenses: [
    { date: '2025-05-01', description: 'Lunch', type: 'Meals', amount: 300, currency: 'CZK' },
    { date: '2025-05-02', description: 'Museum', type: 'Attractions', amount: 20, currency: 'EUR' },
    { date: '', description: 'No date', type: 'Meals', amount: 5, currency: 'CZK' }
  ] });

test('16.1 import.preview: before saving, the preview shows title, countries, dates, counts to import and skip, and currencies', async () => {
  const app = await openApp();
  app.run('showImportJson()');
  app.run(`_parseAndPreviewImport(${JSON.stringify(importJson)})`);
  const t = app.document.getElementById('importPreview').textContent.replace(/\s+/g, ' ');
  assert.match(t, /Prague/);
  assert.match(t, /Czech Republic/);
  assert.match(t, /2025-05-01 → 2025-05-05/);
  assert.match(t, /\b2 expenses/);
  assert.match(t, /1 skipped/);
  assert.match(t, /CZK, EUR/);
  assert.equal(app.server.getTrips().length, 0);
  app.close();
});

test('16.2 import.preview.cancel: cancelling the preview creates nothing', async () => {
  const app = await openApp();
  app.run('showImportJson()');
  app.run(`_parseAndPreviewImport(${JSON.stringify(importJson)})`);
  [...app.document.querySelectorAll('#importBtnRow button')].find(b => b.textContent.trim() === 'Cancel').click();
  await app.settle(50);
  assert.equal(app.server.getTrips().length, 0);
  assert.ok(!app.calls.some(c => c.name === 'importFromJson'));
  app.close();
});

// ---- 21. Import instructions and prompt ----

test('21.1 import.prompt.hebrew: the import screen explains the steps and its ready prompt covers Hebrew category names', async () => {
  const app = await openApp();
  app.run('showImportJson()');
  assert.match(app.document.getElementById('modalBg').textContent, /paste/i);
  app.run('_toggleExpImportHint()');
  const prompt = app.document.getElementById('expImportPromptText').textContent;
  assert.match(prompt, /Hebrew/);
  assert.match(prompt, /ארוחות|מלון|טיסה/);
  app.close();
});

test('21.2 import.prompt.currentCategories: the prompt lists the app\'s current categories, a custom one included', async () => {
  const app = await openApp({ setup: s => s.addExpenseType('Spa') });
  await app.settle(100);
  const prompt = app.run('_getExpImportPromptTemplate()');
  for (const t of app.json('S.expenseTypes')) assert.ok(prompt.includes(t), t);
  assert.ok(prompt.includes('Spa'));
  app.close();
});

// ---- G3. One calendar for every date range ----

test('G3.1/G3.2 dates.singleCalendar: first tap sets the start, second the end; an earlier second tap swaps them', async () => {
  const app = await openApp();
  app.run("navigate('new-trip'); openDrp('trip')");
  app.run("drpClickDay('2025-03-15'); drpClickDay('2025-03-09'); drpConfirm()");
  assert.deepEqual([app.document.getElementById('fTripStart').value, app.document.getElementById('fTripEnd').value], ['2025-03-09', '2025-03-15']);
  app.run("openDrp('trip'); drpClickDay('2025-04-01'); drpClickDay('2025-04-03'); drpConfirm()");
  assert.deepEqual([app.document.getElementById('fTripStart').value, app.document.getElementById('fTripEnd').value], ['2025-04-01', '2025-04-03']);
  app.close();
});

test('G3.3 dates.singleCalendar.everywhere: trip dates, trip edit, lodging stay and both calendar filters use the same picker', async () => {
  const app = await openApp();
  const ctx = app.json('Object.keys(DRP_TARGETS)');
  assert.deepEqual(ctx.sort(), ['edit', 'planCal', 'stay', 'trackerCal', 'trip']);
  app.close();
});
