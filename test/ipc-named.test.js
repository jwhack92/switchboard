'use strict';
// ipc-named.js: a question about one session, setting, folder or file that names none.

const test = require('node:test');
const assert = require('node:assert/strict');
const { wrapIpc, ANSWERS } = require('../ipc-named');
const { readScripts } = require('../test-support/module-shapes');

function boot() {
  const handlers = {};
  const ipcMain = { handle(channel, fn) { handlers[channel] = fn; } };
  wrapIpc(ipcMain);
  return { ipcMain, handlers };
}

test('without a name the handler is not called, and the page gets an answer it can read', () => {
  const { ipcMain, handlers } = boot();
  for (const channel of Object.keys(ANSWERS)) ipcMain.handle(channel, () => { throw new Error(`${channel} was called`); });
  for (const bad of [undefined, null, 42, true, {}, [], [null, 42], '', 'x'.repeat(40000)]) {
    for (const channel of Object.keys(ANSWERS)) assert.doesNotThrow(() => handlers[channel]({}, bad, 'more'), channel);
  }
  assert.deepEqual(handlers['rename-session']({}, null), { ok: false, error: 'It was not said which one.' });
  assert.deepEqual(handlers['list-session-agents']({}, undefined), [], 'the page counts them');
});

test('with a name everything goes through as it came, and other channels are left alone', () => {
  const { ipcMain, handlers } = boot();
  const handler = (event, ...args) => [event, ...args];
  ipcMain.handle('rename-session', handler);
  ipcMain.handle('get-window-info', handler);
  assert.deepEqual(handlers['rename-session']('e', 'id', null, 3), ['e', 'id', null, 3]);
  assert.equal(handlers['get-window-info'], handler);
});

test('each channel in the list has a handler, and main.js wraps before the first one', () => {
  const files = readScripts(['.']);
  const all = Object.values(files).join('\n');
  for (const channel of Object.keys(ANSWERS)) assert.ok(all.includes(`ipcMain.handle('${channel}'`), channel);
  const main = files['main.js'];
  assert.ok(main.indexOf("require('./ipc-named').wrapIpc(ipcMain)") > 0);
  assert.ok(main.indexOf("require('./ipc-named').wrapIpc(ipcMain)") < main.search(/^ipcMain\.handle\(/m));
});
