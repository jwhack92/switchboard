const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { create } = require('../public/session-check');
const { cut, load } = require('../test-support/source-cut');

// public/session-check.js: when a window asks main which sessions run.

function setup({ hidden = false } = {}) {
  const state = { hidden };
  return { state, check: create({ fastMs: 3000, idleMs: 30000, isHidden: () => state.hidden }) };
}

test('with nothing changed there is a slow check, and none while the window cannot be seen', () => {
  const { state, check } = setup();
  assert.equal(check.delay(10), 30000);
  check.begins(true);
  assert.equal(check.delay(10), 30000);
  state.hidden = true;
  assert.equal(check.delay(10), null);
  assert.equal(check.delay(0), null);
});

test('a change brings a check within 3 s and one more after it, also in a hidden window', () => {
  for (const hidden of [false, true]) {
    const { check } = setup({ hidden });
    assert.equal(check.changed(), true, 'the timer has to be set again');
    assert.equal(check.changed(), false, 'and only once: output that never pauses must not push the check ahead of itself');
    assert.equal(check.delay(10), 3000);
    check.begins(true);
    assert.equal(check.delay(10), 3000, 'the first one can have looked too early');
    check.begins(true);
    assert.equal(check.delay(10), hidden ? null : 30000);
  }
});

test('a change while a check is running is not lost', () => {
  const { check } = setup();
  check.changed();
  check.begins(true);
  assert.equal(check.changed(), true);
  check.begins(true);
  assert.equal(check.delay(1), 3000);
});

test('a check that somebody asked for is followed by one more while something runs', () => {
  const { check } = setup();
  check.begins(false);
  assert.equal(check.delay(1), 3000);
  assert.equal(check.delay(0), 30000);
  check.begins(true);
  assert.equal(check.delay(1), 30000);
});

test('a session that starts in another window is seen soon by a window in which none runs', () => {
  const { check } = setup();
  check.begins(true);
  check.changed();
  assert.equal(check.delay(0), 3000);
});

// --- wiring in the page ---

const APP = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');

test('app.js: a signal, a new owner, a main fault, a stop and output each lead to a check; so does the window coming back', () => {
  assert.match(APP, /onSessionSignals\?\.\(\(\) => checkSessionsSoon\(\)\)/);
  assert.match(APP, /onMainFault\?\.\(\(\) => checkSessionsSoon\(\)\)/);
  assert.match(cut('public/app.js', 'window.api.onSessionOwnerChanged(', 'window.api.onWindowsChanged('), /checkSessionsSoon\(\);/);
  assert.match(cut('public/app.js', 'async function stopSessionPlain(', 'async function stopSessionForArchive('), /checkSessionsSoon\(\)/);
  assert.match(cut('public/app.js', 'window.api.onTerminalData(', '// A session\'s id can change under us'), /noteOutputForCheck\(sessionId\);/);
});

test('app.js: output of a session that works leads to no check: its end is a signal', () => {
  let checks = 0;
  const signals = new Map([['works', { busy: true }], ['rests', { busy: false }], ['shell', { isTerminal: true }]]);
  const page = load(cut('public/app.js', 'function noteOutputForCheck(', 'async function pollActiveSessions('), {
    file: 'public/app.js', globals: { sessionSignals: signals, checkSessionsSoon: () => { checks += 1; } },
  });
  page.noteOutputForCheck('works');
  page.noteOutputForCheck('shell');
  assert.equal(checks, 0);
  page.noteOutputForCheck('rests');
  page.noteOutputForCheck('not known yet');
  assert.equal(checks, 2);
});
