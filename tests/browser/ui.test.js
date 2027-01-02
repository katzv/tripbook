// Screen tests (C) for touch target sizes (G9) and consistent action words (G10.2).
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { openApp } = require('../harness/browser');

const ROOT = path.join(__dirname, '..', '..');
const pages = fs.readdirSync(ROOT).filter(f => f.endsWith('.html'));
const source = Object.fromEntries(pages.map(f => [f, fs.readFileSync(path.join(ROOT, f), 'utf8')]));

// jsdom can't lay pages out, so the tests check the sizes the styles set (see AcceptanceCriteria G9).
test('G9.1 ui.touchTargets.min44: no button, list or field sets a height under 44 px', () => {
  const small = [];
  for (const [f, text] of Object.entries(source)) {
    const re = /<(button|select|input)\b[^>]*style="([^"]*)"/g;
    let m;
    while ((m = re.exec(text))) {
      const h = /(?:^|;)\s*(?:min-)?height:\s*(\d+)px/.exec(m[2]);
      if (h && +h[1] < 44 && !/type=\\?"(checkbox|radio|file|hidden)/.test(m[0])) small.push(f + ': ' + m[0].slice(0, 90));
    }
  }
  assert.deepEqual(small, []);
});

test('G9.1 ui.touchTargets.classes: the app\'s button and field styles measure at least 44 px', async () => {
  const app = await openApp();
  const d = app.document, w = app.window;
  const classes = ['btn btn-outline btn-sm', 'btn btn-primary', 'hbtn', 'hbtn back', 'tracker-tab', 'plan-add-btn', 'modal-close-btn',
    'map-location-btn', 'chips-arrow', 'day-hotel-btn', 'plan-drag-handle', 'sync-btn', 'fc'];
  const small = classes.filter(cls => {
    const el = d.createElement(cls === 'fc' ? 'input' : 'button');
    el.className = cls;
    d.body.appendChild(el);
    const cs = w.getComputedStyle(el);
    const h = Math.max(parseFloat(cs.minHeight) || 0, parseFloat(cs.height) || 0);
    return h < 44;
  });
  assert.deepEqual(small, []);
  app.close();
});

test('G9.1 ui.touchTargets.smallDelete: the small × buttons get a 44 × 44 px tap area around them', () => {
  const css = source['Shared.html'];
  for (const cls of ['plan-pill-del', 'plan-bank-chip-del']) {
    assert.match(css, new RegExp('\\.' + cls + '::before[^}]*width: 44px; height: 44px'), cls);
  }
});

test('G10.2 ui.actionLabels.consistent: Edit, Delete, Save and Cancel use the same words and icons on every screen', () => {
  const labels = [];
  for (const [f, text] of Object.entries(source)) {
    const re = /<button\b[^>]*>([^<]{1,40})<\/button>/g;
    let m;
    while ((m = re.exec(text))) labels.push({ f, t: m[1].trim().replace(/&#128465;/g, '🗑').replace(/&#10003;/g, '✓') });
  }
  const wrong = labels.filter(({ t }) => {
    if (/\bkeep editing\b/i.test(t)) return false;
    if (/\bedit\b/i.test(t)) return t !== '✏️ Edit';
    if (/\b(delete|del|remove)\b/i.test(t)) return t !== '🗑 Delete';
    if (/^\W*save\b/i.test(t)) return t !== 'Save';
    if (/\bcancel\b/i.test(t)) return t !== 'Cancel';
    return false;
  }).map(({ f, t }) => f + ': ' + t);
  assert.deepEqual(wrong, []);
});
