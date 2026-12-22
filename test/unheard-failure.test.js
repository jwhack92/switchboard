'use strict';
// public/unheard-failure.js: a question to the main process that failed, and nobody said so.

const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('../test-support/source-cut');
const fs = require('fs');
const path = require('path');
const { ROOT } = require('../test-support/source-cut');
const { failureReason } = require('../public/failure-note');

function boot() {
  const notes = [];
  let hear = null;
  load(fs.readFileSync(path.join(ROOT, 'public/unheard-failure.js'), 'utf8'), {
    file: 'public/unheard-failure.js',
    globals: { failureReason, showStatusNote: (note) => notes.push(note), window: { addEventListener: (type, fn) => { if (type === 'unhandledrejection') hear = fn; } } },
  });
  return { notes, fails: (reason) => hear({ reason }) };
}

test('it is said in the status bar, without what Electron puts before the reason', () => {
  const { notes, fails } = boot();
  fails(new Error("Error invoking remote method 'toggle-star': SqliteError: database or disk is full"));
  assert.equal(notes.length, 1);
  assert.equal(notes[0].text, 'This did not work: database or disk is full.');
  assert.equal(notes[0].error, true);
  assert.ok(notes[0].key && notes[0].ms > 0, 'one line for many, and it goes');
});

test('a fault of the page itself, and a rejection without a reason, say nothing to the user', () => {
  const { notes, fails } = boot();
  for (const reason of [new TypeError('x is not a function'), undefined, null, 'gone']) fails(reason);
  assert.deepEqual(notes, []);
});
