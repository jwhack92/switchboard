'use strict';
// The project handlers of main.js on a share that does not answer: a look at it stops every window and
// terminal for half a minute, so each of them asks first and answers with a message.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { cut, load } = require('../test-support/source-cut');
const { createFolderAccess } = require('../folder-access');

const SHARE = '\\\\server\\share\\work';
const LOCAL = 'C:\\work';
const ROOTS = { silent: SHARE, local: LOCAL };

/** main.js from guarded() to the harnesses, with the real folder-access.js and a projects.js that only notes its calls. */
function boot() {
  const handlers = new Map();
  const called = [];
  const note = (name, answer = { ok: true }) => (...args) => { called.push([name, ...args]); return answer; };
  load(cut('main.js', 'function guarded(fn) {', '// --- IPC: harnesses ---'), {
    file: 'main.js',
    globals: {
      ipcMain: { handle: (channel, fn) => handlers.set(channel, fn), on() {} },
      folderAccess: createFolderAccess({
        platform: 'win32', home: 'C:\\', later: () => () => {},
        behind: async () => { throw Object.assign(new Error('UNKNOWN'), { code: 'UNKNOWN' }); },
      }),
      projects: new Proxy({ scheduleFolder: (id) => ROOTS[id] }, { get: (own, name) => own[name] || note(name) }),
      dbModule: { getProject: (id) => (ROOTS[id] ? { id, root: ROOTS[id] } : null), getTrack: () => null, setSessionAssignment() {} },
      manageProjectEntry: note('manageProjectEntry', {}), fileWatchers: { without() {} },
      activeSessions: new Map(), registry: { allWindows: () => [] }, shell: {}, dialog: {}, path, process,
      log: { error() {} }, mainFaults: { report() {} },
    },
  });
  return { called, ask: (channel, ...args) => { called.length = 0; return handlers.get(channel)({}, ...args); } };
}

for (const [channel, ...rest] of [
  ['get-project-plan'], ['read-project-side-file', 'CLAUDE.md'], ['list-recent-project-files'],
  ['set-plan-item', 'plan', 1, true, 'key'], ['append-plan-item', 'todos', 'text'], ['edit-plan-item', 'plan', 1, 'text', 'key'],
  ['adopt-plan', 'plan.md', {}], ['create-project-file', 'todos.md'], ['add-project-files', ['C:\\a.txt']],
  ['save-project-brief', '# brief', {}], ['resolve-schedule-launch'],
]) {
  test(`${channel}: a project folder that does not answer is not looked into`, async () => {
    const { ask, called } = boot();
    assert.deepEqual({ ...await ask(channel, 'silent', ...rest) }, { error: '\\\\server\\share cannot be reached. Check the network and try again.' });
    assert.deepEqual(called, []);
    assert.deepEqual({ ...await ask(channel, 'local', ...rest) }, { ok: true });
    assert.deepEqual(called[0].slice(1, 2 + rest.length), ['local', ...rest]);
  });
}

for (const [channel, ...args] of [
  ['update-project', 'local', { defaultCwd: SHARE }], ['create-track', 'local', { name: 'T', cwd: SHARE }], ['update-track', 't1', { cwd: SHARE }],
  ['create-schedule', { name: 'S', cwd: SHARE }], ['list-env-files', SHARE], ['add-project-files', 'local', [SHARE + '\\a.txt']],
  ['manage-project-entry', SHARE, 'a.txt', 'reveal'],
]) {
  test(`${channel}: nor is a folder or file that the page names`, async () => {
    const { ask, called } = boot();
    assert.match((await ask(channel, ...args)).error, /cannot be reached/);
    assert.deepEqual(called, []);
  });
}

test('what needs no look at the folder still works: a project on such a share can be renamed, closed and removed', async () => {
  const { ask, called } = boot();
  for (const [channel, ...args] of [['update-project', 'silent', { name: 'N' }], ['delete-project', 'silent'], ['create-track', 'silent', { name: 'T' }], ['update-track', 't1', { status: 'done' }]]) {
    assert.equal((await ask(channel, ...args)).ok, true, channel);
    assert.equal(called.length, 1);
  }
});

test('tasks of a worktree: the folder of its repository, whose tasks it has, must answer too', async () => {
  const handlers = new Map();
  const looked = [];
  const silent = (p) => String(p).startsWith(SHARE);
  load(cut('main.js', '// A share that does not answer is left out.', "ipcMain.handle('stop-task'"), {
    file: 'main.js',
    globals: {
      ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
      folderAccess: {
        reachable: async (paths) => paths.filter((p) => !silent(p)), whatIsWrong: () => null,
        mustAnswer: async (...paths) => { if (paths.some(silent)) throw new Error('cannot be reached'); },
      },
      projects: { worktreeParentFor: (p) => (p === 'C:\\tree' ? SHARE : null) },
      taskManager: {
        listTasksForProjects: (paths) => { looked.push(...paths); return Object.fromEntries(paths.map((p) => [p, { tasks: ['t'] }])); },
        startTask: (p) => { looked.push(p); return { ok: true }; }, restartTask() {}, getRun() {},
      },
    },
  });
  assert.deepEqual(Object.keys(await handlers.get('list-tasks-for-projects')({}, ['C:\\tree', LOCAL, SHARE])), [LOCAL]);
  assert.equal((await handlers.get('list-project-tasks')({}, 'C:\\tree')).hasTaskFile, false);
  assert.match((await handlers.get('start-task')({}, 'C:\\tree', 'build')).refused, /cannot be reached/);
  assert.deepEqual(looked, [LOCAL]);
  assert.equal((await handlers.get('start-task')({}, LOCAL, 'build')).ok, true);
});
