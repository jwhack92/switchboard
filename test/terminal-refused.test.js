'use strict';
// The two launches of public/dialogs.js that open a terminal themselves, when
// main refuses to: the reason is on screen, and the row is not a running one.
// The two of public/app.js have the same test beside their others
// (continue-name.test.js, session-restore-runner.test.js).

const test = require('node:test');
const assert = require('node:assert/strict');

const { cut, load } = require('../test-support/source-cut');

const BLOCKS = [
  cut('public/dialogs.js', 'async function launchScheduleCreator(project) {', 'function showNewSessionPopover('),
  cut('public/dialogs.js', 'async function launchTerminalSession(project) {', '/**\n * Mount the shared session-config form'),
].join('\n');

function boot(reply) {
  const calls = [];
  const ctx = load(BLOCKS, { file: 'public/dialogs.js', globals: {
    crypto: { randomUUID: () => 't1' },
    pendingSessions: new Map(), sessionMap: new Map(), cachedProjects: [], cachedAllProjects: [],
    encodeProjectPath: String, resolveDefaultSessionOptions: async () => ({}), refreshSidebar() {},
    createTerminalEntry: () => (ctx.entry = { closed: false, terminal: { write: (text) => calls.push(text.trim()) } }),
    showSession: (id) => calls.push('show ' + id),
    pollActiveSessions: () => calls.push('poll'),
    window: { api: { openTerminal: async () => reply, createScheduleSession: async () => ({ sessionId: 't1', systemPrompt: '' }) } },
  } });
  return { ctx, calls };
}

for (const launch of ['launchTerminalSession', 'launchScheduleCreator']) {
  test(`${launch}: a terminal that cannot be opened is shown with the reason`, async () => {
    const refused = boot({ ok: false, error: 'folder is gone' });
    await refused.ctx[launch]({ projectPath: '/work/p' });
    assert.deepEqual(refused.calls, ['Error: folder is gone', 'show t1']);
    assert.equal(refused.ctx.entry.closed, true);
    assert.equal(refused.ctx.pendingSessions.get('t1').exited, true);

    const opened = boot({ ok: true });
    await opened.ctx[launch]({ projectPath: '/work/p' });
    assert.deepEqual(opened.calls, ['show t1', 'poll']);
    assert.ok(!opened.ctx.pendingSessions.get('t1').exited);
  });
}
