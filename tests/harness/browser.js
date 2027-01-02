// Runs the app's real page in jsdom, with its server calls routed into the
// server harness (see docs/AcceptanceCriteria.md A3). No network, no Google Maps.
'use strict';
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');
const { createServer } = require('./server');
const { makeGoogleMaps } = require('./gmaps');

const ROOT = path.join(__dirname, '..', '..');

// Every page opened in a test file is closed when the file ends, so the app's
// own timers (the sync retry, the progress bar) don't keep the run alive.
const OPEN = [];
require('node:test').after(() => { OPEN.splice(0).forEach(w => { try { w.close(); } catch (e) {} }); });

function buildHtml() {
  const index = fs.readFileSync(path.join(ROOT, 'Index.html'), 'utf8');
  return index.replace(/<\?!=\s*include\('([^']+)'\)\s*\?>/g, (_, name) =>
    fs.readFileSync(path.join(ROOT, name + '.html'), 'utf8'));
}
const HTML = buildHtml();

// google.script.run: each call goes to the server harness on the next tick,
// then to the page's success or failure handler, like the real bridge.
// net: { offline, delay } — offline calls fail the way a dropped connection does,
// and delay slows every answer down (G2, G11).
function makeBridge(server, calls, failing, net, history) {
  function runner(ok, fail) {
    return new Proxy({}, {
      get(_, name) {
        if (name === 'withSuccessHandler') return fn => runner(fn, fail);
        if (name === 'withFailureHandler') return fn => runner(ok, fn);
        if (name === 'withUserObject') return () => runner(ok, fail);
        return (...args) => {
          calls.push({ name, args, offline: !!net.offline });
          setTimeout(() => {
            try {
              if (net.offline) throw new Error('NetworkError: Connection failure due to HTTP 0');
              if (failing.has(name)) throw new Error(name + ' failed (test)');
              if (typeof server[name] !== 'function') throw new Error('No server function ' + name);
              const res = server[name](...args);
              if (ok) ok(res);
            } catch (e) { if (fail) fail(e); }
          }, net.delay || 0);
        };
      },
    });
  }
  return { script: {
    run: runner(null, null), host: { close() {}, setHeight() {} }, url: { getLocation() {} },
    // google.script.history, so the phone's back button can be tested (G4.3).
    history: {
      push(state) { history.stack.push(state); },
      replace(state) { history.stack[history.stack.length - 1] = state; },
      setChangeHandler(fn) { history.handler = fn; },
    },
  } };
}

// openApp({ server, setup, maps, geo, phone, offline, delay, storage })
//   offline: true to start with no connection; delay: ms for every server answer
//   storage: device storage to start with (from an earlier app.storage()), to test reopening
//   maps:  true (stand-in Google Maps), { places } (stand-in with place data), or 'fail' (never loads)
//   geo:   { lat, lng } device location, or left out for "location denied"
//   phone: true to look like an Android phone
//   now:   an ISO time the page takes as the current time
// → { window, document, S, server, calls, errors, settle, maps }
async function openApp(opts = {}) {
  const gm = opts.maps && opts.maps !== 'fail' ? makeGoogleMaps(typeof opts.maps === 'object' ? opts.maps : {}) : null;
  const server = opts.server || createServer(opts.serverOptions);
  if (opts.setup) opts.setup(server);
  const calls = [], errors = [], failing = new Set(opts.failing || []);
  const net = { offline: !!opts.offline, delay: opts.delay || 0 };
  const history = { stack: [], handler: null };
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => errors.push(String(e && (e.message || e))));
  vc.on('error', e => errors.push(String(e)));
  const dom = new JSDOM(HTML, {
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    url: 'https://script.google.com/macros/s/test/exec',
    virtualConsole: vc,
    beforeParse(w) {
      w.google = makeBridge(server, calls, failing, net, history);
      Object.defineProperty(w.navigator, 'onLine', { get: () => !net.offline, configurable: true });
      Object.keys(opts.storage || {}).forEach(k => w.localStorage.setItem(k, opts.storage[k]));
      w.scrollTo = () => {};
      w.HTMLElement.prototype.scrollIntoView = function () {};
      w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
      const geo = opts.geo;
      w.navigator.geolocation = {
        getCurrentPosition: (ok, fail) => setTimeout(() => (geo ? ok({ coords: { latitude: geo.lat, longitude: geo.lng, accuracy: 10 } }) : fail && fail({ code: 1, message: 'denied (test)' })), 0),
        watchPosition() { return 0; }, clearWatch() {},
      };
      if (gm) w.google.maps = gm.maps;
      if (opts.phone) Object.defineProperty(w.navigator, 'userAgent', { value: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile' });
      w.URL.createObjectURL = blob => { (w.__downloads = w.__downloads || []).push(blob); return 'blob:test'; };
      w.URL.revokeObjectURL = () => {};
      w.HTMLAnchorElement.prototype.click = function () {};
      w.alert = () => {}; w.confirm = () => true;
      if (opts.now) {
        // A fixed "now" for the page (opts.now: an ISO time), so dates in tests never depend on today.
        const fixed = new Date(opts.now).getTime(), RealDate = w.Date;
        class FixedDate extends RealDate {
          constructor(...a) { if (a.length) super(...a); else super(fixed); }
          static now() { return fixed; }
        }
        w.Date = FixedDate;
      }
    },
  });
  const w = dom.window;
  OPEN.push(w);
  const settle = async (ms = 30) => { for (let i = 0; i < 5; i++) await new Promise(r => setTimeout(r, ms / 5)); };
  await settle(60);
  return {
    window: w, document: w.document, server, calls, errors, settle, maps: gm && gm.log,
    // Makes Google Maps load after a failure, as if the connection came back.
    mapsComeBack(o = {}) { const g = makeGoogleMaps(o); w.google.maps = g.maps; this.maps = g.log; return g.log; },
    get S() { return w.eval('S'); },
    net,
    goOffline() { net.offline = true; w.dispatchEvent(new w.Event('offline')); },
    goOnline() { net.offline = false; w.dispatchEvent(new w.Event('online')); },
    // Device storage as a plain object, to reopen the app with it (G2.3).
    storage() { const o = {}; for (let i = 0; i < w.localStorage.length; i++) { const k = w.localStorage.key(i); o[k] = w.localStorage.getItem(k); } return o; },
    history,
    // The phone's back button: the browser steps back one entry (G4.3).
    async phoneBack() {
      history.stack.pop();
      const state = history.stack[history.stack.length - 1] || null;
      if (history.handler) history.handler({ state, location: {} });
      await settle();
    },
    run: code => w.eval(code),
    // Like run, but returns a plain copy that compares correctly outside the page.
    json: code => JSON.parse(w.eval('JSON.stringify(' + code + ')') || 'null'),
    // What a user can read: page text without scripts and styles.
    text() {
      const c = w.document.body.cloneNode(true);
      c.querySelectorAll('script,style,template').forEach(n => n.remove());
      return c.textContent.replace(/\s+/g, ' ');
    },
    close: () => w.close(),
  };
}

module.exports = { openApp };
