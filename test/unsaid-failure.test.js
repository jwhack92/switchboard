'use strict';
// A call to main that nobody caught (public/unsaid-failure.js): said in the status bar.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { load, ROOT } = require('../test-support/source-cut');
const { plainWords } = require('../public/plain-words');

function boot() {
  const on = {};
  const notes = [];
  const raw = [];
  const app = { now: 100000, notes, raw };
  load(fs.readFileSync(path.join(ROOT, 'public/unsaid-failure.js'), 'utf8'), {
    file: 'public/unsaid-failure.js',
    globals: { window: { addEventListener: (type, fn) => { on[type] = fn; } }, performance: { now: () => app.now }, showStatusNote: (note) => notes.push(note), showRaw: (...args) => raw.push(args), plainWords },
  });
  app.press = () => on.pointerdown({});
  app.reject = (message) => on.unhandledrejection({ reason: new Error(message) });
  return app;
}
const LOCKED = "Error invoking remote method 'toggle-star': SqliteError: database is locked";

test('a button whose call failed: said in plain words, stays, and the raw text is behind Details', () => {
  const app = boot();
  app.press();
  app.now += 6000; // SQLite waited for its file
  app.reject(LOCKED);
  assert.equal(app.notes.length, 1);
  const [note] = app.notes;
  assert.match(note.text, /^That may not have worked\. The data of Switchboard is in use/);
  assert.equal(note.error, true);
  assert.equal(note.ms, undefined);
  note.action.run();
  assert.deepEqual(app.raw, [[LOCKED, note.text]]);
});

test('nothing is said of what nobody asked for just now, or of an error in the page itself', () => {
  const app = boot();
  app.reject(LOCKED);
  app.press();
  app.reject('ResizeObserver loop');
  app.now += 60000;
  app.reject(LOCKED);
  assert.deepEqual(app.notes, []);
});
