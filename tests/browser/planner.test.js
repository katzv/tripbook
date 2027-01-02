// Screen tests (C) for the Planner: calendar range and views, days outside the trip,
// descriptions, removing bank places, reordering a day's items by touch.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openApp } = require('../harness/browser');
const { standardTrip } = require('../harness/server');

async function openPlanner(setup, opts = {}) {
  let id;
  const app = await openApp(Object.assign({}, opts, { setup: s => { id = standardTrip(s); if (setup) setup(s, id); } }));
  app.run(`openTrip(${JSON.stringify(id)}); navigate('planner')`);
  await app.settle(100);
  app.run("switchPlannerTab('cal')");
  await app.settle(50);
  app.tripId = id;
  return app;
}

const bank = (s, id) => {
  s.savePlanPlace({ tripId: id, name: 'Schönbrunn', type: 'attraction', lat: 48.1845, lng: 16.3122, description: 'ארמון וגנים https://example.com' });
  s.savePlanPlace({ tripId: id, name: 'Naschmarkt', type: 'restaurant', lat: 48.1985, lng: 16.3631, description: 'Market' });
  const [a, b] = s.getPlan(id).bank.map(p => p.id);
  s.setPlanDayAssignment(id, '2025-03-10', [a, b]);
  s.setPlanDayAssignment(id, '2025-03-15', [b]);
};

const shownDays = app => [...app.document.querySelectorAll('#planCalContent .cal7-cell:not(.vacant) .cal7-hdr')].map(h => h.textContent.slice(0, 5));

test('91.1 planCal.narrow: narrowing to 03-10 … 03-12 with the single calendar shows only those days', async () => {
  const app = await openPlanner(bank);
  const btn = app.document.querySelector('#planCalContent .cal-range-btn');
  assert.ok(btn, 'one date-range button, not two date fields');
  assert.equal(app.document.querySelectorAll('#planCalContent input[type="date"]').length, 0);
  app.run("openDrp('planCal'); drpClickDay('2025-03-10'); drpClickDay('2025-03-12'); drpConfirm()");
  await app.settle();
  assert.deepEqual(shownDays(app), ['10/03', '11/03', '12/03']);
  assert.match(app.document.querySelector('#planCalContent .cal-range-btn').textContent, /2025-03-10 → 2025-03-12/);
  app.close();
});

test('G10.3 ui.calendarViews.same: the Tracker and Planner calendars offer the same range button and grid / list switch', async () => {
  const app = await openPlanner(bank);
  const plan = [...app.document.querySelectorAll('#planCalContent .cal-view-toggle button')].map(b => b.getAttribute('aria-label'));
  app.run("navigate('tracker'); switchTrackerTab('cal')");
  await app.settle(80);
  app.run("S.checkins = [{ id: 'c1', tripId: S.currentTrip.id, name: 'X', type: 'place', timestamp: '2025-03-10T10:00:00Z' }]; buildCalendar()");
  const track = [...app.document.querySelectorAll('#calContent .cal-view-toggle button')].map(b => b.getAttribute('aria-label'));
  assert.deepEqual(plan, ['Grid view', 'List view']);
  assert.deepEqual(track, plan);
  assert.ok(app.document.querySelector('#calContent .cal-range-btn'));
  app.close();
});

test('12.3 trip.update.outsideFlag: after the end date moves to 03-13, the plan for 03-15 stays and that day is marked "outside the trip"', async () => {
  const app = await openPlanner(bank);
  app.run("S.currentTrip.endDate = '2025-03-13'; buildPlannerCalendar()");
  const cell = [...app.document.querySelectorAll('#planCalContent .cal7-cell')].find(c => /^15\/03/.test(c.querySelector('.cal7-hdr').textContent));
  assert.ok(cell, 'the 03-15 day is still shown');
  assert.ok(!cell.classList.contains('vacant'));
  assert.match(cell.textContent, /outside the trip/);
  assert.match(cell.textContent, /Naschmarkt/);
  const inside = [...app.document.querySelectorAll('#planCalContent .cal7-cell')].find(c => /^12\/03/.test(c.querySelector('.cal7-hdr').textContent));
  assert.doesNotMatch(inside.textContent, /outside the trip/);
  app.run("S.planCalView = 'list'; buildPlannerCalendar()");
  assert.match(app.document.getElementById('planCalContent').textContent, /15\/03[^]*outside the trip/);
  app.close();
});

test('78.1/78.2 plan.desc.direction: descriptions and day notes take their direction from their text (Hebrew right-to-left)', async () => {
  const app = await openPlanner(bank);
  const id = app.server.getPlan(app.tripId).bank.find(p => p.name === 'Schönbrunn').id;
  app.run(`showPinMenu(${JSON.stringify(id)}, 10, 10)`);
  const desc = app.document.querySelector('#plannerContextMenu [dir="auto"]');
  assert.ok(desc, 'the description is shown with dir="auto"');
  assert.match(desc.textContent, /ארמון/);
  assert.ok(desc.querySelector('a[href="https://example.com"]'), '78.2 the link stays clickable');
  app.run("S.planNotes = { '2025-03-10': 'יום ראשון' }; buildPlannerCalendar()");
  const note = app.document.querySelector('#planCalContent .cal7-hdr-desc');
  assert.equal(note.getAttribute('dir'), 'auto');
  app.close();
});

test('G10.1 ui.confirmDialog.bankRemove: removing a place from the bank asks with the same Delete dialog, and Cancel keeps it', async () => {
  const app = await openPlanner(bank);
  const id = app.server.getPlan(app.tripId).bank.find(p => p.name === 'Naschmarkt').id;
  app.run(`confirmDeletePlanPlace(${JSON.stringify(id)})`);
  const modal = app.document.getElementById('modalBg');
  const words = [...modal.querySelectorAll('button')].map(b => b.textContent.trim());
  assert.deepEqual(words.slice(-2), ['Cancel', '🗑 Delete']);
  [...modal.querySelectorAll('button')].find(b => b.textContent.trim() === 'Cancel').click();
  await app.settle(50);
  assert.equal(app.server.getPlan(app.tripId).bank.length, 2);
  app.run(`confirmDeletePlanPlace(${JSON.stringify(id)})`);
  [...app.document.getElementById('modalBg').querySelectorAll('button')].find(b => /Delete$/.test(b.textContent.trim())).click();
  await app.settle(80);
  assert.equal(app.server.getPlan(app.tripId).bank.length, 1);
  app.close();
});

test('90.2 plan.day.reorder.touch: dragging an item with a finger onto another item of the day moves it there and saves the order', async () => {
  const app = await openPlanner(bank);
  app.run("S.planCalView = 'list'; buildPlannerCalendar()");
  const rows = () => [...app.document.querySelectorAll('#planCalContent [data-plan-item]')]
    .filter(r => r.dataset.day === '2025-03-10').map(r => /Schönbrunn/.test(r.textContent) ? 'Schönbrunn' : /Naschmarkt/.test(r.textContent) ? 'Naschmarkt' : '?');
  assert.deepEqual(rows(), ['Schönbrunn', 'Naschmarkt']);
  const items = [...app.document.querySelectorAll('#planCalContent [data-plan-item]')].filter(r => r.dataset.day === '2025-03-10');
  const handle = items[1].querySelector('.plan-drag-handle');
  assert.ok(handle, 'each item has a drag handle');
  const touch = (type, el) => {
    const ev = new app.window.Event(type, { bubbles: true, cancelable: true });
    ev.touches = type === 'touchend' ? [] : [{ clientX: 5, clientY: 5 }];
    ev.changedTouches = [{ clientX: 5, clientY: 5 }];
    el.dispatchEvent(ev);
  };
  app.window.document.elementFromPoint = () => items[0];   // the finger is over the first item
  touch('touchstart', handle);
  touch('touchmove', handle);
  touch('touchend', handle);
  await app.settle(80);
  const order = app.server.getPlan(app.tripId).orders['2025-03-10'].map(o => o.id);
  const ids = Object.fromEntries(app.server.getPlan(app.tripId).bank.map(p => [p.name, p.id]));
  assert.deepEqual(order, [ids.Naschmarkt, ids['Schönbrunn']]);
  app.close();
});

// ---- 79, 99. Same search and types as the Tracker ----

test('79.1/99.1 plan.search.sameAsTracker: the Planner and Tracker type lists are the same, and the same input finds the same types', async () => {
  const app = await openPlanner(bank);
  const planKeys = app.json('_planTypeKeys').slice().sort();
  const trackKeys = app.json('Object.keys(LOCATION_TYPES)').slice().sort();
  assert.deepEqual(planKeys, trackKeys);
  for (const q of ['musem', 'fuel', 'hotel', 'beach']) {
    app.run(`_filterTrackerTypeList(${JSON.stringify(q)})`);
    const t = [...app.document.querySelectorAll('#ciTypeList .suggest-item')].map(i => i.dataset.key);
    app.run(`_filterPlanTypeList(${JSON.stringify(q)})`);
    const p = [...app.document.querySelectorAll('#planTypeList .suggest-item')].map(i => i.dataset.key);
    assert.deepEqual(p, t, q);
  }
  app.close();
});

// ---- 80.3 Right-click inside the Apps Script frame ----

test('80.3 plan.mapAdd.rightClick: a right-click on the map opens the add menu at that spot, without the browser menu', async () => {
  const app = await openPlanner(bank, { maps: true });
  app.run("switchPlannerTab('map')");
  await app.settle(150);
  const div = app.document.getElementById('planner-map');
  div.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 400, right: 400, bottom: 400 });
  const ev = new app.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 200, clientY: 200 });
  div.dispatchEvent(ev);
  await app.settle(100);
  assert.ok(ev.defaultPrevented, 'the browser menu is suppressed');
  const menu = app.document.getElementById('plannerContextMenu');
  assert.notEqual(menu.style.display, 'none');
  assert.match(menu.textContent, /Add to Bank/);
  app.close();
});

// ---- 81.2 Copy the import prompt ----

test('81.2 plan.import.copyPrompt: the copy button copies the whole ready prompt', async () => {
  const app = await openPlanner(bank);
  app.run('window.__copied = null; navigator.clipboard = { writeText: t => { window.__copied = t; return Promise.resolve(); } }');
  app.run('showPlanImportModal()');
  app.run('_copyImportPrompt()');
  await app.settle(30);
  assert.equal(app.run('window.__copied'), app.run('_getImportPromptTemplate()'));
  assert.ok(app.run('window.__copied').length > 200);
  app.close();
});

// ---- 84.1 Photos ----

test('84.1 plan.place.photo: a place with a photo shows it; without one, no empty box shows', async () => {
  const app = await openPlanner(bank);
  const ids = Object.fromEntries(app.server.getPlan(app.tripId).bank.map(p => [p.name, p.id]));
  app.run(`S._planPhotoCache = { ${JSON.stringify(ids['Schönbrunn'])}: 'https://photo.example/s.jpg', ${JSON.stringify(ids.Naschmarkt)}: null }`);
  app.run(`showPinMenu(${JSON.stringify(ids['Schönbrunn'])}, 10, 10)`);
  assert.equal(app.document.querySelector('#plannerContextMenu img').getAttribute('src'), 'https://photo.example/s.jpg');
  app.run(`showPinMenu(${JSON.stringify(ids.Naschmarkt)}, 10, 10)`);
  const wrap = app.document.querySelector('#plannerContextMenu #pin-photo-wrap');
  assert.ok(!wrap || wrap.style.display === 'none', 'no visible empty photo box');
  assert.equal(app.document.querySelector('#plannerContextMenu img'), null);
  app.close();
});

// ---- 87, 88.2 The Planner calendar ----

test('87.1 planCal.range: the calendar covers the trip dates; a trip without dates covers its assigned dates', async () => {
  const app = await openPlanner(bank);
  assert.deepEqual(shownDays(app), ['09/03', '10/03', '11/03', '12/03', '13/03', '14/03', '15/03']);
  app.run("S.currentTrip.startDate = ''; S.currentTrip.endDate = ''; buildPlannerCalendar()");
  assert.deepEqual(shownDays(app), ['10/03', '11/03', '12/03', '13/03', '14/03', '15/03']);
  app.close();
});

test('87.2 planCal.hotelsApart: places and hotels show separately on each day', async () => {
  const app = await openPlanner((s, id) => {
    bank(s, id);
    s.savePlanPlace({ tripId: id, name: 'Hotel Sacher', type: 'hotel', lat: 48.2039, lng: 16.3696 });
    const all = s.getPlan(id).bank.map(p => p.id);
    s.setPlanDayAssignment(id, '2025-03-10', all);
  });
  const cell = [...app.document.querySelectorAll('#planCalContent .cal7-cell')].find(c => /^10\/03/.test(c.querySelector('.cal7-hdr').textContent));
  assert.match(cell.querySelector('.cal7-body').textContent, /Schönbrunn/);
  assert.doesNotMatch(cell.querySelector('.cal7-body').textContent, /Hotel Sacher/);
  assert.match(cell.querySelector('.cal7-foot').textContent, /Hotel Sacher/);
  app.close();
});

test('87.3 planCal.views: grid and list both work; tapping a day highlights it, and the list scrolls to it', async () => {
  const app = await openPlanner(bank);
  const cell = [...app.document.querySelectorAll('#planCalContent .cal7-cell')].find(c => /^12\/03/.test(c.querySelector('.cal7-hdr').textContent));
  cell.click();
  assert.equal(app.run('S.planCalFocusDay'), '2025-03-12');
  let scrolled = null;
  app.window.HTMLElement.prototype.scrollIntoView = function () { scrolled = this.id; };
  app.run("S.planCalView = 'list'; buildPlannerCalendar()");
  await new Promise(r => setTimeout(r, 80));
  assert.equal(scrolled, 'planday-2025-03-12');
  assert.match(app.document.getElementById('planday-2025-03-12').getAttribute('style'), /border-left/);
  app.close();
});

test('88.2 planCal.placeActions: a place\'s actions open from the calendar', async () => {
  const app = await openPlanner(bank);
  const pill = app.document.querySelector('#planCalContent .plan-pill');
  pill.dispatchEvent(new app.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 20, clientY: 20 }));
  const menu = app.document.getElementById('plannerContextMenu');
  assert.notEqual(menu.style.display, 'none');
  for (const a of ['Assign', '✏️ Edit', '🗑 Delete']) assert.ok(menu.textContent.includes(a.replace(/^\W+ /, '')), a);
  app.close();
});
