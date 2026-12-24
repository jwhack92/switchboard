'use strict';
// A window closes: the other windows stop showing its sessions as open in
// another window. The two halves, main.js and public/app.js, are cut out of
// the source (test-support/source-cut.js) and run against fakes.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load, peek } = require('../test-support/source-cut');

test('main: closing a window tells the others of each session it showed, then of the windows', () => {
  const sent = [];
  let closed;
  const released = [];
  const gone = [];
  const kept = [];
  let left = 1;
  let small = 'there';
  load(cut('main.js', "win.on('closed', () => {", "registry.broadcast('windows-changed', registry.describeWindows());\n  return win;"), {
    file: 'main.js',
    globals: {
      win: { id: 2, on: (_event, fn) => { closed = fn; } },
      releaseFileWatchers() {}, messageAll: { pageGone() {} }, pageTurns: { pageGone() {} },
      endedUnheard: { windowGone() {} },
      sessionHandover: { windowGone: (id, sessions) => { gone.push(id); assert.deepEqual([...sessions], ['A', 'B'], 'nobody shows them now'); } },
      activeSessions: new Map([['a', 'A'], ['b', 'B']]),
      startSizes: { windowGone() {} }, sessionRestore: { windowGone: (id) => { gone.push(id); }, activeIn: () => 'b' },
      windowReturn: { closed: (id, record) => { kept.push([id, { ...record, sessions: [...record.sessions] }]); }, last: () => 2 },
      lastPlace: { x: 5 }, process: { platform: 'win32' }, answerBox: { destroy() { small = 'gone'; } },
      registry: {
        releaseWindow: (id) => { released.push(id); return ['a', 'b']; },
        broadcast: (channel, payload) => { sent.push([channel, typeof payload === 'object' ? { ...payload } : payload]); },
        describeWindows: () => ({}), windowCount: () => left,
      },
    },
  });
  closed();
  assert.deepEqual(released, [2]);
  assert.deepEqual(gone, [2, 2], 'no move to this window is waited for, and what it showed is forgotten');
  assert.deepEqual(sent, [
    ['session-owner-changed', { sessionId: 'a', windowId: null }],
    ['session-owner-changed', { sessionId: 'b', windowId: null }],
    ['windows-changed', {}],
    ['closed-window', 2],
  ]);
  assert.deepEqual(kept, [[2, { sessions: ['a', 'b'], activeSessionId: 'b', bounds: { x: 5 } }]], 'for opening it again');
  assert.equal(small, 'there', 'another window stays, and the small one for answers with it');
  left = 0;
  closed();
  assert.equal(small, 'gone', 'hidden, it would keep the app alive');
});

test('page: the sidebar is drawn again, once, when sessions come to or leave another window, and not for this one', () => {
  const draws = [];
  const timers = new Map();
  let ids = 0;
  let owner;
  const page = load(
    cut('public/app.js', 'let myWindowId = null;', '// Bridge functions for settings-panel.js')
    + cut('public/app.js', 'window.api.onSessionOwnerChanged(', 'window.api.onWindowsChanged('), {
      file: 'public/app.js',
      globals: {
        window: { api: { onSessionOwnerChanged: (fn) => { owner = fn; } } },
        setTimeout: (fn) => { timers.set(++ids, fn); return ids; },
        clearTimeout: (id) => { timers.delete(id); },
        projectsLoadedOnce: true, openSessions: new Map(), listReleasedSession() {}, updateRunningIndicators() {}, checkSessionsSoon() {}, clearNotifications() {}, sessionRestore: { check() {} },
        refreshSidebar: (how) => { draws.push({ ...how }); },
      },
    });
  peek(page, 'myWindowId = 1');
  const elsewhere = page.window._isOwnedElsewhere;
  const pass = () => { for (const [id, fn] of [...timers]) { timers.delete(id); fn(); } return draws.splice(0).length; };

  owner({ sessionId: 'a', windowId: 2 });
  owner({ sessionId: 'b', windowId: 2 });
  assert.equal(elsewhere('a'), true);
  assert.equal(draws.length, 0);
  assert.equal(pass(), 1, 'one draw for both');

  owner({ sessionId: 'a', windowId: null });
  owner({ sessionId: 'b', windowId: null });
  assert.equal(elsewhere('a'), false);
  assert.equal(elsewhere('b'), false);
  // The project page is only patched, so nothing being typed there is lost.
  for (const fn of timers.values()) fn();
  assert.deepEqual(draws.splice(0), [{ reason: 'sessions' }]);
  timers.clear();

  owner({ sessionId: 'a', windowId: 1 });
  owner({ sessionId: 'a', windowId: null });
  assert.equal(pass(), 0, 'its own sessions carry no mark');

  page.projectsLoadedOnce = false;
  owner({ sessionId: 'a', windowId: 2 });
  assert.equal(pass(), 0, 'before the first load there is only an empty list to draw');
});

test('page: a session without a row whose window closed gets one; one that ended, is shown or is known does not', async () => {
  const meta = { sessionId: 'new', projectPath: '/p', isPlainTerminal: false, exited: false, ownerWindowId: null };
  const run = async (answer, known = []) => {
    let loads = 0;
    const sessionMap = new Map(known.map((id) => [id, {}]));
    const pendingSessions = new Map();
    const page = load(cut('public/released-sessions.js', 'async function listReleasedSession(', null), {
      file: 'public/released-sessions.js',
      globals: {
        sessionMap, pendingSessions, encodeProjectPath: (p) => 'folder of ' + p, loadProjects: () => { loads++; },
        window: { api: { getSessionMeta: async () => answer } },
      },
    });
    await page.listReleasedSession('new');
    return { loads, rows: [...pendingSessions.values()].map((p) => [p.session.sessionId, p.projectPath, p.folder]) };
  };
  assert.deepEqual(await run(meta), { loads: 1, rows: [['new', '/p', 'folder of /p']] });
  assert.deepEqual(await run({ ...meta, isPlainTerminal: true }), { loads: 1, rows: [] }, 'main lists it');
  const nothing = { loads: 0, rows: [] };
  assert.deepEqual(await run(null), nothing);
  assert.deepEqual(await run({ ...meta, exited: true }), nothing);
  assert.deepEqual(await run({ ...meta, ownerWindowId: 3 }), nothing);
  assert.deepEqual(await run(meta, ['new']), nothing);
});

test('a page that loads gives a row to every session that was let go before', async () => {
  const pendingSessions = new Map();
  const owners = { free: null, known: null, taken: 3 };
  const page = load(cut('public/released-sessions.js', 'async function listReleasedSession(', null), {
    file: 'public/released-sessions.js',
    globals: {
      sessionMap: new Map([['known', {}]]), pendingSessions, encodeProjectPath: (p) => p, loadProjects() {},
      window: { api: {
        getActiveSessions: async () => Object.keys(owners),
        getSessionMeta: async (sessionId) => ({ sessionId, projectPath: '/p', isPlainTerminal: false, exited: false, ownerWindowId: owners[sessionId] }),
      } },
    },
  });
  await page.listReleasedSessions();
  assert.deepEqual([...pendingSessions.keys()], ['free']);
  assert.match(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'public', 'app.js'), 'utf8'), /if \(!projectsLoadedOnce && [^\n]*listReleasedSessions\(\);\n  projectsLoadedOnce = true;/);
});
