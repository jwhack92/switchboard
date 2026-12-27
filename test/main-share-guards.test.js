'use strict';
// The project handlers of main.js on a share that does not answer: a look at it stops every window and
// terminal for half a minute, so each of them asks first and answers with a message.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { cut, load } = require('../test-support/source-cut');
const { createFolderTold } = require('../folder-told');
const { createFolderAccess, RETRY_MS } = require('../folder-access');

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
    modules: { './shared-read': require('../shared-read') },
    globals: {
      ipcMain: { handle: (channel, fn) => handlers.set(channel, fn), on() {} },
      folderAccess: createFolderAccess({
        platform: 'win32', home: 'C:\\', later: () => () => {},
        behind: async () => { throw Object.assign(new Error('UNKNOWN'), { code: 'UNKNOWN' }); },
      }),
      projects: new Proxy({ scheduleFolder: (id) => ROOTS[id] }, { get: (own, name) => own[name] || note(name) }),
      dbModule: { getProject: (id) => (ROOTS[id] ? { id, root: ROOTS[id] } : null), getTrack: () => null, setSessionAssignment() {} },
      activeSessions: new Map(), registry: { allWindows: () => [] }, shell: {}, dialog: {}, path, process,
      log: { error() {} }, mainFaults: { report() {} },
      folderTold: createFolderTold({ registry: { allWindows: () => [] } }),
    },
    modules: { './shared-read': require('../shared-read') },
  });
  return { called, ask: (channel, ...args) => { called.length = 0; return handlers.get(channel)({}, ...args); } };
}

for (const [channel, ...rest] of [
  ['get-project-plan'], ['read-project-side-file', 'CLAUDE.md'], ['list-recent-project-files'],
  ['set-plan-item', 'plan', 1, true, 'key'], ['append-plan-item', 'todos', 'text'], ['edit-plan-item', 'plan', 1, 'text', 'key'],
  ['create-project-file', 'todos.md'], ['add-project-files', ['C:\\a.txt']],
  ['save-project-brief', '# brief', {}],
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
]) {
  test(`${channel}: nor is a folder or file that the page names`, async () => {
    const { ask, called } = boot();
    assert.match((await ask(channel, ...args)).error, /cannot be reached/);
    assert.deepEqual(called, []);
  });
}

test('manage-project-entry: a folder that does not answer is not looked into either', async () => {
  let ask;
  require('../file-by-hand').registerFilesByHand({
    ipcMain: { handle: (_channel, fn) => { ask = fn; } }, shell: { showItemInFolder: () => assert.fail('nothing is shown') }, log: { error() {} },
    mustAnswer: async (folder) => { throw new Error(`${folder} cannot be reached`); },
  });
  assert.deepEqual(await ask({}, SHARE, 'a.txt', 'reveal'), { ok: false, error: `${SHARE} cannot be reached`, code: undefined });
});

test('what needs no look at the folder still works: a project on such a share can be renamed, closed and removed', async () => {
  const { ask, called } = boot();
  for (const [channel, ...args] of [['update-project', 'silent', { name: 'N' }], ['delete-project', 'silent'], ['create-track', 'silent', { name: 'T' }], ['update-track', 't1', { status: 'done' }]]) {
    assert.equal((await ask(channel, ...args)).ok, true, channel);
    assert.equal(called.length, 1);
  }
});

test('an open project page is built again only when a share had been silent, or the user was told that it does not answer', async () => {
  const shares = { '\\\\server\\share\\': 'UNKNOWN' };
  let clock = 0;
  const folderAccess = createFolderAccess({
    platform: 'win32', home: 'C:\\', now: () => clock, later: () => () => {},
    behind: async (root) => {
      const says = await shares[root];
      if (says === 'UNKNOWN') throw Object.assign(new Error(says), { code: says });
      return says;
    },
  });
  const reasons = [];
  load(cut('main.js', 'folderAccess.onAnswer((', '// --- Projects (a piece of work'), { file: 'main.js', globals: { folderAccess, notifyRendererProjectsChanged: (reason = 'project') => reasons.push(reason) } });
  const said = async (ask) => {
    reasons.length = 0;
    clock += RETRY_MS;
    await ask();
    await new Promise(setImmediate);
    return reasons.join();
  };
  assert.equal(await said(() => folderAccess.answers(SHARE)), '');
  shares['\\\\server\\share\\'] = '\\\\server\\share\\';
  assert.equal(await said(() => folderAccess.mayLook(SHARE)), 'project', 'it had been silent');
  // The lists come by now and then, and the share answers each time.
  assert.equal(await said(() => folderAccess.mayLook(SHARE)), 'sessions');
  let late;
  const slow = () => { shares['\\\\server\\share\\'] = new Promise((resolve) => { late = () => resolve('\\\\server\\share\\'); }); };
  slow();
  assert.equal(await said(async () => { assert.deepEqual(await folderAccess.reachable([SHARE], 5), []); late(); }), 'sessions', 'too late for a list');
  slow();
  assert.equal(await said(async () => { assert.equal(await folderAccess.answers(SHARE, 5), false); folderAccess.mayLook(SHARE); late(); }), 'project', 'too late for a click');
});

test('tasks of a worktree: the folder of its repository, whose tasks it has, must answer too', async () => {
  const handlers = new Map();
  const looked = [];
  const silent = (p) => String(p).startsWith(SHARE);
  load(cut('main.js', '// A share that does not answer is left out.', "ipcMain.handle('stop-task'"), {
    file: 'main.js',
    modules: { './shared-read': require('../shared-read') },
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

test('a share that goes away while a folder is listed ends the list with the reason, not after a wait for every file', async () => {
  let left = 4;   // questions it still answers
  const looked = [];
  const names = Array.from({ length: 50 }, (_, i) => `f${i}`);
  const stat = { isDirectory: () => false, isFile: () => true, isSymbolicLink: () => false, size: 1 };
  const context = load(cut('main.js', 'const MAX_BROWSER_ENTRIES = 2000;', "ipcMain.handle('list-project-directory'"), {
    file: 'main.js',
    globals: {
      path, Intl,
      fs: { promises: {
        lstat: async (p) => { looked.push(p); return p === '/share/p' ? { ...stat, isDirectory: () => true } : stat; },
        readdir: async () => names.map((name) => ({ ...stat, name })),
      } },
      folderAccess: { mustAnswer: async () => { if (!left--) throw new Error('share cannot be reached'); } },
      resolveProjectEntry: () => ({ root: '/share/p', resolved: '/share/p' }), isViewableFile: () => true,
    },
  });
  await assert.rejects(context.listProjectDirectoryAsync('/share/p', ''), /cannot be reached/);
  assert.equal(looked.length, 4, 'the folder and three files');
});

test('a folder listing says when each entry changed, what is a link and which long text the viewer can show the end of', async (t) => {
  const { isViewableFile, isLongText, resolveProjectEntry, MAX_PREVIEW_BYTES } = require('../project-files');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'listing-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const at = (name) => path.join(root, name);
  fs.mkdirSync(at('docs'));
  fs.symlinkSync(at('docs'), at('link'), 'junction');
  fs.writeFileSync(at('a.txt'), 'words');
  fs.utimesSync(at('a.txt'), 1000, 1000);
  fs.writeFileSync(at('b.exe'), Buffer.from([77, 90, 0, 0]));
  fs.writeFileSync(at('long.log'), Buffer.alloc(MAX_PREVIEW_BYTES + 1, 'words\n'));
  const context = load(cut('main.js', 'const MAX_BROWSER_ENTRIES = 2000;', "ipcMain.handle('list-project-directory'"), {
    file: 'main.js', globals: { path, Intl, fs, folderAccess: { mustAnswer: async () => {} }, resolveProjectEntry, isViewableFile, isLongText },
  });
  const { entries } = await context.listProjectDirectoryAsync(root, '');
  const of = (name) => entries.find((entry) => entry.name === name);
  assert.equal(of('a.txt').mtimeMs, 1000000);
  assert.deepEqual([of('link').type, of('link').isLink, of('docs').isLink], ['other', true, undefined]);
  assert.deepEqual(['a.txt', 'b.exe', 'long.log'].map((name) => [of(name).viewable, !!of(name).isLong]), [[true, false], [false, false], [false, true]]);
  await assert.rejects(context.listProjectDirectoryAsync(root, 'a.txt'), { code: 'NOT_A_FOLDER' });
});
