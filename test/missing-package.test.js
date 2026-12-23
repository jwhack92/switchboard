'use strict';
// missing-package.js: a start without the right packages says what to do, and every other fault
// before main-faults.js is there is told as Electron tells it.

const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('events');
const { whatIsMissing, watchTheStart } = require('../missing-package');

const failing = (fn) => { try { fn(); } catch (err) { return err; } throw new Error('it did not fail'); };
const fault = (message, more) => Object.assign(new Error(message), more);

test('a package that is not there is named, with what to run and where', () => {
  const said = whatIsMissing(failing(() => require('no-such-package')), { dir: '/code/switchboard' });
  assert.match(said.text, /“no-such-package” is missing/);
  assert.match(said.text, /npm install/);
  assert.match(said.text, /\/code\/switchboard/);
  assert.match(whatIsMissing(failing(() => require('@none/such/deep.js')), {}).text, /“@none\/such” is missing/);
});

test('a package that was built for another version, or not at all, is told too', () => {
  const texts = [
    "The module '/a/node_modules/better-sqlite3/build/Release/better_sqlite3.node'\nwas compiled against a different Node.js version using\nNODE_MODULE_VERSION 127.",
    'Could not locate the bindings file. Tried:\n /a/node_modules/better-sqlite3/build/better_sqlite3.node',
    "Failed to load native module: pty.node, checked: build/Release: Error: Cannot find module './prebuilds/linux-x64//pty.node'",
    "Cannot find module '/a/node_modules/better-sqlite3/build/Release/better_sqlite3.node'\nRequire stack:\n- /a/node_modules/better-sqlite3/lib/binding.js",
    "Cannot find module 'C:\\a\\node_modules\\better-sqlite3\\build\\Release\\better_sqlite3.node'",
    '\\\\?\\C:\\a\\node_modules\\better-sqlite3\\build\\Release\\better_sqlite3.node is not a valid Win32 application.',
  ];
  for (const text of texts) assert.match(whatIsMissing(fault(text), {})?.text || '', /does not fit/, text);
});

test('a file of the app itself, or any other error, is none of these', () => {
  for (const err of [failing(() => require('./no-such-file')), failing(() => require('/no/such/file')), fault("Cannot find module 'C:\\a\\main.js'", { code: 'MODULE_NOT_FOUND' }), fault('database is locked'), undefined, null, 'text']) {
    assert.equal(whatIsMissing(err, {}), null);
  }
});

test('the installed app has no npm: it is to be installed again', () => {
  const { text } = whatIsMissing(failing(() => require('no-such-package')), { isPackaged: true });
  assert.match(text, /Install Switchboard again/);
  assert.doesNotMatch(text, /npm/);
});

test('before main-faults.js is there a missing package ends the start, another fault does not, and then it listens no more', () => {
  const proc = new EventEmitter(), boxes = [], exits = [];
  const stop = watchTheStart({ app: { isPackaged: false, exit: (code) => exits.push(code) }, dialog: { showErrorBox: (title, text) => boxes.push([title, text]) }, proc, dir: '/code' });
  proc.emit('uncaughtException', fault('something else'));
  assert.deepEqual([boxes.length, exits.length], [1, 0]);
  assert.match(boxes[0][1], /something else/);
  proc.emit('uncaughtException', failing(() => require('no-such-package')));
  assert.match(boxes[1][1], /npm install/);
  assert.deepEqual(exits, [1]);
  stop();
  assert.equal(proc.listenerCount('uncaughtException'), 0);
});
