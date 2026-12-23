'use strict';
// The clipboard-write-text handler of main.js, cut out and run against fakes.
// Since Electron 44 clipboard.writeText returns a promise. The handler must
// hand it on: dropped, a failed copy is an unhandled rejection in the main
// process, and the page is told "Copied" about text that never arrived.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');

function handlerWith(writeText) {
  const handlers = {};
  const block = cut('main.js', "ipcMain.handle('clipboard-write-text'", '// --- IPC: terminal display diagnostics ---');
  load(block, { file: 'main.js', globals: { ipcMain: { handle: (name, fn) => { handlers[name] = fn; } }, clipboard: { writeText } } });
  return handlers['clipboard-write-text'];
}

test('clipboard-write-text answers only once the text is on the clipboard', async () => {
  let arrived;
  const handler = handlerWith(() => new Promise((resolve) => { arrived = resolve; }));
  let answered = false;
  const answer = Promise.resolve(handler({}, 'hello')).then(() => { answered = true; });
  await new Promise(setImmediate);
  assert.equal(answered, false, 'not before the write finished');
  arrived();
  await answer;
});

test('clipboard-write-text passes a failed write on to the page', async () => {
  const handler = handlerWith(() => Promise.reject(new Error('clipboard is locked')));
  await assert.rejects(async () => handler({}, 'hello'), /clipboard is locked/);
});

test('clipboard-write-text ignores anything that is not text', async () => {
  const handler = handlerWith(() => assert.fail('must not write'));
  assert.equal(await handler({}, { not: 'text' }), undefined);
});
