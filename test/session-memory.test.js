const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { EventEmitter } = require('node:events');
const { createProcessView, INTERVAL_MS, TOTAL_INTERVAL_MS } = require('../process-view');
const { totalMemory, mostMemory, createMemoryLow } = require('../session-memory');

// The memory of all sessions in the status bar: read with what the process view
// reads, at most once in 30 s, and never while no window can be seen.

const settled = () => new Promise((resolve) => setImmediate(resolve));
const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

function setup({ sessions = [['s1', { pty: { pid: 10 } }]] } = {}) {
  const live = new Map(sessions);
  const sent = [];
  const asked = []; // { at, resolve, reject }
  const pages = new Map();
  let clock = 1000;
  let timer = null;
  let stops = 0;
  const view = createProcessView({
    registry: { windowIdOf: (e) => e.windowId, sendTo: (id, channel, what) => sent.push([id, channel, what]) },
    sessions: live, stopState: () => 'none', cores: 1, log: { warn() {}, info() {} },
    now: () => clock, memoryLow: () => null,
    setTimer: (fn, ms) => { assert.equal(timer, null, 'one timer at a time'); return timer = { fn, at: clock + ms }; },
    clearTimer: (t) => { if (timer === t) timer = null; },
    createSampler: () => ({ sample: () => new Promise((resolve, reject) => asked.push({ at: clock, resolve, reject })), stop: () => { stops++; } }),
  });
  const from = (windowId) => {
    if (!pages.has(windowId)) pages.set(windowId, Object.assign(new EventEmitter(), { windowId }));
    return { windowId, sender: pages.get(windowId) };
  };
  const t = {
    live, sent, asked, pages, view,
    stops: () => stops,
    waiting: () => timer && timer.at - clock,
    bar: (windowId, mode) => view.watchTotal(from(windowId), mode),
    look: (windowId, mode) => view.watch(from(windowId), mode),
    totals: () => sent.filter(([, channel]) => channel === 'session-memory').map(([id, , what]) => [id, what && what.bytes]),
    answer: async (memoryBytes = 7) => {
      asked.at(-1).resolve({ atMs: clock, slackMs: 0, rows: [{ pid: 10, ppid: 1, startMs: 5, memoryBytes, cpuMs: 0, name: 'claude' }] });
      await settled();
    },
    pass: async (ms) => {
      const end = clock + ms;
      while (timer && timer.at <= end) { const { fn, at } = timer; clock = at; timer = null; fn(); await settled(); }
      clock = end;
    },
  };
  return t;
}

test('one reading at once, then one every 30 s, for all windows together', async () => {
  const t = setup();
  t.bar(1, 'visible');
  t.bar(2, 'visible');
  assert.equal(t.asked.length, 0, 'not within the call');
  await t.pass(0);
  assert.equal(t.asked.length, 1);
  await t.answer(7);
  assert.deepEqual(t.totals(), [[1, 7], [2, 7]]);
  await t.pass(TOTAL_INTERVAL_MS - 1);
  assert.equal(t.asked.length, 1);
  await t.pass(1);
  assert.equal(t.asked.length, 2);
  await t.answer(9);
  assert.deepEqual(t.totals().slice(2), [[1, 9], [2, 9]]);
  assert.equal(t.sent.some(([, channel]) => channel === 'process-view'), false);
});

test('hidden and shown again and again: still one in 30 s, none while hidden, and the helper ends meanwhile', async () => {
  const t = setup();
  t.bar(1, 'visible');
  await t.pass(0);
  await t.answer(7);
  for (let i = 0; i < 5; i++) {
    t.bar(1, 'hidden');
    assert.equal(t.waiting(), null);
    await t.pass(1000);
    assert.equal(t.bar(1, 'visible').bytes, 7, 'the last number at once');
    await t.pass(1000);
  }
  assert.equal(t.asked.length, 1);
  assert.equal(t.stops(), 5);
  await t.pass(20000);
  assert.deepEqual(t.asked.map((a) => a.at), [1000, 31000]);
  await t.answer(8);
  t.bar(1, 'hidden');
  await t.pass(10 * 60000);
  assert.equal(t.asked.length, 2);
  assert.equal(t.bar(1, 'visible'), null, 'not a number of ten minutes ago');
  await t.pass(0);
  assert.equal(t.asked.length, 3);
});

test('no session runs: nothing is read and no number is shown, until one runs', async () => {
  const t = setup({ sessions: [['old', { pty: { pid: 10 }, exited: true }]] });
  t.bar(1, 'visible');
  await t.pass(3 * TOTAL_INTERVAL_MS);
  assert.equal(t.asked.length, 0);
  assert.deepEqual(t.totals().at(-1), [1, null]);
  t.live.set('s1', { pty: { pid: 10 } });
  await t.pass(TOTAL_INTERVAL_MS);
  assert.equal(t.asked.length, 1);
});

test('while a process view is open the number comes from its samples; after it, 30 s from the last one', async () => {
  const t = setup();
  t.bar(1, 'visible');
  await t.pass(0);
  await t.answer(7);
  t.look(1, 'visible');
  assert.equal(t.asked.length, 2, 'the view does not wait for the 30 s');
  for (let i = 0; i < 11; i++) { await t.answer(10 + i); await t.pass(INTERVAL_MS); }
  assert.equal(t.asked.length, 13);
  assert.deepEqual(t.totals(), [[1, 7], [1, 20]], 'the bar is told once in 30 s');
  await t.answer(30);
  t.look(1, 'closed');
  assert.equal(t.stops(), 0, 'the status bar still needs the helper');
  assert.equal(t.waiting(), TOTAL_INTERVAL_MS);
});

test('a reading that fails takes the number away and is not tried again sooner', async () => {
  const t = setup();
  t.bar(1, 'visible');
  await t.pass(0);
  await t.answer(7);
  await t.pass(TOTAL_INTERVAL_MS);
  t.asked.at(-1).reject(new Error('gone'));
  await settled();
  assert.deepEqual(t.totals().at(-1), [1, null]);
  assert.equal(t.waiting(), TOTAL_INTERVAL_MS);
});

test('a window that closes without saying so, and the quit, end it', async () => {
  const t = setup();
  t.bar(1, 'visible');
  t.pages.get(1).emit('destroyed');
  assert.equal(t.waiting(), null);
  assert.equal(t.stops(), 1);
  t.bar(2, 'visible');
  t.view.shutdown();
  assert.equal(t.waiting(), null);
  assert.equal(t.bar(2, 'visible'), null);
  assert.equal(t.waiting(), null);
});

test('a process that is under two sessions counts once', () => {
  const p = (pid, memoryBytes) => ({ pid, memoryBytes });
  assert.deepEqual(totalMemory([{ processes: [p(1, 10), p(2, 5)] }, { processes: [p(2, 5)] }]), { bytes: 15, processes: 2, sessions: 2 });
  assert.deepEqual(totalMemory([{ processes: [] }]), { bytes: null, processes: 0, sessions: 1 });
});

test('little memory: from below 10 percent until above 12, and never on a Mac', () => {
  let free = 11;
  const ask = createMemoryLow({ platform: 'win32', freemem: () => free, totalmem: () => 100 });
  const says = [];
  for (free of [11, 10, 9.9, 11, 11.9, 12, 11]) says.push(!!ask());
  assert.deepEqual(says, [false, false, true, true, true, false, false]);
  assert.equal(createMemoryLow({ platform: 'darwin', freemem: () => 1, totalmem: () => 100 })(), null);
});

test('the page: the number, its words, and a hint that is not written again', async () => {
  const added = [];
  const element = () => {
    const el = { attributes: {}, writes: 0, replaceChildren(...nodes) { this.textContent = nodes.map((node) => node.textContent).join(''); }, setAttribute(name, value) { this.attributes[name] = value; } };
    let text = '';
    Object.defineProperty(el, 'textContent', { get: () => text, set: (value) => { text = value; el.writes++; } });
    return el;
  };
  const listeners = {};
  const document = {
    hidden: false, createElement: element, createTextNode: (textContent) => ({ textContent }), addEventListener: (name, fn) => { listeners[name] = fn; },
    getElementById: () => ({ after: (...els) => added.push(...els) }),
  };
  const modes = [];
  let tell;
  const api = { watchSessionMemory: async (mode) => { modes.push(mode); return null; }, onSessionMemory: (fn) => { tell = fn; } };
  vm.runInNewContext(read('public/session-memory.js'), { document, window: { api }, formatProcessMemory: (bytes) => `${bytes} MB`,
    FileBrowser: { formatBytes: (bytes) => `${bytes} B` }, recycleBin: () => 'Trash', sessionFilesName: (id) => `name of ${id}` });
  const [total, hint, diskHint] = added;
  assert.equal(total.hidden, true);
  tell({ bytes: 900, processes: 12, sessions: 3, low: null });
  assert.equal(total.textContent, '900 MB');
  assert.match(total.title, /^Memory of all 3 running sessions together, in 12 processes\./);
  assert.equal(total.attributes['aria-label'], 'Memory of all sessions: 900 MB');
  for (const freeBytes of [80, 70]) tell({ bytes: 1, processes: 1, sessions: 1, low: { freeBytes, totalBytes: 1000 } });
  assert.equal(hint.textContent, 'Low memory');
  assert.match(hint.title, /has 70 MB of 1000 MB free/);
  assert.equal(hint.writes, 1, 'written once');
  tell({ bytes: 1, processes: 1, sessions: 1, low: { freeBytes: 70, totalBytes: 1000, most: { sessionId: 's1', bytes: 600 } } });
  assert.equal(hint.textContent, 'Low memory: “name of s1” uses the most');
  assert.match(hint.title, /“name of s1” uses the most: 600 MB/);
  assert.equal(diskHint.textContent, '');
  tell({ bytes: 1, processes: 1, sessions: 1, low: null, disk: { drive: 'C:', freeBytes: 3, totalBytes: 100, transcripts: { bytes: 50, most: { sessionId: 's2', bytes: 40 } } } });
  assert.equal(diskHint.textContent, 'C: nearly full: “name of s2” takes the most');
  assert.match(diskHint.title, /^3 B of 100 B are free on C:\. The conversations of all sessions take 50 B, “name of s2” the most: 40 B\. .*Its space is free once the Trash is emptied\.$/);
  tell({ bytes: 1, processes: 1, sessions: 1, low: null, disk: { drive: '', freeBytes: 3, totalBytes: 100, transcripts: null } });
  assert.deepEqual([hint.textContent, diskHint.textContent, diskHint.title], ['', 'Disk nearly full', '3 B of 100 B are free on the disk.']);
  tell({ bytes: null, processes: 0, sessions: 0, low: null });
  assert.equal(total.hidden, true);
  assert.equal(hint.textContent, '');
  document.hidden = true;
  listeners.visibilitychange();
  assert.deepEqual(modes, ['visible', 'hidden']);
});

test('main.js and preload.js pass it on', () => {
  assert.match(read('main.js'), /ipcMain\.handle\('session-memory-watch', \(event, mode\) => processView\.watchTotal\(event, mode\)\)/);
  assert.match(read('preload.js'), /ipcRenderer\.invoke\('session-memory-watch', mode\)/);
  assert.match(read('preload.js'), /ipcRenderer\.on\('session-memory',/);
});
