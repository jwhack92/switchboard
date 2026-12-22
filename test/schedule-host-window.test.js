'use strict';
// Which window a due schedule goes to (main.js), and that a run is kept while
// no window can take it.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');
const { MAX_TICK_CATCHUP_MINUTES } = require('../public/schedule-time');

const BLOCK = cut('main.js', 'let scheduleTickerStop = null;', '// --- App lifecycle ---');

const win = (id, state = {}) => ({
  id,
  webContents: {
    isDestroyed: () => !!state.destroyed, isLoading: () => !!state.loading, isCrashed: () => !!state.crashed,
  },
});

function boot(windows, crashedWindows = new Set()) {
  const timers = [];
  const sent = [];
  let asked = 0;
  const context = load(BLOCK, {
    file: 'main.js',
    globals: {
      activeSessions: new Map(),
      MAX_TICK_CATCHUP_MINUTES,
      crashedWindows,
      registry: { allWindows: () => windows, sendTo: (id, channel) => sent.push([id, channel]) },
      projects: {
        dueSchedules: () => { asked++; return ['s1']; },
        missedSchedules: () => { asked++; return ['s1']; },
        scheduleFolder: () => '/work',
      },
      folderAccess: { answers: async () => true },
      scheduleRuns: { launch: () => ({ schedule: { name: 'nightly' } }), looked() {} },
      custody: { isPidAlive: () => true },
      driverStore: { holdsLock: () => true, isHalted: () => ({ halted: false }), appendEvent() {} },
      log: { info() {}, warn() {}, error(...args) { throw new Error(args.join(' ')); } },
      setTimeout: (fn) => { timers.push(fn); return timers.length; },
      clearTimeout() {},
    },
  });
  return { context, timers, sent, asked: () => asked };
}

test('a window whose page crashed, is destroyed or still loads is not chosen', () => {
  const { context } = boot([win(1, { crashed: true }), win(2, { destroyed: true }), win(3, { loading: true }), win(5), win(4)]);
  assert.equal(context.scheduleHostWindow().id, 4);
});

test('nor is one that shows the crash message, though the page of the message itself is well', () => {
  const { context } = boot([win(1), win(2, { crashed: true }), win(3)], new Set([1]));
  assert.equal(context.scheduleHostWindow().id, 3);
});

test('only a crashed window: nothing is asked or sent, and both the tick and the catch-up try again', async () => {
  const state = { crashed: true };
  const h = boot([win(1, state)]);
  h.context.startScheduleTicker();
  const [tick, catchUp] = h.timers.splice(0);
  tick();
  catchUp();
  assert.equal(h.asked(), 0, 'asking uses the slot up');
  assert.deepEqual(h.sent, []);
  assert.equal(h.timers.length, 2, 'both are armed again');
  state.crashed = false;
  h.timers[0]();
  await new Promise(setImmediate);
  assert.deepEqual(h.sent, [[1, 'schedule-due']]);
});
