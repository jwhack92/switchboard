// public/signals-client.js: a window's copy of main's signals and the one
// question every surface asks. The whole file runs in a vm context of fakes.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { cut, load, peek } = require('../test-support/source-cut.js');
const S = require('../public/session-state.js');

const FILE = 'public/signals-client.js';
const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'public', 'signals-client.js'), 'utf8');
const NOW = 1800000000000;

const sig = (fields = {}) => ({
  live: false, busy: false, busySinceMs: null, needsYou: false, exit: null, stop: null, faultId: null,
  spawnedAtMs: null, isTerminal: false, priorIds: [], workflows: null, turn: null, ...fields,
});

function boot({ running = [], ready = [], loaded, activePtyIds } = {}) {
  const page = { redraws: [], polls: 0, running: [] };
  const api = {
    snapshot: null, asks: 0, listeners: {},
    getSessionSignals: async () => { api.asks += 1; return api.snapshot; },
    onSessionSignals: (cb) => { api.listeners.signals = cb; },
    onSessionForked: (cb) => { api.listeners.forked = cb; },
    onMainFault: (cb) => { api.listeners.fault = cb; },
    onProjectOrder: (cb) => { api.listeners.order = cb; },
  };
  class FakeDate extends Date {
    static now() { return NOW; }
  }
  const globals = {
    // When it draws is sidebar-motion.js's: sidebar-draws.test.js.
    window: { api, SidebarMotion: { drawSoon: (how) => { page.redraws.push({ ...how }); } } },
    SessionState: S,
    Date: FakeDate,
    isSessionRunning: (id) => running.includes(id),
    activePtyIds: new Set(running),
    responseReadySessions: new Set(ready),
    pollActiveSessions: () => { page.polls++; },
    noteRunning: (id) => { page.running.push(id); globals.activePtyIds.add(id); },
    refreshSidebar: (how) => { page.redraws.push({ ...how }); },
  };
  if (loaded !== undefined) globals.projectsLoadedOnce = loaded;
  if (activePtyIds) globals.activePtyIds = activePtyIds;
  const ctx = load(SOURCE, { file: FILE, globals });
  return { ctx, api, page, signals: peek(ctx, 'sessionSignals') };
}

test('a session that another window starts shows as running at once, for the next look is seconds away', () => {
  const { api, page, ctx } = boot({ running: ['b'] });
  api.listeners.signals('a', sig({ live: true }));
  assert.deepEqual(page.running, ['a']);
  api.listeners.signals('a', sig({ live: true, busy: true }));
  api.listeners.signals('b', sig({ live: true, busy: true }));
  assert.deepEqual(page.running, ['a'], 'one that is known to run is no news');
  ctx.activePtyIds.delete('a');
  api.listeners.signals('a', null);
  api.listeners.signals('a', sig());
  assert.deepEqual(page.running, ['a'], 'one that ended does not run');
  assert.equal(page.polls, 0, 'main has said it');
});

test('the news of a window begin with what main says first, also when session-news.js loads after that or no project is there yet', async () => {
  for (const early of [true, false]) {
    const { ctx, api } = boot({ loaded: false });
    const begun = [];
    const news = { begin: (list) => begun.push(list.map(({ id }) => id)), alarms() {} };
    if (early) ctx.window.SessionNews = news;
    api.snapshot = { a: sig({ live: true, needsYou: true }), b: sig({ live: true }) };
    ctx.beginSessionNews();
    assert.deepEqual(begun, [], 'nothing is known before main has answered');
    await ctx.refreshSessionSignals();
    if (!early) { ctx.window.SessionNews = news; ctx.beginSessionNews(); }
    assert.equal(JSON.stringify(begun.at(-1)), '["a"]');
  }
});

test('refreshSessionSignals replaces the map with main\'s snapshot and redraws only when a state changed', async () => {
  const { ctx, api, page, signals } = boot();
  api.snapshot = { a: sig({ live: true, needsYou: true }) };
  await ctx.refreshSessionSignals();
  assert.deepEqual(page.redraws, [{ atOnce: true }]);
  await ctx.refreshSessionSignals();
  assert.equal(page.redraws.length, 1);
  api.snapshot = { b: sig({ live: true }) };
  await ctx.refreshSessionSignals();
  assert.deepEqual([...signals.keys()], ['b']);
  assert.equal(page.redraws.length, 2);
});

test('a window asks for the signals as it loads, without waiting for its first 30 s check', () => {
  assert.equal(boot().api.asks, 1);
});

test('a changed state repaints the grid cards\' dots too, in the same moment as the rows', async () => {
  const { ctx, api, page } = boot();
  let painted = 0;
  ctx.updateGridCardDots = () => { painted += 1; };
  ctx.applySessionSignal('a', sig({ live: true, needsYou: true }));
  assert.deepEqual([painted, page.redraws.length], [1, 1]);
  api.snapshot = { a: sig({ live: true, needsYou: true }) };
  await ctx.refreshSessionSignals();
  assert.equal(painted, 1, 'nothing changed');
});

test('the order main lists its sessions in is not a change', async () => {
  const { ctx, api, page } = boot();
  api.snapshot = { a: sig({ live: true }), b: sig({ live: true }) };
  await ctx.refreshSessionSignals();
  api.snapshot = { b: sig({ live: true }), a: sig({ live: true }) };
  await ctx.refreshSessionSignals();
  assert.equal(page.redraws.length, 1);
});

test('a snapshot that cannot be had leaves the map as it was', async () => {
  const { ctx, api, signals } = boot();
  ctx.applySessionSignal('a', sig({ live: true }));
  api.getSessionSignals = async () => { throw new Error('gone'); };
  await ctx.refreshSessionSignals();
  api.getSessionSignals = async () => null;
  await ctx.refreshSessionSignals();
  assert.deepEqual([...signals.keys()], ['a']);
});

test('applySessionSignal sets one entry and null deletes it, redrawing each time', () => {
  const { ctx, page, signals } = boot();
  ctx.applySessionSignal('c', sig({ live: true, busy: true }));
  assert.equal(signals.size, 1);
  assert.equal(page.redraws.length, 1);
  ctx.applySessionSignal('c', null);
  assert.equal(signals.size, 0);
  assert.equal(page.redraws.length, 2);
});

test('a workflow that moves on, or an error that changes its word, redraws though the state is the same', () => {
  const { ctx, page } = boot();
  const wf = (finished) => ({ count: 1, started: 8, finished, list: [] });
  ctx.applySessionSignal('a', sig({ live: true, workflows: wf(3) }));
  ctx.applySessionSignal('a', sig({ live: true, workflows: wf(4) }));
  assert.equal(page.redraws.length, 2);
  ctx.applySessionSignal('a', sig({ live: true, faultId: 'f1' }));
  ctx.applySessionSignal('a', sig({ live: true, stop: 'failed' }));
  assert.equal(page.redraws.length, 4);
});

test('an alarm that comes, changes or goes is drawn at once; work that goes on can wait for what follows', () => {
  const { ctx, page } = boot();
  const atOnce = (id, fields) => { ctx.applySessionSignal(id, sig({ live: true, ...fields })); return page.redraws.at(-1).atOnce; };
  assert.equal(atOnce('a', { busy: true }), false);
  assert.equal(atOnce('b', { needsYou: true }), true);
  assert.equal(atOnce('a', {}), false, 'another one still asks');
  assert.equal(atOnce('a', { faultId: 'f1' }), true);
  assert.equal(atOnce('b', { busy: true }), true, 'answered');
  assert.equal(page.redraws.length, 5);
});

test('nothing is redrawn before the first project list is in', () => {
  const { ctx, page } = boot({ loaded: false });
  ctx.applySessionSignal('a', sig({ live: true }));
  assert.equal(page.redraws.length, 0);
});

test('countedStates counts every session in main\'s snapshot, whether or not this window has a row for it', async () => {
  const { ctx, api } = boot();
  api.snapshot = { a: sig({ live: true, needsYou: true }), b: sig({ live: true, busy: true }), gone: sig({ live: false, faultId: 'f1' }), old: sig({ live: false }) };
  await ctx.refreshSessionSignals();
  assert.deepEqual([...ctx.countedStates(NOW)].map((x) => [x.id, x.st.state]), [['a', 'attention'], ['b', 'running'], ['gone', 'error']]);
});

test('needs you from main shows on the session in front too', () => {
  const { ctx } = boot({ running: ['a'] });
  ctx.activeSessionId = 'a';
  ctx.applySessionSignal('a', sig({ live: true, needsYou: true }));
  assert.equal(ctx.stateForSession({ sessionId: 'a' }).state, 'attention');
});

test('sessionNeedsYou is main\'s needs-you and nothing else', () => {
  const { ctx } = boot({ ready: ['b'] });
  ctx.applySessionSignal('a', sig({ live: true, needsYou: true }));
  ctx.applySessionSignal('b', sig({ live: true }));
  assert.deepEqual(['a', 'b', 'unknown'].map((id) => ctx.sessionNeedsYou(id)), [true, false, false]);
});

test('a session shown in another window is working here from main\'s busy, though this window never got cli-busy-state', () => {
  const { ctx } = boot();
  ctx.applySessionSignal('b', sig({ live: true, busy: true, busySinceMs: NOW - 1000 }));
  assert.equal(ctx.stateForSession({ sessionId: 'b' }).state, 'running');
});

test('with no signal yet, a running session is open and an unread one is finished', () => {
  const { ctx } = boot({ running: ['a'], ready: ['r'] });
  assert.equal(ctx.stateForId('a', NOW).state, 'idle');
  assert.equal(ctx.stateForId('r', NOW).state, 'ready');
  assert.equal(ctx.stateForId('x', NOW).state, '');
});

test('a signal that arrives before sidebar.js and app.js are there throws nothing', () => {
  const api = { onSessionSignals: (cb) => { api.cb = cb; } };
  const ctx = load(SOURCE, { file: FILE, globals: { window: { api }, SessionState: S } });
  api.cb('a', sig({ live: true }));
  assert.equal(ctx.stateForId('a').state, 'idle');
});

test('a session-forked event drops the old id and fetches a fresh snapshot; a main-fault event fetches one too', async () => {
  const { api, signals, ctx } = boot();
  api.asks = 0;
  ctx.applySessionSignal('old', sig({ live: true }));
  api.snapshot = { new: sig({ live: true, priorIds: ['old'] }) };
  const forked = api.listeners.forked('old', 'new');
  assert.equal(signals.has('old'), false, 'the old id goes at once: main sends nothing for it');
  await forked;
  assert.deepEqual([...signals.keys()], ['new']);
  await api.listeners.fault({ id: 'f1' });
  assert.equal(api.asks, 2);
});

// Amendment A
test('a session waiting on its workflow is not working here though main still reports its title busy; it counts as waiting', async () => {
  const { ctx, api } = boot();
  api.snapshot = { w: sig({ live: true, busy: true, busySinceMs: NOW - 600000, spawnedAtMs: NOW - 3600000,
    turn: { promptAtMs: NOW - 600000, stopAtMs: NOW - 300000 },
    workflows: { count: 1, started: 12, finished: 11, list: [{ id: 'wf_a', started: 12, finished: 11 }] } }) };
  await ctx.refreshSessionSignals();
  assert.deepEqual([...ctx.countedStates(NOW)].map((x) => [x.id, x.st.state, x.st.waiting]), [['w', 'idle', true]]);
});

test('signalsStateKey changes when an ended session leaves the running ones after its signals did: it goes below the fold then', () => {
  const activePtyIds = new Set(['a', 'gone']);
  const { ctx } = boot({ activePtyIds });
  ctx.applySessionSignal('a', sig({ live: true }));
  const before = ctx.signalsStateKey(NOW);
  activePtyIds.delete('gone');
  assert.notEqual(ctx.signalsStateKey(NOW), before);
});

test('signalsStateKey changes when a session stops waiting while its state word stays idle', () => {
  const { ctx } = boot();
  const workflows = { count: 1, started: 12, finished: 11, list: [] };
  const base = { live: true, spawnedAtMs: NOW - 3600000, workflows };
  ctx.applySessionSignal('w', sig({ ...base, busy: true, busySinceMs: NOW - 600000, turn: { promptAtMs: NOW - 600000, stopAtMs: NOW - 300000 } }));
  assert.deepEqual([ctx.stateForId('w', NOW).state, ctx.stateForId('w', NOW).waiting], ['idle', true]);
  const before = ctx.signalsStateKey(NOW);
  ctx.applySessionSignal('w', sig(base));    // no marker: the same idle row, no longer counted as waiting
  assert.deepEqual([ctx.stateForId('w', NOW).state, ctx.stateForId('w', NOW).waiting], ['idle', false]);
  assert.notEqual(ctx.signalsStateKey(NOW), before);
});

// --- wiring in the page ---

const read = (...parts) => fs.readFileSync(path.join(__dirname, '..', ...parts), 'utf8');

test('the project order of main redraws the list when it changed, and an answer that is none leaves it as it is', async () => {
  const { ctx, api, page } = boot();
  api.listeners.order(['a', 'b']);
  api.listeners.order(['a', 'b']);
  assert.equal(page.redraws.length, 1);
  assert.deepEqual(peek(ctx, 'projectOrder'), ['a', 'b']);
  const asked = [];
  api.syncProjectOrder = async (paths) => { asked.push([...paths]); return ['c', 'a', 'b']; };
  await ctx.syncProjects([{ projectPath: 'a' }, { projectPath: 'c' }]);
  assert.deepEqual(asked, [['a', 'c']]);
  assert.deepEqual(peek(ctx, 'projectOrder'), ['c', 'a', 'b']);
  api.syncProjectOrder = async () => { throw new Error('no such handler'); };
  await ctx.syncProjects([]);
  assert.deepEqual(peek(ctx, 'projectOrder'), ['c', 'a', 'b']);
  assert.equal(page.redraws.length, 1, 'the caller of syncProjects draws the list itself');
});

test('index.html loads schedule-run-text.js, snooze.js, session-state.js and then signals-client.js, directly after utils.js: a signal can come between two of them', () => {
  assert.match(read('public', 'index.html'),
    /<script defer src="utils\.js"><\/script>\r?\n\s*<script defer src="schedule-run-text\.js"><\/script>\r?\n\s*<script defer src="snooze\.js"><\/script>\r?\n\s*<script defer src="session-state\.js"><\/script>\r?\n\s*<script defer src="signals-client\.js"><\/script>/);
});

test('a grid card\'s dot reads the one answer when stateForId is there, and the 3 s check paints it with the same code', () => {
  const states = { n: 'attention', e: 'error', w: 'running', l: 'long', i: 'idle' };
  const dots = {};
  const card = (id) => {
    const dot = { className: '', classList: { toggle(name, on) {
      const names = new Set(dot.className.split(' ').filter(Boolean));
      if (on) names.add(name); else names.delete(name);
      dot.className = [...names].join(' ');
    } } };
    dots[id] = dot;
    return { querySelector: (selector) => (selector === '.grid-card-dot' ? dot : null) };
  };
  const ctx = load(cut('public/app.js', 'function updateGridCardDots() {', 'function updateRunningIndicators() {'), {
    file: 'public/app.js',
    globals: {
      gridCards: new Map([...Object.keys(states), 'gone'].map((id) => [id, card(id)])),
      activePtyIds: new Set(Object.keys(states)),
      sessionBusyState: new Map(),
      stateForId: (id) => ({ state: states[id] || '' }),
    },
  });
  ctx.updateGridCardDots();
  assert.deepEqual(Object.entries(dots).map(([id, dot]) => [id, dot.className]), [
    ['n', 'grid-card-dot running attention'], ['e', 'grid-card-dot running error'],
    ['w', 'grid-card-dot busy'], ['l', 'grid-card-dot busy'], ['i', 'grid-card-dot running'], ['gone', 'grid-card-dot stopped'],
  ]);
  assert.match(cut('public/app.js', 'function updateRunningIndicators() {', 'function updateTerminalHeader() {'), /updateGridCardDots\(\);/);
});

test('the 3 s check fetches the signals before it schedules the next one (source pin)', () => {
  assert.match(read('public', 'app.js'),
    /try \{ if \(typeof refreshSessionSignals === 'function'\) await refreshSessionSignals\(\); \} catch \{\}\r?\n\s*scheduleActiveSessionsPoll\(\);/);
});

// --- The screen-read fallback ---

/** A page whose terminals show `screens[id]`, a promptScreen state (or an Error to throw). */
function bootScreens(screens, open = Object.keys(screens)) {
  const h = boot();
  const reports = [];
  const reads = [];
  h.ctx.window._openSessions = new Map(open.map((id) => [id, { closed: false }]));
  h.ctx.window.PromptScreen = { promptScreen: (read) => ({ state: read }) };
  h.ctx.handoffScreenRead = (id) => {
    reads.push(id);
    if (screens[id] instanceof Error) throw screens[id];
    return screens[id];
  };
  h.api.reportPromptScreen = async (id, state) => { reports.push([id, state]); return { ok: true }; };
  return { ...h, reports, reads };
}

test('the owner reads only its own idle live Claude sessions, and reports a change once', async () => {
  const screens = { a: 'question', b: 'question', term: 'question', ended: 'question' };
  const h = bootScreens(screens);
  h.api.snapshot = {
    a: sig({ live: true, busy: true }),
    b: sig({ live: true }),
    term: sig({ live: true, isTerminal: true }),
    ended: sig({ live: false, faultId: 'f1' }),
    elsewhere: sig({ live: true }),
  };
  await h.ctx.refreshSessionSignals();
  assert.deepEqual(h.reads, ['b']);
  assert.deepEqual(h.reports, [['b', 'question']]);
  h.api.snapshot = { ...h.api.snapshot, b: sig({ live: true, needsYou: true }) };
  await h.ctx.refreshSessionSignals();
  assert.deepEqual(h.reports, [['b', 'question']], 'main agrees and the screen is the same');
  screens.b = 'empty';
  await h.ctx.refreshSessionSignals();
  assert.deepEqual(h.reports.at(-1), ['b', 'empty']);
});

test('a needs-you raised while the box has long been empty is still answered from the screen', async () => {
  const h = bootScreens({ b: 'empty' });
  h.api.snapshot = { b: sig({ live: true }) };
  await h.ctx.refreshSessionSignals();
  await h.ctx.refreshSessionSignals();
  assert.deepEqual(h.reports, [['b', 'empty']]);
  h.api.snapshot = { b: sig({ live: true, needsYou: true }) };
  await h.ctx.refreshSessionSignals();
  assert.deepEqual(h.reports, [['b', 'empty'], ['b', 'empty']]);
});

test('a reader that throws, a screen that cannot be read and a closed terminal report nothing', async () => {
  const h = bootScreens({ a: new Error('no buffer'), b: 'question' });
  h.ctx.window._openSessions.get('b').closed = true;
  h.api.snapshot = { a: sig({ live: true, needsYou: true }), b: sig({ live: true }) };
  await h.ctx.refreshSessionSignals();
  assert.deepEqual(h.reports, []);
});

test("a running turn's screen is not reported", async () => {
  const h = bootScreens({ b: 'working' });
  h.api.snapshot = { b: sig({ live: true }) };
  await h.ctx.refreshSessionSignals();
  assert.deepEqual([h.reads, h.reports], [['b'], []]);
});

test('a terminal that is behind its output catches up before its screen is read; one that cannot is read at the next check', async () => {
  const screens = { a: 'empty', b: 'empty', c: 'empty' };
  const h = bootScreens(screens);
  let half = true; // b has half a synchronized frame
  h.ctx.catchUpTerminal = (id) => {
    if (id === 'b' && half) return false;
    if (id !== 'c') screens[id] = 'question';
    return true;
  };
  h.api.snapshot = { a: sig({ live: true }), b: sig({ live: true, needsYou: true }), c: sig({ live: true }) };
  await h.ctx.refreshSessionSignals();
  assert.deepEqual([h.reads, h.reports], [['a', 'c'], [['a', 'question'], ['c', 'empty']]], 'the old empty screen of b is not reported');
  half = false;
  await h.ctx.refreshSessionSignals();
  assert.deepEqual(h.reports.at(-1), ['b', 'question']);
});

test('a question behind output that xterm needs long for is found in a hidden window, and then nothing is asked any more', async () => {
  const h = bootScreens({ b: 'question' });
  let timer = null;
  let behind = true;
  Object.assign(h.ctx, {
    SessionCheck: require('../public/session-check'),
    document: { hidden: true },
    setTimeout: (run, ms, ...args) => { timer = { run: () => run(...args), ms }; return timer; },
    clearTimeout: (it) => { if (timer === it) timer = null; },
    catchUpTerminal: () => !behind,
    updateRunningIndicators() {}, updateTerminalHeader() {},
  });
  h.api.getActiveSessions = async () => ['b'];
  vm.runInContext(cut('public/app.js', 'const POLL_FAST_MS = 3000;', 'function updateGridCardDots() {'), h.ctx);
  h.api.snapshot = { b: sig({ live: true }) };
  const nextCheck = async () => { const { run, ms } = timer; timer = null; await run(); return ms; };
  h.ctx.noteOutputForCheck('b');
  for (let i = 0; i < 20; i++) assert.equal(await nextCheck(), 3000);
  assert.deepEqual(h.reports, []);
  behind = false;
  await nextCheck();
  assert.deepEqual(h.reports, [['b', 'question']]);
  while (timer) await nextCheck();
  assert.ok(h.api.asks < 25, 'at rest again');
});

test('with the real prompt-screen reader, an AskUserQuestion screen is reported as a question and the input box as empty', async () => {
  const rule = '─'.repeat(40);
  const question = { rows: ['Which one?', '', '❯ 1. First', '  2. Second', '', 'Enter to select · Esc to cancel'], cursorY: 5 };
  const emptyBox = { rows: ['done', '', rule, '❯ ', rule, ''], cursorY: 3 };
  const screens = { a: question };
  const h = bootScreens(screens);
  h.ctx.window.PromptScreen = require('../public/prompt-screen.js');
  h.api.snapshot = { a: sig({ live: true }) };
  await h.ctx.refreshSessionSignals();
  screens.a = emptyBox;
  h.api.snapshot = { a: sig({ live: true, needsYou: true }) };
  await h.ctx.refreshSessionSignals();
  assert.deepEqual(h.reports, [['a', 'question'], ['a', 'empty']]);
});

test('a signal that comes after sidebar.js has loaded and before app.js has is kept, and asks nothing of app.js', () => {
  const { ctx, api } = boot({ running: ['a'] });
  const { activePtyIds, isSessionRunning } = ctx;
  delete ctx.activePtyIds;
  ctx.isSessionRunning = () => { throw new ReferenceError('activePtyIds is not defined'); };
  api.listeners.signals('a', sig());
  Object.assign(ctx, { activePtyIds, isSessionRunning });
  assert.equal(peek(ctx, 'sessionSignals').size, 1);
});

test('the number of agents redraws the list; what else runs tells only the card', () => {
  const { ctx, page } = boot();
  const told = [];
  ctx.window.SidebarDetails = { signalled: (id) => told.push(id) };
  const work = (agents, name) => sig({ live: true, work: { agents, more: 0, list: [{ kind: 'shell', name }] } });
  ctx.applySessionSignal('a', work(1, 'x'));
  ctx.applySessionSignal('a', work(2, 'x'));
  assert.equal(page.redraws.length, 2);
  ctx.applySessionSignal('a', work(2, 'y'));
  assert.equal(page.redraws.length, 2);
  assert.deepEqual(told, ['a', 'a', 'a']);
});

test('a question that waits in an unknown form is told to main once, when it has looked so for 5 s', async () => {
  const h = bootScreens({ a: 'unknown' });
  const told = [];
  let part = 'hints';
  let now = NOW;
  h.ctx.Date.now = () => now;
  h.api.reportUnknownQuestion = (...args) => { told.push(args); };
  h.ctx.window.QuestionScreen = { unknownPart: () => part };
  let asked = 0;
  h.ctx.checkSessionsSoon = () => { asked += 1; };
  const check = (ms, needsYou = true) => {
    now += ms;
    h.api.snapshot = { a: sig({ live: true, needsYou }) }; // as main sends it: without the time
    return h.ctx.refreshSessionSignals();
  };
  await check(0);
  await check(3000);
  assert.deepEqual(told, [], 'it may be half drawn');
  assert.equal(asked, 2, 'a still screen brings no check, so each look asks for the next');
  await check(3000);
  await check(3000);
  assert.deepEqual(told, [['a', 'hints']]);
  assert.equal(asked, 2, 'told: no more looks');
  part = 'top'; // another question
  await check(3000);
  part = null;
  await check(60_000);
  part = 'top';
  await check(3000);
  await check(60_000, false);
  await check(3000);
  assert.equal(told.length, 1, 'never the same for 5 s');
});

test('a question in the form that is known is not told as an unknown one: the reader gets the width of the terminal', async () => {
  const edge = '\u2500'.repeat(80);
  const box = [' Bash command', '', '   npm test', '', ' Do you want to proceed?', ' \u276f 1. Yes', '   2. No', '', ' Esc to cancel \u00b7 Tab to amend'];
  const h = bootScreens({ a: { rows: [edge, ...box] }, b: { rows: box } });
  h.ctx.window._openSessions = new Map(['a', 'b'].map((id) => [id, { closed: false, terminal: { cols: 80 } }]));
  h.ctx.window.PromptScreen = { promptScreen: () => ({ state: 'question' }) };
  h.ctx.window.QuestionScreen = require('../public/question-screen');
  h.ctx.checkSessionsSoon = () => {};
  const told = [];
  h.api.reportUnknownQuestion = (...args) => { told.push(args); };
  h.api.snapshot = { a: sig({ live: true, needsYou: true }), b: sig({ live: true, needsYou: true }) };
  for (const now of [NOW, NOW + 6000]) {
    h.ctx.Date.now = () => now;
    await h.ctx.refreshSessionSignals();
  }
  assert.deepEqual(told, [['b', 'top']], 'only the box without its first line');
});

test('a screen is read once the turn is over, though a workflow runs, and not in doubt', async () => {
  const h = bootScreens({ a: 'empty', b: 'empty' });
  h.api.snapshot = { a: sig({ live: true, busy: true, needsYou: true, turnOverMs: 5 }), b: sig({ live: true, busy: true, needsYou: true, turnUnsure: true }) };
  await h.ctx.refreshSessionSignals();
  assert.deepEqual([h.reads, h.reports], [['a'], [['a', 'empty']]]);
});

test('tokens and agents at work go to the card of their session and draw no list; an agent that ends does', () => {
  const flow = (more) => sig({ live: true, workflows: { count: 1, started: 3, finished: 1, list: [{ id: 'wf_a', started: 3, finished: 1, startedMs: 1, running: [{ name: 'paint', sinceMs: 2 }], ...more }] } });
  const { page, api, ctx } = boot({ running: ['a'], loaded: true });
  const told = [];
  ctx.window.ActiveTop = { signalled: (id) => told.push(id) };
  api.listeners.signals('a', flow());
  const drawn = page.redraws.length;
  api.listeners.signals('a', flow({ tokens: 55200000, running: [{ name: 'sand', sinceMs: 3 }] }));
  assert.deepEqual([page.redraws.length, told], [drawn, ['a', 'a']]);
  const ended = flow();
  ended.workflows.finished = 2;
  api.listeners.signals('a', ended);
  assert.equal(page.redraws.length, drawn + 1);
});
