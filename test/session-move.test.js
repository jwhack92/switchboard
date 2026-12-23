// The ordering contract for moving a live session between windows.
//
// Order is the whole correctness story here. If the source window's release is
// processed before the destination has claimed the session, close-terminal
// detaches a session the destination is displaying. So ownership must flip
// FIRST, and only then may either renderer be told anything.
//
// session-move.js takes its collaborators via init(), so this runs without an
// Electron app.

const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { cut, load } = require('../test-support/source-cut');
const { createSessionHandover } = require('../session-handover');
const { createFileWatchers } = require('../file-watch');

// The one thing session-move.js asks Electron for: the cursor and the screens.
const cursor = { x: 500, y: 300 };
require.cache[require.resolve('electron')] = { loaded: true, exports: {
  screen: {
    getCursorScreenPoint: () => ({ ...cursor }),
    getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }),
  },
} };
const sessionMove = require(path.join(__dirname, '..', 'session-move'));

/** A session record that has printed three pieces, for a snapshot that reaches to the second. */
const printed = (session) => ({ outputBuffer: ['a', 'b', 'c'], recentOutput: ['a', 'b', 'c'], recentSize: 3, outputMark: 3, ...session });
const SNAPSHOT = { text: 'BUF', mark: 2 };
// What the window it goes to is sent: BUF is the text up to the second piece, c the third, and so the number is 3.

function harness({ sessions = { s1: printed({ projectPath: '/proj' }) }, windows = [10, 20] } = {}) {
  const calls = [];
  const owners = new Map();
  // The real one. The pages of the windows that are there have loaded.
  const handover = createSessionHandover();
  for (const id of windows) handover.pageLoaded(id);

  const registry = {
    windowById: (id) => (windows.includes(id)
      ? { id, isMinimized: () => false, restore() {}, focus() { calls.push(['focus', id]); } }
      : null),
    setOwner: (sessionId, windowId) => {
      const prev = owners.get(sessionId);
      owners.set(sessionId, windowId);
      calls.push(['setOwner', sessionId, windowId]);
      return prev == null || prev === windowId ? null : prev;
    },
    sendTo: (windowId, channel, payload) => {
      calls.push(['sendTo', windowId, channel, payload]);
      return true;
    },
    ownerId: (sessionId) => owners.get(sessionId) ?? null,
    focusSession: (sessionId) => { calls.push(['focusSession', sessionId]); return true; },
    broadcast: (channel) => { calls.push(['broadcast', channel]); },
    windowAtPoint: () => null,
  };

  const created = [];
  const ghost = { visible: false };
  harness.ctx = {
    registry,
    dragProxy: { show() { ghost.visible = true; }, move() {}, setMode() {}, hide() { ghost.visible = false; }, destroy() {} },
    log: { info() {}, warn() {}, error() {} },
    createWindow: (opts) => {
      const id = 99;
      created.push(opts);
      windows.push(id);
      return { id, isMinimized: () => false, restore() {}, focus() {} };
    },
    getLiveSession: (id) => sessions[id] || null,
    handover,
  };
  sessionMove.init(harness.ctx);

  return { calls, owners, created, windows, ghost, handover, sessions, registry };
}

test('ownership flips BEFORE either renderer is told — the tear-off race', () => {
  const { calls } = harness();

  const res = sessionMove.moveSession({
    sessionId: 's1', targetWindowId: 20, snapshot: SNAPSHOT, sourceWindowId: 10,
  });
  assert.ok(res.ok, res.error);

  const kinds = calls.map(c => c[0]);
  const ownerAt = kinds.indexOf('setOwner');
  const firstSend = kinds.indexOf('sendTo');
  assert.ok(ownerAt >= 0, 'ownership must be assigned');
  assert.ok(firstSend > ownerAt,
    'no renderer may be messaged until the destination owns the session');
});

test('the destination is told to adopt and the source to release', () => {
  const { calls, handover, sessions } = harness();
  sessionMove.moveSession({
    sessionId: 's1', targetWindowId: 20, snapshot: SNAPSHOT, sourceWindowId: 10,
  });

  const adopt = calls.find(c => c[0] === 'sendTo' && c[2] === 'adopt-session');
  const release = calls.find(c => c[0] === 'sendTo' && c[2] === 'release-session');

  assert.ok(adopt, 'destination must receive adopt-session');
  assert.strictEqual(adopt[1], 20);
  assert.strictEqual(adopt[3].sessionId, 's1');
  assert.deepStrictEqual(handover.attach(sessions.s1), [['BUFc', 3]],
    'the snapshot must reach the destination when it opens the session, or history is lost');

  assert.ok(release, 'source must receive release-session');
  assert.strictEqual(release[1], 10);

  assert.ok(calls.indexOf(adopt) < calls.indexOf(release),
    'adopt is dispatched before release');
});

test('a session that prints on and is moved again at any moment: each piece comes once', () => {
  // The new page says with its own snapshot how far it got: up to the text it was sent, or some pieces more.
  for (const got of [0, 1, 2]) {
    const { handover, sessions: { s1 } } = harness();
    const move = (snapshot, from, to) => sessionMove.moveSession({ sessionId: 's1', targetWindowId: to, snapshot, sourceWindowId: from });
    move(SNAPSHOT, 10, 20);
    handover.note(s1, 'd'); // before the page has loaded
    const sent = handover.attach(s1);
    assert.deepStrictEqual(sent, [['BUFcd', 4]]);
    for (const piece of ['e', 'f']) sent.push([piece, handover.note(s1, piece)]);
    assert.deepStrictEqual(sent.slice(1), [['e', 5], ['f', 6]]);
    const read = sent.slice(0, 1 + got);
    move({ text: read.map(([text]) => text).join(''), mark: read.at(-1)[1] }, 20, 10);
    handover.note(s1, 'g');
    assert.deepStrictEqual(handover.attach(s1), [['BUFcdefg', 7]]);
  }
});

test('adopt carries the projectPath, which the destination may not know', () => {
  const { calls } = harness();
  sessionMove.moveSession({
    sessionId: 's1', targetWindowId: 20, snapshot: null, sourceWindowId: 10,
  });
  const adopt = calls.find(c => c[2] === 'adopt-session');
  assert.strictEqual(adopt[3].projectPath, '/proj');
});

test('adopt carries isPlainTerminal, captured while the session is still alive', () => {
  // If the session dies before the adopt is delivered, main can no longer say
  // what kind of session it was — activeSessions is gone by then. The
  // destination needs it to know whether relaunching means `claude` or a bare
  // shell, so it has to travel with the move rather than be looked up later.
  const { calls } = harness({ sessions: { s1: printed({ projectPath: '/proj', isPlainTerminal: true }) } });
  sessionMove.moveSession({
    sessionId: 's1', targetWindowId: 20, snapshot: null, sourceWindowId: 10,
  });
  const adopt = calls.find(c => c[2] === 'adopt-session');
  assert.strictEqual(adopt[3].isPlainTerminal, true);
});

test('a tear-off carries isPlainTerminal too, once the new page has loaded', () => {
  const { handover } = harness({ sessions: { s1: printed({ projectPath: '/proj', isPlainTerminal: true }) } });
  sessionMove.moveSession({
    sessionId: 's1', targetWindowId: null, snapshot: SNAPSHOT, sourceWindowId: 10,
  });
  assert.strictEqual(handover.pageLoaded(99)[0].isPlainTerminal, true);
});

test('a Claude session reports isPlainTerminal false, not undefined', () => {
  // The renderer treats the flag as a boolean; a missing value must read as
  // "not a plain terminal" rather than as absent metadata.
  const { calls } = harness();
  sessionMove.moveSession({
    sessionId: 's1', targetWindowId: 20, snapshot: null, sourceWindowId: 10,
  });
  const adopt = calls.find(c => c[2] === 'adopt-session');
  assert.strictEqual(adopt[3].isPlainTerminal, false);
});

test('dropping a session on the window it already lives in is a no-op', () => {
  const { calls } = harness();
  const res = sessionMove.moveSession({
    sessionId: 's1', targetWindowId: 10, snapshot: SNAPSHOT, sourceWindowId: 10,
  });
  assert.ok(!res.ok);
  assert.ok(res.noop);
  assert.deepStrictEqual(calls, [], 'nothing may be sent, and ownership must not churn');
});

test('a session that is not running cannot be moved', () => {
  const { calls } = harness({ sessions: {} });
  const res = sessionMove.moveSession({
    sessionId: 'ghost', targetWindowId: 20, snapshot: null, sourceWindowId: 10,
  });
  assert.ok(!res.ok);
  assert.match(res.error, /not running/);
  assert.deepStrictEqual(calls, []);
});

test('a target window that no longer exists becomes a tear-off, not a lost session', () => {
  const { calls, created, handover, sessions } = harness({ windows: [10] });
  const res = sessionMove.moveSession({
    sessionId: 's1', targetWindowId: 4242, snapshot: SNAPSHOT, sourceWindowId: 10,
  });
  assert.ok(res.ok, res.error);
  assert.ok(res.created, 'a closed target must fall back to a new window');
  assert.strictEqual(created.length, 1);
  assert.deepStrictEqual(handover.pageLoaded(99).map((m) => m.sessionId), ['s1']);
  assert.deepStrictEqual(handover.attach(sessions.s1), [['BUFc', 3]]);
  // Still ordered: own it, then release the source.
  const kinds = calls.map(c => c[0]);
  assert.ok(kinds.indexOf('setOwner') < kinds.indexOf('sendTo'));
});

test('tearing off tells the new window nothing before its page has loaded', () => {
  const { handover, sessions, calls } = harness();
  const res = sessionMove.moveSession({
    sessionId: 's1', targetWindowId: null, snapshot: SNAPSHOT, sourceWindowId: 10,
  });
  assert.ok(res.ok, res.error);
  assert.ok(res.created);
  assert.ok(!calls.some(c => c[2] === 'adopt-session'), 'a page that is loading has no listener');
  assert.deepStrictEqual(handover.pageLoaded(99), [{ sessionId: 's1', projectPath: '/proj', isPlainTerminal: false }]);
  assert.deepStrictEqual(handover.attach(sessions.s1), [['BUFc', 3]]);
  const release = calls.find(c => c[2] === 'release-session');
  assert.ok(release, 'the source still has to drop its view');
  assert.strictEqual(release[1], 10);
});

test('a drag from a THIRD window releases the window that was displaying it', () => {
  // The drag handle is on every row and canDrag needs only a live pty, so the
  // window a session is dragged FROM need not be the one showing it. If only
  // the source is released, the displaying window keeps a mounted xterm whose
  // input is silently dropped — a live-looking, frozen view.
  const { calls, owners } = harness({ windows: [10, 20, 30] });
  owners.set('s1', 20);                       // window 20 is displaying it
  sessionMove.moveSession({
    sessionId: 's1', targetWindowId: 30, snapshot: null, sourceWindowId: 10,
  });
  const released = calls.filter(c => c[2] === 'release-session').map(c => c[1]);
  assert.ok(released.includes(10), 'the source window is told to release');
  assert.ok(released.includes(20), 'the DISPLAYING window is told to release too');
  assert.ok(!released.includes(30), 'the new owner is never told to release');
});

test('a drag from the window that owns it releases that window only once', () => {
  const { calls, owners } = harness();
  owners.set('s1', 10);
  sessionMove.moveSession({
    sessionId: 's1', targetWindowId: 20, snapshot: null, sourceWindowId: 10,
  });
  const released = calls.filter(c => c[2] === 'release-session' && c[1] === 10);
  assert.strictEqual(released.length, 1, 'no duplicate release for the source');
});

test('a tear-off from a third window also releases the displaying window', () => {
  const { calls, owners } = harness({ windows: [10, 20] });
  owners.set('s1', 20);
  sessionMove.moveSession({
    sessionId: 's1', targetWindowId: null, snapshot: null, sourceWindowId: 10,
  });
  const released = calls.filter(c => c[2] === 'release-session').map(c => c[1]);
  assert.ok(released.includes(10) && released.includes(20));
});

test('a cancelled drag moves nothing', () => {
  harness();
  assert.strictEqual(sessionMove.isDragging(), false);
  const res = sessionMove.dragEnd();
  assert.ok(!res.ok, 'ending a drag that never started must not move anything');
});

test('a session dropped on the window that shows it stays as it is there', () => {
  // Dragged by its row in window 10, shown by window 20. Adopting it again would
  // trade that window's whole scrollback for main's short buffer.
  const { calls, owners, sessions } = harness();
  owners.set('s1', 20);
  sessions.s1.rendererAttached = true;
  const res = sessionMove.moveSession({ sessionId: 's1', targetWindowId: 20, snapshot: null, sourceWindowId: 10 });
  assert.ok(res.ok && res.noop);
  assert.deepStrictEqual(calls, [['focusSession', 's1']]);
  assert.strictEqual(sessions.s1.rendererAttached, true);
});

test('a window that can not be made: the session stays where it is and goes on printing there', () => {
  const { calls, owners, sessions } = harness();
  owners.set('s1', 10);
  sessions.s1.rendererAttached = true;
  for (const createWindow of [() => null, () => { throw new Error('no window'); }]) {
    let res = null;
    sessionMove.init({ ...harness.ctx, createWindow });
    try { res = sessionMove.moveSession({ sessionId: 's1', targetWindowId: null, snapshot: SNAPSHOT, sourceWindowId: 10 }); } catch {}
    assert.ok(!res || !res.ok);
  }
  assert.deepStrictEqual(calls, []);
  assert.strictEqual(owners.get('s1'), 10);
  assert.strictEqual(sessions.s1.rendererAttached, true);
});

test('the end of a drag answers where it was dropped, and moves nothing yet', (t) => {
  const h = dragging(t);
  h.registry.windowAtPoint = () => ({ id: 20 });
  t.mock.timers.tick(30);
  assert.deepStrictEqual(sessionMove.dragEnd(), { ok: true, targetWindowId: 20, point: { ...cursor } });
  assert.ok(!h.calls.some((c) => c[0] === 'setOwner'));
  assert.strictEqual(sessionMove.isDragging(), false);
  assert.strictEqual(h.ghost.visible, false);
});

test('dropped back on its own window: nothing to do', (t) => {
  const h = dragging(t);
  h.registry.windowAtPoint = () => ({ id: 10 });
  t.mock.timers.tick(30);
  assert.deepStrictEqual(sessionMove.dragEnd(), { ok: true, noop: true });
});

// --- The window a drag comes from goes away ---

test('the session gets a new id while the page takes the snapshot: it is moved all the same', async () => {
  const h = harness();
  const live = h.sessions.s1;
  delete h.sessions.s1;
  h.sessions.s2 = Object.assign(live, { realSessionId: 's2', priorIds: ['s1'] });
  h.owners.set('s2', 10);
  let move = null;
  load(cut('main.js', 'function resolveLiveSession(sessionId) {', 'registry.init({ log });')
    + cut('main.js', '// Move without dragging:', '// The drag gesture. HTML5'), { file: 'main.js', globals: {
    activeSessions: new Map(Object.entries(h.sessions)), sessionMove,
    registry: { windowIdOf: () => 10 },
    ipcMain: { handle: (_channel, fn) => { move = fn; } },
  } });
  const answer = await move({}, { sessionId: 's1', targetWindowId: 20, snapshot: SNAPSHOT });
  assert.strictEqual(answer.ok, true, answer.error);
  assert.strictEqual(h.owners.get('s2'), 20);
  assert.deepStrictEqual(h.calls.filter((c) => c[2] === 'release-session'), [['sendTo', 10, 'release-session', 's2']]);
  assert.deepStrictEqual(h.handover.attach(live), [['BUFc', 3]], 'with its snapshot');
});

/** A drag from window 10, with the poll timer in the test's hands. */
function dragging(t) {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const h = harness();
  t.after(() => sessionMove.dragCancel());
  sessionMove.dragStart({ sessionId: 's1', sourceWindowId: 10, label: 'One', subtitle: '' });
  assert.strictEqual(h.ghost.visible, true);
  h.calls.length = 0;
  return h;
}

test('the source window is closed during a drag: the next tick ends the drag and hides the ghost', (t) => {
  const h = dragging(t);
  h.windows.splice(h.windows.indexOf(10), 1);
  t.mock.timers.tick(30);
  assert.strictEqual(sessionMove.isDragging(), false);
  assert.strictEqual(h.ghost.visible, false);
  assert.deepStrictEqual(h.calls, [['broadcast', 'session-drag-hover']], 'the other windows drop their highlight');
  t.mock.timers.tick(300);
  assert.strictEqual(h.calls.length, 1, 'and the poll has stopped');
});

test('the page of the source window is gone: the drag ends; the page of another window does not matter', (t) => {
  const h = dragging(t);
  sessionMove.cancelFrom(20);
  assert.strictEqual(sessionMove.isDragging(), true);
  sessionMove.cancelFrom(10);
  assert.strictEqual(sessionMove.isDragging(), false);
  assert.strictEqual(h.ghost.visible, false);
  sessionMove.cancelFrom(10); // nothing in flight: nothing to do
});

test('main.js acts when the page of a window crashes or is replaced, not when a link click is refused', () => {
  const heard = {}, windowHeard = {};
  const from = [];
  const left = [];
  const shown = { rendererAttached: true };
  const closed = [];
  const watchers = createFileWatchers({ send() {}, watch: (file) => ({ on() {}, close: () => closed.push(file) }) });
  watchers.watch(__filename, 7); // a file the page shows
  load(cut('main.js', '// The page this window had is gone', "// Override window.open so xterm"), { file: 'main.js', globals: {
    win: { id: 7, webContents: { id: 70, on: (name, fn) => { heard[name] = fn; } }, on: (name, fn) => { windowHeard[name] = fn; } },
    sessionMove: { cancelFrom: (id) => from.push(id) },
    conversationSearch: { leave: (id) => left.push(id) },
    sessionHandover: createSessionHandover(),
    messageAll: { pageGone() {} }, pageTurns: { pageGone() {} },
    registry: { sessionsOwnedBy: (id) => (id === 7 ? ['s1'] : []) },
    activeSessions: new Map([['s1', shown]]),
    releaseFileWatchers: (id) => watchers.release(id),
  } });
  // did-start-navigation also comes for a navigation will-navigate then stops.
  assert.deepStrictEqual(Object.keys(heard).sort(), ['did-navigate', 'render-process-gone']);
  for (const fn of Object.values(heard)) fn({});
  assert.deepStrictEqual(from, [7, 7]);
  windowHeard.closed();
  assert.deepStrictEqual(left, [70, 70, 70], 'its searches end, also when the window is closed');
  assert.strictEqual(shown.rendererAttached, false, 'and holds the output of the sessions it showed');
  // The new page counts its own: the old count would keep the watch until the window closes.
  assert.deepStrictEqual(closed, [__filename], 'its files are watched no longer');
});
