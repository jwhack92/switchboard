'use strict';
// typed-owners.js: what main keeps and decides of text that was typed and not sent.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createTypedOwners } = require('../typed-owners');
const { createTypedDrafts, createLooseStore } = require('../public/typed-drafts');
const { pageStore } = require('../test-support/page-store');

/** Pages on one main process. open(id): the page of a window, also after a reload. */
function computer() {
  const on = {};
  const windows = new Map();
  createTypedOwners({ ipcMain: { on: (channel, run) => { on[channel] = run; } }, registry: { allWindows: () => [...windows.values()], windowIdOf: (event) => event.id }, pid: 1, startedAt: 2 });
  const disk = pageStore();
  return {
    close: (id) => windows.delete(id),
    open(id) {
      windows.set(id, { id });
      const ask = (channel, ...args) => { const event = { id }; on[channel](event, ...args); return event.returnValue; };
      const here = createLooseStore((key, text) => ask('typed-loose', key, text));
      return createTypedDrafts({ disk, here, windows: () => { const now = ask('typed-owners'); here.read(now.loose); return now; }, claim: (key) => ask('typed-claim', key), later: () => {} });
    },
  };
}

test('a text with a password is there after a reload, only in its window, and in the next once that is closed', () => {
  const pc = computer();
  pc.open(1).keep('start', 'password: hunter22');
  const other = pc.open(2);
  assert.equal(pc.open(1).take('start'), 'password: hunter22');
  assert.equal(other.take('start'), null);
  assert.deepEqual(other.looseNames(), []);
  pc.close(1);
  assert.equal(other.looseNames().length, 1, 'the quit of the last window still says it');
  assert.equal(other.take('start'), 'password: hunter22');
  assert.equal(pc.open(3).take('start'), null, 'once');
  other.drop('start');
  assert.deepEqual(pc.open(2).looseNames(), []);
});

test('what a closed window left is given away once', () => {
  const on = {};
  createTypedOwners({ ipcMain: { on: (channel, run) => { on[channel] = run; } }, registry: { allWindows: () => [], windowIdOf: () => 1 } });
  const claim = (key) => { let answer; on['typed-claim']({ set returnValue(value) { answer = value; } }, key); return answer; }; // as Electron's, which cannot be read
  assert.deepEqual([claim('typed|x|start'), claim('typed|x|start'), claim('typed|x|cloud'), claim(null)], [true, false, true, false]);
});
