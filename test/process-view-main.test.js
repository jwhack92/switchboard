const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('node:events');

const { createProcessView, INTERVAL_MS, RETRY_MAX_MS } = require('../process-view');

// Main's half of the process view: who is looking, when the list is asked for,
// and when the helper has to go. The windows, the clock and the sampler are fakes.

const ROOT = path.join(__dirname, '..');
const settled = () => new Promise((resolve) => setImmediate(resolve));

function setup({ sessions = [['s1', { pty: { pid: 10 }, projectPath: 'C:\\work\\shop' }]] } = {}) {
  const live = new Map(sessions);
  const timers = [];
  const sent = [];
  const asked = [];
  let stops = 0;
  let onHelperEnded = null;
  const view = createProcessView({
    registry: {
      windowIdOf: (e) => e.windowId,
      sendTo: (id, channel, payload) => { sent.push([id, channel, payload]); return true; },
    },
    sessions: live,
    stopState: (s) => s.stop || 'none',
    cores: 1,
    log: { warn() {}, info() {} },
    setTimer: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; },
    clearTimer: (t) => { if (timers.includes(t)) timers.splice(timers.indexOf(t), 1); },
    createSampler: (options) => {
      onHelperEnded = options.onHelperEnded;
      return {
        sample: () => new Promise((resolve, reject) => { asked.push({ resolve, reject }); }),
        stop: () => { stops++; },
      };
    },
  });
  const page = (windowId) => Object.assign(new EventEmitter(), { windowId });
  const pages = new Map();
  const look = (windowId, mode) => {
    if (!pages.has(windowId)) pages.set(windowId, page(windowId));
    return view.watch({ windowId, sender: pages.get(windowId) }, mode);
  };
  let atMs = 0;
  return {
    view, live, timers, sent, asked, look, pages,
    stops: () => stops,
    helperEnded: (text) => onHelperEnded(new Error(text)),
    /** The sampler answers the last question. */
    answer: async (cpuMs = 0) => {
      atMs += 1000;
      asked.at(-1).resolve({ atMs, slackMs: 0, rows: [{ pid: 10, ppid: 1, startMs: 5, memoryBytes: 7, cpuMs, name: 'claude.exe' }] });
      await settled();
    },
    fail: async (text) => { asked.at(-1).reject(new Error(text)); await settled(); },
    /** The one timer runs. */
    tick: () => { assert.equal(timers.length, 1); timers.shift().fn(); },
  };
}

test('nothing is asked before a view opens; the open answers at once with the sessions, without numbers', () => {
  const t = setup();
  assert.equal(t.asked.length, 0);
  const first = t.look(1, 'visible');
  assert.equal(first.state, 'starting');
  assert.equal(first.cores, 1);
  assert.deepEqual(first.sessions.map((s) => [s.sessionId, s.projectPath, s.memoryBytes]), [['s1', 'C:\\work\\shop', null]]);
  assert.equal(t.asked.length, 1);
  assert.equal(t.timers.length, 0, 'the next question waits for the answer');
});

test('each answer goes to the window that looks, and the next question follows after the interval', async () => {
  const t = setup();
  t.look(1, 'visible');
  await t.answer(0);
  assert.deepEqual(t.sent.map(([id, channel, p]) => [id, channel, p.state, p.sessions[0].memoryBytes, p.sessions[0].cpu]), [[1, 'process-view', 'ok', 7, null]]);
  assert.equal(t.timers[0].ms, INTERVAL_MS);
  t.tick();
  await t.answer(500);
  assert.equal(t.sent[1][2].sessions[0].cpu, 50, 'from the second sample on');
});

test('two windows share one sampling; the second gets what is there already', async () => {
  const t = setup();
  t.look(1, 'visible');
  await t.answer();
  const second = t.look(2, 'visible');
  assert.equal(second.state, 'ok');
  assert.equal(second.sessions[0].memoryBytes, 7);
  assert.equal(t.asked.length, 1, 'no extra question');
  t.tick();
  await t.answer();
  assert.deepEqual(t.sent.slice(1).map(([id]) => id), [1, 2]);
  t.look(1, 'closed');
  assert.equal(t.stops(), 0, 'one view is still open');
  assert.equal(t.timers.length, 1);
  t.look(2, 'closed');
  assert.equal(t.stops(), 1);
  assert.equal(t.timers.length, 0);
});

test('a hidden window: nothing is asked or sent, the helper is kept, and CPU starts afresh when it is back', async () => {
  const t = setup();
  t.look(1, 'visible');
  await t.answer(0);
  t.look(1, 'hidden');
  assert.equal(t.timers.length, 0);
  assert.equal(t.stops(), 0);
  t.look(1, 'visible');
  assert.equal(t.asked.length, 2, 'asked at once');
  await t.answer(900);
  assert.equal(t.sent.at(-1)[2].sessions[0].cpu, null, 'no average over the time nobody looked');
  t.look(1, 'hidden');
  t.look(1, 'closed');
  assert.equal(t.stops(), 1);
});

test('hidden while a question is out: its answer is not sent and starts no timer', async () => {
  const t = setup();
  t.look(1, 'visible');
  t.look(1, 'hidden');
  await t.answer();
  assert.equal(t.sent.length, 0);
  assert.equal(t.timers.length, 0);
  t.look(1, 'visible');
  assert.equal(t.asked.length, 2);
  await t.answer(900);
  assert.equal(t.sent.at(-1)[2].sessions[0].cpu, null, 'the answer nobody saw is no start for CPU');
});

test('hidden and back while a question is out: one question, one timer', async () => {
  const t = setup();
  t.look(1, 'visible');
  t.look(1, 'hidden');
  t.look(1, 'visible');
  assert.equal(t.asked.length, 1);
  await t.answer();
  assert.equal(t.timers.length, 1);
});

test('closed and opened again while a question is out: the old answer counts for nothing', async () => {
  const t = setup();
  t.look(1, 'visible');
  t.look(1, 'closed');
  t.look(1, 'visible');
  assert.equal(t.asked.length, 2);
  t.asked[0].reject(new Error('stopped'));
  await settled();
  assert.equal(t.sent.length, 0);
  assert.equal(t.timers.length, 0);
  await t.answer();
  assert.equal(t.sent.length, 1);
  assert.equal(t.timers.length, 1);
});

test('closed and opened again later: nothing old is shown, and CPU starts afresh', async () => {
  const t = setup();
  t.look(1, 'visible');
  await t.answer(0);
  t.look(1, 'closed');
  t.live.clear();
  t.live.set('s2', { pty: { pid: 10 }, projectPath: 'p' });
  const first = t.look(1, 'visible');
  assert.equal(first.state, 'starting');
  assert.deepEqual(first.sessions.map((s) => [s.sessionId, s.memoryBytes]), [['s2', null]]);
  await t.answer(900);
  assert.equal(t.sent.at(-1)[2].sessions[0].memoryBytes, 7);
  assert.equal(t.sent.at(-1)[2].sessions[0].cpu, null, 'no average over the time the view was closed');
});

test('after a failure CPU starts afresh: no average over the wait', async () => {
  const t = setup();
  t.look(1, 'visible');
  await t.answer(0);
  t.tick();
  await t.fail('gone');
  t.tick();
  await t.answer(900);
  assert.equal(t.sent.at(-1)[2].state, 'ok');
  assert.equal(t.sent.at(-1)[2].sessions[0].cpu, null);
});

for (const [event, what] of [['destroyed', 'closes'], ['render-process-gone', 'crashes'], ['did-navigate', 'reloads']]) {
  test(`a window that ${what} without saying so: the helper ends`, async () => {
    const t = setup();
    t.look(1, 'visible');
    await t.answer();
    t.pages.get(1).emit(event);
    assert.equal(t.stops(), 1);
    assert.equal(t.timers.length, 0);
    t.look(1, 'visible');
    assert.equal(t.pages.get(1).listenerCount(event), 1, 'listened to once, however often the view opens');
    assert.equal(t.asked.length, 2);
  });
}

test('a helper that cannot start: the view says why, still lists the sessions, and each retry waits longer', async () => {
  const t = setup();
  t.look(1, 'visible');
  const waits = [];
  for (let i = 0; i < 7; i++) {
    await t.fail('spawn ENOENT');
    waits.push(t.timers[0].ms);
    t.tick();
  }
  assert.deepEqual(waits, [2000, 4000, 8000, 16000, 32000, RETRY_MAX_MS, RETRY_MAX_MS]);
  const shown = t.sent[0][2];
  assert.equal(shown.state, 'error');
  assert.equal(shown.error, 'spawn ENOENT');
  assert.equal(shown.retryMs, 2000);
  assert.deepEqual(shown.sessions.map((s) => [s.sessionId, s.memoryBytes]), [['s1', null]]);
  await t.answer();
  assert.equal(t.sent.at(-1)[2].state, 'ok');
});

test('a helper that keeps dying after a good answer is still restarted slower and slower', async () => {
  const t = setup();
  t.look(1, 'visible');
  const waits = [];
  for (let i = 0; i < 3; i++) {
    await t.answer();
    t.helperEnded('gone');
    assert.equal(t.timers.length, 1, 'the retry replaces the next question');
    waits.push(t.timers[0].ms);
    t.tick();
  }
  assert.deepEqual(waits, [2000, 4000, 8000]);
  assert.equal(t.sent.at(-1)[2].state, 'error');
  // After a run of good answers it starts at the short wait again.
  for (let i = 0; i < 5; i++) { await t.answer(); t.tick(); }
  await t.fail('gone');
  assert.equal(t.timers[0].ms, 2000);
});

test('a helper that ends while the window is hidden is not restarted until somebody looks', async () => {
  const t = setup();
  t.look(1, 'visible');
  await t.answer();
  t.look(1, 'hidden');
  t.helperEnded('gone');
  assert.equal(t.timers.length, 0);
  assert.equal(t.sent.length, 1);
});

test('the sessions of every window, read anew each time; an ended one is left out, and a stop is told', async () => {
  const live = { pty: { pid: 10 }, projectPath: 'p', isPlainTerminal: true, stop: 'stalled' };
  const t = setup({ sessions: [['live', live], ['ended', { pty: { pid: 11 }, exited: true }], ['no pid yet', { pty: { pid: 0 } }]] });
  t.look(1, 'visible');
  await t.answer();
  const { sessions } = t.sent[0][2];
  assert.deepEqual(sessions.map((s) => [s.sessionId, s.isPlainTerminal, s.stop, s.processCount]), [['live', true, 'stalled', 1], ['no pid yet', false, 'none', 0]]);
});

test('the memory of one session: one question, no timer, and the helper goes again when nobody else needs it', async () => {
  const t = setup();
  const memory = t.view.memoryOf('s1');
  assert.equal(t.asked.length, 1);
  await t.answer();
  assert.deepEqual(await memory, { bytes: 7, processes: 1 });
  assert.deepEqual([t.timers.length, t.sent.length, t.stops()], [0, 0, 1]);
  assert.equal(await t.view.memoryOf('nobody'), null);
  assert.equal(t.asked.length, 1, 'nothing is asked for one that does not run');
  const failed = t.view.memoryOf('s1');
  await t.fail('no list');
  assert.equal(await failed, null);
  assert.equal(t.timers.length, 0);
});

test('the memory of one session shares the question of an open view, whose helper stays', async () => {
  const t = setup();
  t.look(1, 'visible');
  const memory = t.view.memoryOf('s1');
  assert.equal(t.asked.length, 1, 'the helper takes one question at a time');
  await t.answer();
  assert.equal((await memory).bytes, 7);
  assert.deepEqual([t.sent.length, t.stops()], [1, 0]);
});

test('at quit the helper ends and nothing starts it again', async () => {
  const t = setup();
  t.look(1, 'visible');
  await t.answer();
  t.view.shutdown();
  assert.equal(t.stops(), 1);
  assert.equal(t.timers.length, 0);
  t.look(1, 'visible');
  assert.equal(t.asked.length, 1);
});

test('a page that is no app window, or a mode that is none, is not a view', () => {
  const t = setup();
  t.look(null, 'visible');
  t.look(1, 'sideways');
  assert.equal(t.asked.length, 0);
});

test('main.js: wired to the live sessions and the stop state, and shut down before the app quits', () => {
  const main = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
  assert.match(main, /createProcessView\(\{ registry, sessions: activeSessions, stopState: ptyGuard\.stopState, log, diskLow \}\)/);
  assert.match(main, /ipcMain\.handle\('process-view-watch', \(event, mode\) => processView\.watch\(event, mode\)\)/);
  assert.match(main, /app\.on\('before-quit', \(e\) => \{ if \(!e\.defaultPrevented\) processView\.shutdown\(\); \}\)/);
  const preload = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8');
  assert.match(preload, /ipcRenderer\.invoke\('process-view-watch', mode\)/);
  assert.match(preload, /ipcRenderer\.on\('process-view',/);
});
