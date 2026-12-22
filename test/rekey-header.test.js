'use strict';
// A running session gets a new id (a fork, a /clear, a first id) while another
// session, or a task log, is on screen: the id in the header and the marked row
// of the sidebar belong to what is on screen. The two listeners are cut out of
// public/app.js (test-support/source-cut.js).

const test = require('node:test');
const assert = require('node:assert/strict');

const { cut, load } = require('../test-support/source-cut');

const APP = 'public/app.js';
const LISTENERS = {
  onSessionForked: cut(APP, 'window.api.onSessionForked(', 'window.api.onProcessExited('),
  onSessionDetected: cut(APP, 'window.api.onSessionDetected(', 'window.api.onSessionForked('),
};

/** Sessions A and B in one window, `active` on screen and its row marked. The listener is told B is now B2. */
function boot(name, active) {
  let listener = null;
  let reloaded = null;
  const rows = ['A', 'B2'].map((id) => {
    const set = new Set(id === active ? ['active'] : []);
    return { id, classList: { add: (c) => set.add(c), remove: (c) => set.delete(c), contains: (c) => set.has(c) } };
  });
  const marked = () => rows.filter((row) => row.classList.contains('active'));
  const sessions = new Map(['A', 'B'].map((id) => [id, { sessionId: id }]));
  const ctx = load(LISTENERS[name], {
    file: APP,
    globals: {
      window: { api: { [name]: (cb) => { listener = cb; }, renameSession: async () => ({}) } },
      openSessions: new Map([...sessions].map(([id, session]) => [id, { session }])),
      pendingSessions: new Map(),
      sessionMap: sessions,
      activeSessionId: active,
      setActiveSession: (id) => { ctx.activeSessionId = id; },
      rekeySessionMaps() {},
      terminalHeaderId: { textContent: active || 'the folder of the task log' },
      terminalHeaderName: { textContent: 'title of ' + active },
      document: {
        querySelector: (selector) => rows.find((row) => selector === `[data-session-id="${row.id}"]`) || null,
        querySelectorAll: () => marked(),
      },
      loadProjects: () => new Promise((resolve) => { reloaded = resolve; }),
      pollActiveSessions() {},
    },
  });
  return {
    ctx,
    move: () => listener('B', 'B2'),
    reload: async () => { reloaded(); await new Promise((resolve) => setImmediate(resolve)); },
    marked: () => marked().map((row) => row.id),
  };
}

for (const name of Object.keys(LISTENERS)) {
  test(`rekey-header: ${name} for a session in the background leaves the header and the marked row alone`, async () => {
    for (const active of ['A', null]) {
      const app = boot(name, active);
      const before = [app.ctx.terminalHeaderId.textContent, app.ctx.terminalHeaderName.textContent];
      app.move();
      await app.reload();
      assert.deepEqual([app.ctx.terminalHeaderId.textContent, app.ctx.terminalHeaderName.textContent], before);
      assert.deepEqual(app.marked(), active ? [active] : []);
      assert.equal(app.ctx.activeSessionId, active);
      assert.ok(app.ctx.openSessions.has('B2'), 'the session itself has moved');
    }
  });

  test(`rekey-header: ${name} for the session on screen moves the id and the mark`, async () => {
    const app = boot(name, 'B');
    app.move();
    assert.equal(app.ctx.terminalHeaderId.textContent, 'B2');
    await app.reload();
    assert.deepEqual(app.marked(), ['B2']);
  });

  test(`rekey-header: ${name}: another session shown while the lists are read again keeps its mark`, async () => {
    const app = boot(name, 'B');
    app.move();
    app.ctx.activeSessionId = 'A';
    app.ctx.document.querySelector('[data-session-id="A"]').classList.add('active');
    await app.reload();
    assert.deepEqual(app.marked(), ['A']);
  });
}
