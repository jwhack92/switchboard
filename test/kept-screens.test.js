'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createKeptScreens, LIMIT_MS } = require('../kept-screens');
const { handTimers } = require('../test-support/holder-parts');

function boot() {
  const h = { ipcMain: new EventEmitter(), sent: [], timers: handTimers(), sessions: new Map(), owners: {}, lines: [] };
  const windows = [{ id: 1 }, { id: 2 }, { id: 3 }];
  h.session = (id, windowId, more) => {
    const stored = [];
    h.sessions.set(id, { stored, goesOn: true, pty: { setScreen: (text, at) => stored.push([text, at]) }, ...more });
    h.owners[id] = windowId;
    return stored;
  };
  h.screens = createKeptScreens({
    ipcMain: h.ipcMain, sessions: h.sessions, goesOn: (s) => s.goesOn, log: { info: (line) => h.lines.push(line) },
    activeIn: (id) => (id === 1 ? 'b' : null),
    handover: { hold: (s) => { s.held = true; }, screenOf: (_s, snapshot) => snapshot && { text: snapshot.text, at: snapshot.mark * 10 } },
    registry: {
      allWindows: () => windows, windowIdOf: (event) => event.id, isOwner: (id, windowId) => h.owners[id] === windowId,
      sessionsOwnedBy: (windowId) => Object.keys(h.owners).filter((id) => h.owners[id] === windowId),
      sendTo: (id, ...message) => { h.sent.push([id, ...message]); return true; },
    },
    setTimer: h.timers.setTimer, clearTimer: h.timers.clearTimer,
  });
  return h;
}

test('kept screens: each page is asked for its own sessions that go on, the one on screen first, and all are waited for', async () => {
  const h = boot();
  const a = h.session('a', 1);
  h.session('b', 1);
  h.session('c', 2);
  h.session('ends', 2, { goesOn: false });
  h.session('ended', 2, { exited: true });
  let over = false;
  const taken = h.screens.take().then(() => { over = true; });
  const [[, , token]] = h.sent;
  assert.deepEqual(h.sent, [[1, 'keep-screens', token, ['b', 'a']], [2, 'keep-screens', token, ['c']]]);
  h.ipcMain.emit('keep-screen', { id: 1 }, token, 'a', { text: 'boat', mark: 3 });
  h.ipcMain.emit('keep-screen', { id: 2 }, token, 'a', { text: 'of a window that does not show it', mark: 3 });
  h.ipcMain.emit('keep-screen', { id: 1 }, token - 1, 'a', { text: 'too late', mark: 3 });
  h.ipcMain.emit('screens-kept', { id: 1 }, token);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(over, false);
  h.ipcMain.emit('screens-kept', { id: 2 }, token);
  await taken;
  assert.deepEqual(a, [['boat', 30]]);
  assert.deepEqual(h.timers.waiting(LIMIT_MS), []);
});

test('kept screens: a page that hangs is not waited for, and with nothing to keep nobody is asked', async () => {
  const h = boot();
  await h.screens.take();
  assert.deepEqual(h.sent, []);
  h.session('a', 1);
  const taken = h.screens.take();
  h.timers.run(LIMIT_MS);
  await taken;
  assert.match(h.lines.at(-1), /not all of them/);
});
