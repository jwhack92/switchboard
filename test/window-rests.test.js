const test = require('node:test');
const assert = require('node:assert/strict');

const { cut, load } = require('../test-support/source-cut');

// How app.js uses session-check.js and while-visible.js: a window that nobody
// uses draws nothing and asks nothing, and is right when it comes back.
// The blocks get no setInterval, so one that starts a plain clock fails here.

const FILE = 'public/app.js';

/** An element that counts what is written to its text and class. */
function element(fields = {}) {
  const held = { textContent: '', className: '' };
  const el = { writes: 0, style: {}, ...fields };
  for (const name of Object.keys(held)) {
    Object.defineProperty(el, name, { get: () => held[name], set: (value) => { el.writes += 1; held[name] = value; } });
  }
  return el;
}

/** Runs draw() twice with nothing new, then after change(): written once, not again, and written once more. */
function drawnOnlyWhenDifferent(el, draw, change, texts) {
  draw();
  assert.equal(el.textContent, texts[0]);
  const { writes } = el;
  assert.ok(writes > 0);
  draw();
  assert.equal(el.writes, writes, 'the same words were written again');
  change();
  draw();
  assert.equal(el.textContent, texts[1]);
}

function clocks() {
  const started = [];
  return { started, whileVisible: (run, everyMs, options = {}) => { started.push({ run, everyMs, options }); return () => {}; } };
}

/** From the listeners of the running check to the end of the row times. */
function bootCheck(globals = {}) {
  const page = { ...clocks(), listeners: {}, polls: [], soon: 0, timeEl: element() };
  page.session = { modified: 1000, messageCount: 0 };
  page.document = {
    hidden: false,
    addEventListener: (name, fn) => { page.listeners[name] = fn; },
    getElementById: (id) => (id === 'si-a' ? { querySelector: () => page.timeEl } : null),
  };
  page.age = 'now';
  load(cut(FILE, 'window.api.onSessionSignals?.(() => checkSessionsSoon', '// Shared session map so all caches'), {
    file: FILE,
    globals: {
      window: { api: { onSessionSignals: (fn) => { page.listeners.signals = fn; }, onMainFault: (fn) => { page.listeners.fault = fn; } } },
      document: page.document, whileVisible: page.whileVisible,
      pollActiveSessions: (...args) => { page.polls.push(args); }, checkSessionsSoon: () => { page.soon += 1; },
      sessionMap: new Map([['a', page.session], ['not in the list', { modified: 1 }]]), SidebarModel: { ageText: () => page.age },
      ...globals,
    },
  });
  return page;
}

test('the running check runs in the moment the window comes back, and not when it goes', () => {
  const page = bootCheck();
  page.document.hidden = true;
  page.listeners.visibilitychange();
  assert.deepEqual(page.polls, []);
  page.document.hidden = false;
  page.listeners.visibilitychange();
  assert.deepEqual(page.polls, [[]], 'asked for, not by the timer: one more follows');
});

test('a signal and a main fault lead to a check soon', () => {
  const page = bootCheck();
  page.listeners.signals('a', {});
  page.listeners.fault({});
  assert.equal(page.soon, 2);
});

test('row times: every 30 s while the window can be seen, written when they differ', () => {
  const page = bootCheck();
  assert.deepEqual(page.started.map((c) => c.everyMs), [30000]);
  drawnOnlyWhenDifferent(page.timeEl, page.started[0].run, () => { page.age = '1m'; }, ['now', '1m']);
});

test('the header writes its status and title when they differ', () => {
  const status = element();
  const title = element();
  const entry = { ptyTitle: 'first' };
  const running = new Set(['a']);
  const page = load(cut(FILE, 'function updateTerminalHeader() {', 'scheduleActiveSessionsPoll();\nwindow.api'), {
    file: FILE,
    globals: {
      activeSessionId: 'a', activePtyIds: running, didNotStopIds: new Set(), openSessions: new Map([['a', entry]]),
      terminalHeaderStatus: status, terminalStopBtn: element(), document: { getElementById: () => title },
    },
  });
  drawnOnlyWhenDifferent(title, page.updateTerminalHeader, () => { entry.ptyTitle = 'second'; }, ['first', 'second']);
  drawnOnlyWhenDifferent(status, page.updateTerminalHeader, () => running.clear(), ['Running', 'Stopped']);
  assert.equal(status.className, 'stopped');
});

test('a grid card writes Running or Stopped when it differs', () => {
  const text = element();
  const running = new Set(['a']);
  const card = { querySelector: (selector) => (selector === '.grid-card-footer' ? { children: [text] } : null) };
  const page = load(cut(FILE, 'function updateRunningIndicators() {', 'function updateTerminalHeader() {'), {
    file: FILE,
    globals: {
      activePtyIds: running, openSessions: new Map(), dropEndedMarks() {}, attentionSessions: new Set(), sessionBusyState: new Map(),
      finishedAway: new Set(), responseReadySessions: new Set(), unreadByHand: new Set(),
      document: { querySelectorAll: () => [] }, updateGridCardDots() {}, gridCards: new Map([['a', card]]),
    },
  });
  drawnOnlyWhenDifferent(text, page.updateRunningIndicators, () => running.clear(), ['Running', 'Stopped']);
});

test('the status bar writes its line when it differs', () => {
  const info = element();
  const running = new Set(['a']);
  const page = load(cut(FILE, 'function renderDefaultStatus() {', 'window.api.onStatusUpdate('), {
    file: FILE,
    globals: { cachedAllProjects: [{ sessions: [1, 2] }], cachedProjectTreeAll: null, activePtyIds: running, statusBarInfo: info },
  });
  drawnOnlyWhenDifferent(info, page.renderDefaultStatus, () => running.clear(),
    ['1 running \u00b7 2 sessions \u00b7 1 folder', '2 sessions \u00b7 1 folder']);
});

test('usage: at the start, and every 5 minutes while the window can be seen, or a session uses the plan or waits for it', () => {
  const page = clocks();
  let asks = 0;
  let wakes = 0;
  let signal;
  const signals = new Map([['a', { live: true, busy: false }]]);
  load(cut(FILE, 'refreshQuotaGauge();\n// "Plan usage" lives', '// --- Global stop control ---'), {
    file: FILE,
    globals: {
      whileVisible: (...args) => { page.whileVisible(...args); return () => { wakes += 1; }; },
      refreshQuotaGauge: () => { asks += 1; }, sessionSignals: signals, window: { api: { onSessionSignals: (fn) => { signal = fn; } } },
    },
  });
  assert.equal(asks, 1);
  assert.deepEqual(page.started.map((c) => c.everyMs), [300000]);
  page.started[0].run();
  assert.equal(asks, 2);
  const { keepsOn } = page.started[0].options;
  assert.equal(keepsOn(), false);
  for (const more of [{ busy: true }, { work: { agents: 1 } }, { limit: { untilMs: null } }]) {
    signals.set('a', { live: true, busy: false, ...more });
    assert.equal(keepsOn(), true, JSON.stringify(more));
  }
  signal('a', {});
  assert.equal(wakes, 1, 'work that begins while the window is hidden starts the clock');
});

test('stop state: looked at each minute and on every return of the window, drawn when it differs', async () => {
  const page = clocks();
  let halted = { halted: false, reason: null };
  let drawn = 0;
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  load(cut(FILE, 'async function refreshStopState(', '// A click on it opens Plan usage'), {
    file: FILE,
    globals: {
      stopState: { halted, degraded: false, survivors: [] }, renderStopControl: () => { drawn += 1; }, whileVisible: page.whileVisible,
      window: { api: { getDriverStatus: async () => ({ halted, children: [] }) } },
    },
  });
  await settle();
  const [{ run, everyMs, options }] = page.started;
  assert.deepEqual([page.started.length, everyMs], [1, 60000]);
  assert.equal(options.always, true, 'a stop written by a script shows at once, however short the window was hidden');
  const before = drawn;
  run();
  await settle();
  assert.equal(drawn, before);
  halted = { halted: true, reason: 'a script' };
  run();
  await settle();
  assert.equal(drawn, before + 1);
});

test('a session main says runs is counted and shown at once, without a question to main', () => {
  const shown = [];
  const running = new Set(['a']);
  const page = load(cut(FILE, 'function showWhoRuns() {', 'async function pollActiveSessions('), {
    file: FILE,
    globals: {
      activePtyIds: running, projectsLoadedOnce: true, updateRunningIndicators: () => shown.push('rows'),
      updateTerminalHeader: () => shown.push('header'), renderDefaultStatus: () => shown.push(`${running.size} running`),
    },
  });
  page.noteRunning('b');
  assert.deepEqual(shown, ['rows', 'header', '2 running']);
});
