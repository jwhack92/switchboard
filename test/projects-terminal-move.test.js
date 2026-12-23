'use strict';
// Moving, filing away or archiving a session in the Projects tab ends in a
// refresh of the list. Three of these paths called functions no script defines,
// so they stopped with a ReferenceError before the refresh.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');

const FILE = 'public/projects-view.js';

function boot(block, more = {}) {
  const calls = [];
  const note = (name, answer) => (...args) => { calls.push([name, ...args]); return answer; };
  const context = load(block, {
    file: FILE,
    globals: {
      window: { api: {
        setSessionAssignment: async (...args) => note('assign', { ok: true })(...args),
        archiveSession: async (id, value) => note('archive')(id, value),
      } },
      loadProjects: note('loadProjects'),
      ...more,
    },
  });
  return { context, calls };
}

test('projects: moving a raw terminal session to a track files it there and refreshes the list', async () => {
  const session = { sessionId: 't1', type: 'terminal', projectId: 'p1', trackId: null };
  const project = { id: 'p1', name: 'App', tracks: [{ id: 'tr1', name: 'Build', status: 'active' }] };
  const said = [];
  const { context, calls } = boot(cut(FILE, 'function sessionMoveItems(session) {', 'function sessionMenuItems(session, position) {'), {
    projectForSession: () => ({ project }), cachedProjectTreeAll: { projects: [project] }, PICONS: { x: () => '' }, sessionTitle: () => 'Terminal', whereName: () => 'App, Build', noteSessionMoved: (session, was, to) => said.push([session.trackId, was, to]),
  });
  // A hint beside it took the room of the name. No dots: it asks nothing, for it has Undo.
  assert.equal(context.sessionMoveItems(session).find((item) => item.label === 'Remove from App').hint, undefined);
  await context.sessionMoveItems(session).find((item) => item.label === 'Build').onClick();
  assert.deepEqual(calls, [['assign', 't1', 'p1', 'tr1'], ['loadProjects']]);
  assert.equal(session.trackId, 'tr1');
  assert.deepEqual(JSON.parse(JSON.stringify(said)), [['tr1', { projectId: 'p1', trackId: null }, 'App, Build']], 'with Undo to where it was');
});

test('projects: the line after a move says where to, and never a track it is not in', () => {
  const { context } = boot(cut(FILE, 'function whereName(projectId, trackId) {', '/** Where a session can be moved'), {
    cachedProjectTreeAll: { projects: [{ id: 'p1', name: 'App', tracks: [{ id: 'tr1', name: 'Build' }] }] },
  });
  assert.deepEqual([['p1', 'tr1'], ['p1', null], ['p1', 'made just now'], [null, null]].map((at) => context.whereName(...at)), ['App, Build', 'App, General', 'App', '']);
});

test('projects: archiving a session from the Projects tab marks it and refreshes the list', async () => {
  const session = { sessionId: 's1', archived: 0 };
  const { context, calls } = boot(cut(FILE, 'async function toggleArchiveSession(session) {', '/** The J row:'), { activePtyIds: new Set(), activeSessionId: null, noteArchived: () => {} });
  await context.toggleArchiveSession(session);
  assert.deepEqual(calls, [['archive', 's1', 1], ['loadProjects']]);
  assert.equal(session.archived, 1);
});
