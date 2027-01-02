// Screen tests (C) for searching place types (56) in the Tracker and the Planner.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openApp } = require('../harness/browser');

const tracker = (app, q) => { app.run(`_filterTrackerTypeList(${JSON.stringify(q)})`); return [...app.document.querySelectorAll('#ciTypeList .suggest-item')].map(i => i.dataset.key); };
const planner = (app, q) => { app.run(`_filterPlanTypeList(${JSON.stringify(q)})`); return [...app.document.querySelectorAll('#planTypeList .suggest-item')].map(i => i.dataset.key); };

test('56.1 types.search.synonyms / listedMisspelling: "gas", "fuel", "petrol" and "fule" find Fuel Station in both screens', async () => {
  const app = await openApp();
  for (const q of ['gas', 'fuel', 'petrol', 'fule']) {
    assert.ok(tracker(app, q).includes('gas-station'), 'tracker: ' + q);
    assert.ok(planner(app, q).includes('gas-station'), 'planner: ' + q);
  }
  app.close();
});

test('56.2 types.search.anyMisspelling: "musem", "muzeum" and "restarant" still find Museum and Restaurant, first in the list', async () => {
  const app = await openApp();
  for (const [q, key] of [['musem', 'museum'], ['muzeum', 'museum'], ['restarant', 'restaurant']]) {
    assert.equal(tracker(app, q)[0], key, 'tracker: ' + q);
    assert.equal(planner(app, q)[0], key, 'planner: ' + q);
  }
  app.close();
});

test('56.2 types.search.noNoise: a short or unrelated word does not match every type', async () => {
  const app = await openApp();
  assert.ok(tracker(app, 'xq').length === 0);
  assert.ok(tracker(app, 'zzzzzz').length === 0);
  assert.ok(tracker(app, 'musem').length <= 3, tracker(app, 'musem').join(', '));
  app.close();
});
