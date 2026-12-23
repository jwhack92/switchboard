'use strict';
// Sessions set aside until later (session-aside.js), with the real signals
// (session-signals.js) and the real rule (public/session-state.js): what brings
// one back, and that nothing counts it until then.

const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../public/session-state.js');
const { createSessionSignals } = require('../session-signals');
const { createSessionAside, KEEP_MS } = require('../session-aside');
const { isAboveFold } = require('../public/sidebar-model.js');

const NOW = new Date(2026, 11, 22, 10, 0).getTime();
const HOUR = 3600000;

function rig({ saved = null, file = false, archived = [], T = NOW } = {}) {
  const h = { T, saved, waits: new Set(), map: new Map(), sent: [], changes: [], handlers: {}, owners: new Map([['a', 1]]), windows: [{ id: 1 }, { id: 2 }], faults: [], asks: 1 };
  let aside = null;
  h.signals = createSessionSignals({
    workOf: () => (h.agents ? { agents: h.agents, more: 0, list: [] } : null),
    activeSessions: h.map, stopStateOf: () => 'none', faults: () => h.faults, now: () => h.T, setTimer: () => 0, clearTimer() {},
    onChange: (id, entry) => h.changes.push([id, entry]),
    statusFile: { knows: () => file, look() {} },
    aside: { of: (id) => aside?.of(id) ?? null, ids: () => aside?.ids() ?? [], news: (id, kind) => !!aside?.news(id, kind), began: (id) => aside?.began(id) },
  });
  h.aside = aside = createSessionAside({
    ipcMain: { handle: (name, run) => { h.handlers[name] = (...args) => run({ window: h.asks }, ...args); } },
    registry: { windowIdOf: (event) => event.window, ownerId: (id) => h.owners.get(id) ?? null, allWindows: () => h.windows, sendTo: (...args) => h.sent.push(args) },
    log: { info() {}, error() {} }, now: () => h.T,
    load: () => h.saved, save: (list) => { if (h.full) throw new Error('disk full'); h.saved = JSON.parse(JSON.stringify(list)); },
    findSession: (id) => {
      for (const [key, session] of h.map) if (key === id || session.priorIds?.includes(id)) return { id: key, session };
      return { id, session: null };
    },
    isArchived: (id) => archived.includes(id),
    errorOf: (id) => S.errorWord(h.signals.entry(id)), comesBack: (id) => h.waits.has(id),
    changed: (id) => h.signals.changed(id),
  });
  h.rec = { _openedAt: NOW - HOUR };
  h.map.set('a', h.rec);
  h.set = (wish, id = 'a') => h.handlers['set-session-aside'](id, wish);
  h.state = (id = 'a') => S.sessionStateOf({ signals: h.signals.entry(id), alive: h.map.has(id), responseReady: false, nowMs: h.T }).state;
  h.ask = (text = 'Claude needs your permission') => h.signals.noteNeedsYou(h.rec, 'a', text);
  h.work = () => h.signals.noteBusy(h.rec, 'a', true);
  h.rest = () => h.signals.noteBusy(h.rec, 'a', false);
  return h;
}

test('a question that is set aside is in no count and no list; the session keeps its row, which says until when', () => {
  const h = rig();
  h.ask();
  assert.deepEqual([h.signals.waitingIds(), S.snapshotAlarms(h.signals.snapshot(), h.T).length], [['a'], 1]);
  assert.deepEqual(h.set({ untilMs: NOW + 5 * HOUR }), { ok: true });
  const entry = h.signals.entry('a');
  assert.equal(entry.needsYou, true, 'the question is open still: a quit has to say so');
  assert.deepEqual(h.changes.at(-1), ['a', entry], 'every window is told');
  assert.deepEqual([h.signals.waitingIds(), S.snapshotAlarms(h.signals.snapshot(), h.T)], [[], []]);
  const st = S.sessionStateOf({ signals: entry, alive: true, responseReady: true, nowMs: h.T });
  assert.deepEqual([st.state, st.alarm], ['aside', false]);
  assert.match(S.pillFor(st).text, /^until 3:00\sPM$/);
  assert.match(S.stateText(st), /^Set aside until 3:00\sPM$/);
  assert.equal(S.countLine([st]).text, '1 set aside');
  assert.equal(isAboveFold({ alive: false, alarm: false, starred: false, aside: true }), true);
});

test('Undo of an archive sets it aside again, unless its time is over or it was set aside anew', () => {
  const h = rig();
  h.set({ untilMs: NOW + HOUR });
  h.aside.archived('a');
  assert.deepEqual([h.aside.of('a'), h.saved], [null, {}]);
  h.aside.unarchived('a');
  assert.deepEqual([h.state(), h.saved.a.untilMs], ['aside', NOW + HOUR]);
  h.aside.archived('a');
  h.T += HOUR;
  h.aside.unarchived('a');
  assert.equal(h.aside.of('a'), null);
  h.aside.unarchived('a');
  h.set({ untilMs: null });
  h.aside.archived('a');
  h.set({ untilMs: h.T + HOUR });
  h.aside.unarchived('a');
  assert.equal(h.aside.of('a').untilMs, h.T + HOUR);
});

test('one that was opened out of the archive is not set aside by the Undo of a later archive', () => {
  const h = rig();
  h.set({ untilMs: null });
  h.aside.archived('a');
  h.aside.archived('a'); // out of it by another way, and in again
  h.aside.unarchived('a');
  assert.equal(h.aside.of('a'), null);
  h.set({ untilMs: null });
  h.aside.archived('a');
  h.signals.noteSpawn('a'); // opened by a click
  h.aside.unarchived('a');
  assert.equal(h.aside.of('a'), null);
});

test('its time: it counts again, and its question is told once more, in the window that shows it', () => {
  const h = rig();
  h.ask();
  h.set({ untilMs: NOW + HOUR });
  h.T += HOUR - 1; h.aside.look();
  assert.deepEqual([h.state(), h.sent], ['aside', []]);
  h.T += 1;
  assert.equal(h.state(), 'attention', 'by the clock, before the tick comes');
  h.aside.look(); h.aside.look();
  const text = 'Claude needs your permission';
  assert.deepEqual(h.sent, [[1, 'terminal-notification', 'a', text, { kind: 'attention', text }]]);
  assert.deepEqual([h.signals.waitingIds(), h.saved], [['a'], {}]);
});

test('its time, and it asks nothing: one window marks it as not read, the first one when none shows it', () => {
  const h = rig();
  h.set({ untilMs: NOW + HOUR });
  h.owners.clear();
  h.T += 2 * HOUR; h.aside.look();
  assert.deepEqual(h.sent, [[1, 'session-returned', 'a']]);
});

test('taking it back counts it again at once and tells nothing', () => {
  const h = rig();
  h.ask(); h.set({ untilMs: NOW + HOUR });
  h.handlers['take-session-back']('a');
  assert.deepEqual([h.state(), h.sent, h.saved], ['attention', [], {}]);
  assert.equal(h.changes.at(-1)[1].aside, null);
});

test('the question it was set aside with does not bring it back when it is announced again; another one does', () => {
  const h = rig();
  h.ask(); h.set({ untilMs: NOW + HOUR });
  h.ask();
  h.signals.noteScreen('a', 'empty'); h.signals.noteScreen('a', 'question'); // misread for a moment
  assert.equal(h.state(), 'aside');
  h.work();
  assert.equal(h.state(), 'aside');
  h.ask();
  assert.equal(h.state(), 'attention', 'the same words after work are another question');
});

test('another question: in other words, or after an answer, also while the status file decides', () => {
  const other = rig();
  other.ask(); other.set({ untilMs: NOW + HOUR }); other.ask('Which port?');
  assert.equal(other.state(), 'attention');
  const file = rig({ file: true });
  file.ask(); file.signals.noteInput(file.rec, 'a', '\r'); file.set({ untilMs: NOW + HOUR }); file.ask();
  assert.equal(file.state(), 'aside', 'the file tells of the same one again when it is written anew');
  file.signals.noteInput(file.rec, 'a', '1'); file.ask();
  assert.equal(file.state(), 'attention');
  const answered = rig();
  answered.ask(); answered.set({ untilMs: NOW + HOUR });
  answered.signals.noteInput(answered.rec, 'a', '1');
  answered.signals.noteScreen('a', 'question');
  assert.equal(answered.state(), 'attention');
});

test('a question seen on the screen first and announced later is one question', () => {
  const h = rig();
  h.signals.noteScreen('a', 'question'); h.set({ untilMs: NOW + HOUR }); h.ask();
  assert.equal(h.state(), 'aside');
});

test('when the user wants quiet whatever it asks, only the time and the user bring it back', () => {
  const h = rig();
  h.set({ untilMs: NOW + HOUR, sooner: false });
  h.work(); h.ask(); h.rest();
  assert.deepEqual([h.state(), h.signals.waitingIds()], ['aside', []]);
  h.T += HOUR;
  assert.equal(h.state(), 'attention');
});

test('a turn that ends brings back only one that was set aside until it does something new', () => {
  const timed = rig();
  timed.set({ untilMs: NOW + HOUR }); timed.work(); timed.rest();
  assert.equal(timed.state(), 'aside');
  const news = rig();
  news.ask(); news.set({ untilMs: null, sooner: false });
  assert.equal(S.pillFor(S.sessionStateOf({ signals: news.signals.entry('a'), alive: true, nowMs: news.T })).text, 'set aside');
  news.work();
  assert.equal(news.state(), 'aside');
  news.rest();
  assert.equal(news.state(), 'idle');
});

test('a turn that leaves agents behind has not ended it: what brings the session back is their end', () => {
  const h = rig();
  const agents = (n) => { h.agents = n; h.signals.noteWork('a'); };
  h.set({ untilMs: null });
  h.work(); agents(2); h.rest();
  assert.equal(h.state(), 'aside');
  agents(1);
  assert.equal(h.state(), 'aside');
  agents(0);
  assert.equal(h.state(), 'idle');
  h.set({ untilMs: null });
  agents(1); agents(0);
  assert.equal(h.state(), 'aside', 'its turn had ended before it was set aside, and told of that');
});

test('the same error again, after a new start, is a new one', () => {
  const h = rig();
  const fail = () => { h.map.delete('a'); h.signals.noteExit(h.rec, ['a'], { exitCode: 1 }); };
  fail();
  h.set({ untilMs: NOW + HOUR });
  assert.equal(h.state(), 'aside');
  h.map.set('a', h.rec);
  h.signals.noteSpawn('a');
  assert.equal(h.state(), 'aside');
  fail();
  assert.equal(h.state(), 'error');
});

test('an error that comes later shows; the one it was set aside with does not', () => {
  const h = rig();
  h.faults = [{ id: 'f1', sessionId: 'a', dismissed: false }];
  assert.equal(h.state(), 'error');
  h.set({ untilMs: NOW + HOUR });
  assert.equal(h.state(), 'aside');
  h.map.delete('a');
  h.signals.noteExit(h.rec, ['a'], { exitCode: 1, signal: 0, stopRequested: false });
  assert.equal(h.state(), 'error');
});

test('a restart: it stays aside without its program, and a time that passed counts at the start', () => {
  const h = rig();
  h.set({ untilMs: NOW + HOUR, sooner: false }); h.set({ untilMs: null }, 'b'); h.set({ untilMs: NOW + 3 * HOUR }, 'c');
  const early = rig({ saved: h.saved });
  early.map.clear();
  assert.deepEqual([early.state('a'), early.state('b'), Object.keys(early.signals.snapshot())], ['aside', 'aside', ['a', 'b', 'c']]);
  assert.equal(early.aside.of('a').sooner, false);
  const h2 = { ...h.saved, a: { ...h.saved.a, untilMs: 1 }, b: { ...h.saved.b, atMs: NOW - KEEP_MS } };
  const late = rig({ saved: h2 });
  assert.deepEqual(late.aside.ids(), ['c'], 'and one without a time that never came back is dropped');
  assert.deepEqual(Object.keys(late.saved), ['c']);
  assert.deepEqual(late.handlers['returned-sessions'](), ['a']);
  assert.deepEqual(late.handlers['returned-sessions'](), [], 'one window marks it');
});

test('a damaged list is passed over, a time that is none is refused, and a write that fails changes nothing', () => {
  for (const saved of ['x', [1], { a: null, b: { untilMs: 'soon', atMs: 1 }, c: { untilMs: null } }]) assert.deepEqual(rig({ saved }).aside.ids(), []);
  const h = rig();
  for (const untilMs of [NOW, NaN, '1', Infinity]) assert.equal(h.set({ untilMs }).ok, false);
  h.full = true;
  assert.equal(h.set({ untilMs: NOW + HOUR }).ok, false);
  assert.deepEqual(h.aside.ids(), []);
});

test('a plain terminal can be set aside too, and that ends with it', () => {
  const h = rig();
  h.rec.isPlainTerminal = true;
  h.set({ untilMs: NOW + HOUR });
  assert.equal(h.state(), 'aside');
  h.map.delete('a'); h.aside.look();
  assert.deepEqual([h.aside.ids(), h.saved, h.sent], [[], {}, []]);
});

test('a terminal that comes back after a restart is set aside still; one that does not come back is forgotten, and nobody is told', () => {
  const before = rig();
  before.rec.isPlainTerminal = true;
  before.set({ untilMs: NOW + HOUR });
  const { saved } = before;
  const start = (T = NOW) => {
    const h = rig({ saved: JSON.parse(JSON.stringify(saved)), T });
    h.map.delete('a');
    return h;
  };

  const back = start();
  back.waits.add('a');
  back.aside.look();
  assert.deepEqual(back.aside.ids(), ['a'], 'it waits for its window');
  back.waits.delete('a');
  back.map.set('a', { _openedAt: NOW, isPlainTerminal: true });
  back.signals.noteSpawn('a');
  back.aside.look();
  assert.equal(back.state(), 'aside');
  back.map.delete('a'); back.aside.look();
  assert.deepEqual([back.aside.ids(), back.saved], [[], {}], 'its end is the end of it, as before');

  const gone = start();
  gone.aside.look();
  assert.deepEqual([gone.aside.ids(), gone.saved, gone.sent], [[], {}, []]);

  const late = start();
  late.waits.add('a');
  late.T += HOUR; late.aside.look();
  assert.deepEqual([late.aside.ids(), late.sent], [[], []], 'nothing is there to be marked');
  const over = start(NOW + HOUR);
  assert.deepEqual([over.aside.ids(), over.handlers['returned-sessions']()], [[], []]);
});

test('it follows its session to a new id, and an old id finds it', () => {
  const h = rig();
  h.set({ untilMs: NOW + HOUR });
  // As rekey() of session-transitions.js does it; that it calls this is in test/session-transitions.test.js.
  h.map.delete('a'); h.rec.priorIds = ['a']; h.map.set('n', h.rec);
  h.aside.rekey('a', 'n');
  assert.deepEqual([h.aside.ids(), Object.keys(h.saved), h.state('n')], [['n'], ['n'], 'aside']);
  h.handlers['take-session-back']('a');
  assert.deepEqual(h.aside.ids(), []);
});

test('sessions that ended a turn while the app was closed are given to the windows', () => {
  const h = rig();
  h.aside.noteReturned(['a']);
  assert.deepEqual(h.sent, [[1, 'session-returned', 'a']], 'to the window that shows it');
  h.map.set('b', { _openedAt: NOW });
  h.owners.clear();
  h.windows.length = 0;
  h.aside.noteReturned(['a', 'b']); // at a start: there is no window yet
  h.owners.set('b', 2);
  assert.deepEqual(h.handlers['returned-sessions'](), ['a'], 'one that no window shows goes to the first that asks');
  h.asks = 2;
  assert.deepEqual(h.handlers['returned-sessions'](), ['b']);
});

test('after a /resume the one the terminal has left is itself again, and one that is archived takes nothing from the one that went on', () => {
  // The terminal of 'a' is on 'b' now, and 'a' was set aside before that.
  const h = rig({ saved: { a: { untilMs: NOW + HOUR, atMs: NOW - HOUR } } });
  const goOn = (one) => { one.map.delete('a'); one.rec.priorIds = ['a']; one.map.set('b', one.rec); };
  goOn(h);
  h.set({ untilMs: null }, 'b');
  h.set({ untilMs: NOW + 2 * HOUR }, 'a');
  assert.deepEqual(['a', 'b'].map((id) => h.aside.of(id).untilMs), [NOW + 2 * HOUR, null]);
  h.handlers['take-session-back']('a');
  assert.deepEqual([h.aside.of('a'), h.state('b')], [null, 'aside']);
  h.aside.archived('a');
  assert.equal(h.state('b'), 'aside');
  h.aside.archived('b');
  assert.deepEqual([h.aside.of('b'), h.saved], [null, {}]);

  // Its time, while the other one asks something: that question is not its own.
  const late = rig({ saved: { a: { untilMs: NOW + HOUR, atMs: NOW - HOUR } } });
  goOn(late);
  late.owners = new Map([['b', 2]]);
  late.signals.noteNeedsYou(late.rec, 'b', 'Claude needs your permission');
  late.T += HOUR; late.aside.look();
  assert.deepEqual(late.sent, [[1, 'session-returned', 'a']]);
});

test('one that an older version of the app archived meanwhile is not set aside any more, and does not come back at its time', () => {
  const h = rig({ archived: ['a', 'late'], saved: { a: { untilMs: NOW + HOUR, atMs: NOW - HOUR }, late: { untilMs: NOW - 1, atMs: NOW - HOUR }, b: { untilMs: NOW + HOUR, atMs: NOW - HOUR } } });
  assert.deepEqual([h.aside.ids(), Object.keys(h.saved)], [['b'], ['b']]);
  assert.deepEqual(h.handlers['returned-sessions'](), []);
  h.T += HOUR; h.aside.look();
  assert.deepEqual(h.sent.filter(([, , id]) => id === 'a'), []);
});
