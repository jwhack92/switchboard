'use strict';
// message-pass.js: a message for a session of another window, and the answer of that window.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMessagePass } = require('../message-pass');

function boot({ owner = 2 } = {}) {
  const on = {}, h = { sent: [], timer: null };
  createMessagePass({
    ipcMain: { handle: (name, fn) => { on[name] = fn; }, on: (name, fn) => { on[name] = fn; } }, liveId: (id) => `${id} now`,
    registry: { ownerId: () => owner, windowIdOf: ({ window }) => window, sendToOwner: (...args) => { h.sent.push(args); return owner !== null; } },
    setTimer: (fn) => { h.timer = fn; return 1; }, clearTimer: () => { h.timer = null; },
  });
  return Object.assign(h, { call: (name, window, ...args) => on[name]({ window }, ...args) });
}

test('the window that shows it gets the message, and only its answer counts', async () => {
  const h = boot();
  const answer = h.call('pass-message', 1, 'a', 'Paint it');
  assert.deepEqual(h.sent, [['a now', 'message-passed', 1, 'a now', 'Paint it']]);
  h.call('message-arrived', 3, 1, { ok: true, said: 'not mine' });
  h.call('message-arrived', 2, 7, { ok: true });
  h.call('message-arrived', 2, 1, { ok: true, said: 'There.' });
  assert.deepEqual([await answer, h.timer], [{ ok: true, said: 'There.' }, null]);
  assert.equal(h.call('pass-note', 1, 'a', 'Told'), true);
  assert.deepEqual(h.sent[1], ['a now', 'note-passed', 'Told']);
});

test('without a window, with one that hangs, and with nonsense nothing is said to have arrived', async () => {
  assert.equal(boot({ owner: null }).call('pass-message', 1, 'a', 'x'), null);
  const h = boot();
  const answer = h.call('pass-message', 1, 'a', 'x');
  h.timer();
  assert.deepEqual(await answer, { ok: false, isLate: true });
  assert.equal(h.call('pass-message', 1, null, 'x'), null);
  assert.equal(h.call('pass-note', 1, 'a', null), false);
});
