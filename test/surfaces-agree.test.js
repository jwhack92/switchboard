'use strict';
// One session, asked about at every place that says how it stands: they must not
// contradict each other. The signals, what is set aside, the taskbar, the
// notifications, "Since you were away", the hold against sleep and the question
// before a quit are the real modules, wired as main.js does it; the row, the
// count line, the switcher, the count in the status bar and the finished alert
// are the pages' own functions.

const test = require('node:test');
const { after } = test;
const assert = require('node:assert/strict');
const { cut, load, peek } = require('../test-support/source-cut');
const S = require('../public/session-state.js');
const { createSessionSignals } = require('../session-signals');
const { createSessionAside } = require('../session-aside');
const { createWhileAway } = require('../while-away');
const { createKeepAwake } = require('../keep-awake');
const { createQuitWork } = require('../quit-work');
const { overlayMark } = require('../taskbar');

const NOW = new Date(2026, 11, 22, 10, 0).getTime();
// session-state.js asks the clock itself. With the real one these tests would
// fail from the hour on until which a session is set aside.
const realNow = Date.now;
after(() => { Date.now = realNow; });
const HOUR = 3600000;
const HOLD_MS = 7000;

const CLIENT = cut('public/signals-client.js', 'const sessionSignals = new Map();', 'function tellWhoNeedsYou() {');
const SWITCHER = cut('public/quick-switcher.js', 'function quickSwitchStatus(sessionId) {', '/** Needs you, finished and unread, working');
const ACTIVITY = cut('public/app.js', '// --- Activity tracking ---', '// Terminal themes, utils');

/** One session 'a' that window 1 has open and nobody looks at. Its agents are what a test says. */
function rig() {
  const h = { T: NOW, agents: 0, faults: [], stop: null, map: new Map(), timers: [], told: [], holds: 0, saved: null };
  // The rules take the time of now by themselves when none is given, and that is not the time in here.
  const atRigTime = { ...S, ...Object.fromEntries(['isSetAside', 'callsUser'].map((rule) => [rule, (signals, nowMs = h.T) => S[rule](signals, nowMs)])) };
  const setTimer = (run, ms) => { const timer = { run, at: h.T + ms }; h.timers.push(timer); return timer; };
  const clearTimer = (timer) => { h.timers = h.timers.filter((one) => one !== timer); };
  const log = { info() {}, warn() {}, error() {} };
  const registry = { ownerId: () => 1, allWindows: () => [{ id: 1 }], sendTo() {}, broadcast() {}, windowIdOf: () => 1 };
  const findSession = (id) => ({ id, session: h.map.get(id) || null });
  const handlers = {};
  const ipcMain = { handle: (name, run) => { handlers[name] = run; }, on() {} };
  let aside = null, away = null, awake = null;

  // --- The page of window 1 ---
  const heard = [];
  const page = load([CLIENT, SWITCHER, ACTIVITY].join('\n'), {
    file: 'the pages',
    globals: {
      window: { sessionAlerts: { finished: (id) => { if (!S.isSetAside(page.all.get(id), h.T)) h.told.push('finished'); }, seen() {}, question() {} }, api: { onSessionSignals: (run) => heard.push(run) } },
      document: { hasFocus: () => false, querySelector: () => null }, SessionState: atRigTime, Date: { now: () => h.T },
      activePtyIds: new Set(['a']), isSessionRunning: (id) => h.map.has(id), isQuickSwitchRunning: (id) => h.map.has(id),
      openSessions: new Map(), activeSessionId: null, sessionMap: new Map(), speechNameFor: (id) => id,
      setTimeout: setTimer, clearTimeout: clearTimer, refreshSidebar() {},
    },
  });
  Object.assign(page, peek(page, '({ all: sessionSignals, ids: idsNeedingYou })'));

  // --- Main ---
  const signals = h.signals = createSessionSignals({
    activeSessions: h.map, stopStateOf: () => h.stop, faults: () => h.faults, now: () => h.T, setTimer, clearTimer,
    workOf: () => (h.agents ? { agents: h.agents, more: 0, list: [] } : null),
    aside: { of: (id) => aside?.of(id) ?? null, ids: () => aside?.ids() ?? [], news: (id, kind) => !!aside?.news(id, kind), began: (id) => aside?.began?.(id) },
    onChange(id, entry) {
      if (entry) page.all.set(id, entry); else page.all.delete(id);
      for (const run of heard) run(id, entry);
      awake?.changed();
      away?.changed(id, entry);
    },
  });
  aside = createSessionAside({
    ipcMain, registry, log, now: () => h.T, load: () => null, save() {}, findSession,
    errorOf: (id) => S.errorWord(signals.entry(id)), changed: (id) => signals.changed(id),
  });
  away = createWhileAway({ activeSessions: h.map, registry, findSession, waitingIds: () => signals.waitingIds(), isAside: (id) => S.isSetAside({ aside: aside.of(id) }, h.T), readAway: async () => null, now: () => h.T });
  awake = createKeepAwake({
    electron: { app: { on() {} }, ipcMain, powerSaveBlocker: { start: () => { h.holds++; return 1; }, stop: () => { h.holds--; } } },
    registry, log, signals: () => signals.snapshot(), settings: () => ({ keepAwake: true }), setTimer, clearTimer,
  });
  const quit = createQuitWork({
    sessions: h.map, signals: () => signals.snapshot(), tasks: () => [], runs: () => [], titleOf: () => 'Boat',
    sampler: { sample: async () => null, stop() {} }, log,
  });

  const rec = { _openedAt: NOW - HOUR, projectPath: '/p' };
  h.open = () => { h.map.set('a', rec); rec.exited = false; signals.noteSpawn('a'); };
  // In the order of main.js.
  h.busy = (on) => { signals.noteBusy(rec, 'a', on); page.setActivity('a', on); };
  h.asks = (text = 'Claude needs your permission') => { signals.noteNeedsYou(rec, 'a', text); page.markAttention('a'); };
  h.agentsNow = (n) => { h.agents = n; signals.noteWork('a'); };
  h.exit = (exitCode) => { rec.exited = true; h.map.delete('a'); signals.noteExit(rec, ['a'], { exitCode }); };
  h.pass = (ms) => {
    h.T += ms;
    for (const timer of h.timers.filter((one) => one.at <= h.T)) { clearTimer(timer); timer.run(); }
  };
  h.setAside = (untilMs = null) => assert.deepEqual(handlers['set-session-aside']({}, 'a', { untilMs }), { ok: true });
  h.say = async () => {
    const st = page.stateForId('a', h.T);
    return {
      row: st.state,
      counted: S.countLine([st]).text,
      switcher: page.quickSwitchStatus('a'),
      statusBar: page.ids().length,
      taskbar: overlayMark(signals.snapshot(), h.T),
      away: away.rows()[0]?.state ?? null,
      told: h.told.at(-1) ?? null,
      awake: h.holds === 1,
      quit: (await quit()).sessions[0]?.does ?? null,
    };
  };
  h.open();
  h.pass(1000);
  return h;
}

const TURN = (h) => { h.busy(true); h.pass(120000); h.busy(false); };
const AGENTS = (h) => { h.busy(true); h.agentsNow(2); h.pass(120000); h.busy(false); h.pass(120000); };
const REST = 130000; // a finished alert has been told, and the hold against sleep has ended

const quiet = { statusBar: 0, taskbar: null, told: null };
const ASIDE = { ...quiet, row: 'aside', counted: '1 set aside', switcher: 'aside', away: null };

const TABLE = [
  ['works', (h) => { h.busy(true); h.pass(REST); },
    { ...quiet, row: 'running', counted: '1 working', switcher: 'working', away: 'works', awake: true, quit: 'works' }],
  ['has finished', (h) => { TURN(h); h.pass(REST); },
    { ...quiet, row: 'ready', counted: '1 finished', switcher: 'ready', away: 'done', told: 'finished', awake: false, quit: null }],
  ['asks', (h) => { TURN(h); h.asks(); h.pass(REST); },
    { row: 'attention', counted: '1 needs you', switcher: 'attention', statusBar: 1, taskbar: 1, away: 'waits', told: null, awake: false, quit: 'waits for your answer' }],
  ['only its agents work', AGENTS,
    { ...quiet, row: 'running', counted: '1 working', switcher: 'working', away: 'works', awake: true, quit: 'works in the background' }],
  ['its agents have ended, and no turn came of it', (h) => { AGENTS(h); h.agentsNow(0); h.pass(REST); },
    { ...quiet, row: 'ready', counted: '1 finished', switcher: 'ready', away: 'done', told: 'finished', awake: false, quit: null }],
  ['asks while its agents work', (h) => { AGENTS(h); h.asks(); h.pass(REST); },
    { row: 'attention', counted: '1 needs you', switcher: 'attention', statusBar: 1, taskbar: 1, away: 'waits', told: null, awake: true, quit: 'waits for your answer' }],
  ['asks, and a stop of it hangs', (h) => { TURN(h); h.asks(); h.stop = 'stalled'; h.signals.changed('a'); h.pass(REST); },
    { row: 'error', counted: '1 error', switcher: 'attention', statusBar: 1, taskbar: 1, away: 'waits', told: null, awake: false, quit: 'waits for your answer' }],
  ['has failed', (h) => { h.exit(1); h.pass(REST); },
    { ...quiet, row: 'error', counted: '1 error', switcher: '', taskbar: 'error', away: 'failed', awake: false, quit: null }],

  ['set aside, and has finished', (h) => { h.setAside(NOW + 5 * HOUR); TURN(h); h.pass(REST); }, { ...ASIDE, awake: false, quit: null }],
  ['set aside, and works', (h) => { h.setAside(NOW + 5 * HOUR); h.busy(true); h.pass(REST); }, { ...ASIDE, awake: true, quit: 'works' }],
  ['set aside with its question', (h) => { TURN(h); h.asks(); h.setAside(NOW + 5 * HOUR); h.pass(REST); },
    { ...ASIDE, awake: false, quit: 'waits for your answer' }],
  ['set aside while its agents work', (h) => { AGENTS(h); h.setAside(NOW + 5 * HOUR); h.pass(REST); },
    { ...ASIDE, awake: true, quit: 'works in the background' }],
  ['set aside for a time, and its agents have ended', (h) => { AGENTS(h); h.setAside(NOW + 5 * HOUR); h.agentsNow(0); h.pass(REST); },
    { ...ASIDE, awake: false, quit: null }],
  ['set aside until it does something new; its turn ends and its agents go on', (h) => { h.setAside(); AGENTS(h); },
    { ...ASIDE, awake: true, quit: 'works in the background' }],
  ['the same, and its agents have ended', (h) => { h.setAside(); AGENTS(h); h.agentsNow(0); h.pass(REST); },
    { ...quiet, row: 'ready', counted: '1 finished', switcher: 'ready', away: 'done', told: 'finished', awake: false, quit: null }],
  ['set aside, and has failed', (h) => { h.setAside(NOW + 5 * HOUR); h.exit(1); h.pass(REST); },
    { ...quiet, row: 'error', counted: '1 error', switcher: '', taskbar: 'error', away: 'failed', awake: false, quit: null }],
  ['failed, was set aside, was started again and failed the same way', (h) => { h.exit(1); h.setAside(NOW + 5 * HOUR); h.open(); h.exit(1); h.pass(REST); },
    { ...quiet, row: 'error', counted: '1 error', switcher: '', taskbar: 'error', away: 'failed', awake: false, quit: null }],
];

for (const [name, doing, wanted] of TABLE) {
  test(`every place says the same of a session that: ${name}`, async () => {
    const h = rig();
    doing(h);
    assert.deepEqual(await h.say(), wanted);
  });
}
