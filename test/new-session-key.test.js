'use strict';
// Ctrl+Shift+T (public/new-session-key.js): where the new session starts.
const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');
const { WORKTREE_PATH } = require('../public/worktree-groups');

const TRACK = { id: 't1', cwd: '/work/dock', cli: 'claude' };
const PROJECT = { id: 'p1', name: 'Harbor', root: '/work/harbor', defaultCwd: '/work/pier', tracks: [TRACK] };

/** Presses the key with `view` on screen; what was started, or the note. */
async function press(view, session) {
  const got = { started: [], notes: [] };
  const ctx = load([cut('public/projects-view.js', '/** Project a session belongs to: explicit', '// Both trees must reference'), cut('public/projects-view.js', 'function launchTargetFor(', '/**\n * A stand-in "project" for the task runner'), cut('public/new-session-key.js', '/** What to start', null)].join('\n'), {
    file: 'public/new-session-key.js',
    globals: {
      WORKTREE_PATH,
      viewOnScreen: () => view,
      sessionMap: new Map(session ? [[session.sessionId, session]] : []),
      openSessions: new Map(),
      cachedProjectTreeAll: { projects: [PROJECT] },
      isPathInside: (inner, outer) => inner === outer || inner.startsWith(`${outer}/`),
      findTreeProject: (id) => (id === PROJECT.id ? PROJECT : null),
      launchInView: (launch) => launch(),
      openFirstSession: async (target, { runtime }) => { got.started.push([{ ...target }, runtime]); },
      showQuickSwitchNote: (text) => got.notes.push(text),
    },
  });
  await ctx.startSessionHere();
  return got;
}
const inView = (session) => press({ kind: 'session', id: 's1', sessionId: 's1' }, { sessionId: 's1', ...session });

test('a session of no project: the same folder, and for a worktree the folder it was made from', async () => {
  for (const [from, to] of [['/work/lamp', '/work/lamp'], ['/work/lamp/.claude/worktrees/calm-fox', '/work/lamp'],
    ['C:\\work\\lamp\\.claude\\worktrees\\a\\.claude\\worktrees\\b', 'C:\\work\\lamp']]) {
    assert.deepEqual((await inView({ projectPath: from })).started, [[{ projectPath: to }, null]]);
  }
});

test('a session of a project: that project, and its track', async () => {
  const at = (projectPath, trackId) => [[{ projectPath, projectId: 'p1', trackId, projectName: 'Harbor' }, 'claude']];
  assert.deepEqual((await inView({ projectPath: '/work/x', projectId: 'p1' })).started, at('/work/pier', null));
  assert.deepEqual((await inView({ projectPath: '/work/x', projectId: 'p1', trackId: 't1' })).started, at('/work/dock', 't1'));
  assert.deepEqual((await inView({ projectPath: '/work/x', projectId: 'p1', trackId: 'deleted' })).started, at('/work/pier', null));
  assert.deepEqual((await inView({ projectPath: '/work/x', projectId: 'deleted' })).started, [[{ projectPath: '/work/x' }, null]]);
  assert.deepEqual((await inView({ projectPath: '/work/harbor/docs' })).started, at('/work/pier', null), 'by its folder, as the app lists it');
  assert.deepEqual((await press({ kind: 'project', id: 'p1' })).started, at('/work/pier', null));
});

test('with no session in view nothing starts, and a line says so', async () => {
  for (const view of [null, { kind: 'settings', id: '' }, { kind: 'grid', id: null }]) {
    const { started, notes } = await press(view);
    assert.deepEqual(started, []);
    assert.equal(notes.length, 1);
  }
});
