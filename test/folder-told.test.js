'use strict';
// What one window changes in a folder, the others read again: folder-told.js in main,
// public/folder-told.js in the page. With the real app: scripts/smoke/two-windows.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createFolderTold } = require('../folder-told');
const { concerns } = require('../public/folder-told');

const told = () => {
  const sent = [];
  const registry = { allWindows: () => [{ id: 1 }, { id: 2 }, { id: 3 }], windowIdOf: (event) => { if (!event) throw new Error('gone'); return event.win; }, sendTo: (id, channel, place) => sent.push([id, channel, place]) };
  return { sent, ...createFolderTold({ registry }) };
};

test('every other window is told once it is done; none when it failed; all when the window that did it is gone', async () => {
  const h = told();
  const commit = h.after(async (_event, _id, _folder, answer) => answer, { wide: true });
  assert.deepEqual(await commit({ win: 2 }, 'p', '/w/a', { ok: true }), { ok: true });
  assert.deepEqual(h.sent, [1, 3].map((id) => [id, 'folder-changed-elsewhere', { path: '/w/a', wide: true }]));
  h.sent.length = 0;
  assert.deepEqual(await commit({ win: 2 }, 'p', '/w/a', { error: 'no' }), { error: 'no' });
  assert.deepEqual(h.sent, []);
  await commit(null, 'p', '/w/a', { ok: true });
  assert.deepEqual(h.sent.map(([id]) => id), [1, 2, 3]);
  h.sent.length = 0;
  await h.after(async () => ({ ok: true }), { placeOf: (file) => file })({ win: 1 }, '/w/a/x.txt');
  assert.deepEqual(h.sent.map(([id, , place]) => [id, place.path]), [[2, '/w/a/x.txt'], [3, '/w/a/x.txt']]);
});

const inside = (child, root) => child === root || child.startsWith(root + '/');
test('a change concerns a folder that it is in, and one that is in it; on Windows in any spelling', () => {
  assert.equal(concerns('/w/a/x.txt', '/w/a', inside), true);
  assert.equal(concerns('/w', '/w/a/', inside), true);
  assert.equal(concerns('/w/ab', '/w/a', inside), false);
  assert.equal(concerns('/W/a', '/w/a', inside), false);
  assert.equal(concerns('c:/Work/a', 'C:\\work\\A\\', inside), true);
  assert.equal(concerns('\\\\Server\\s\\a.txt', '//server/s', inside), true);
});

/** The page with a project whose folder is C:\\w\\boat. */
function page({ tab = 'git', view = 'changes', shown = true } = {}) {
  const h = { read: [], timers: [], listen: {} };
  const project = { id: 'p', root: 'C:\\w\\notes', folders: [{ path: 'C:\\w\\boat\\src' }] };
  const document = { hidden: false, addEventListener: (type, fn) => { h.listen[type] = fn; }, getElementById: () => null };
  const window = { api: { onFolderChangedElsewhere: (fn) => { h.tell = fn; } } };
  const list = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/folder-told.js'), 'utf8'), {
    window, document, setTimeout: (fn) => h.timers.push(fn), activeTab: 'projects', projectViewer: { style: { display: shown ? 'flex' : 'none' }, querySelector: () => list },
    selectedProject: () => project, projectTab: () => tab, projectGitView: () => view, isPathInside: inside,
    gitTabState: () => ({ repositories: [{ path: 'C:\\w\\boat\\src', root: 'C:/w/boat' }] }), rememberFocus: () => () => {},
    readGitChangesAgain: () => h.read.push('changes'), GitWorktrees: { changed: () => h.read.push('worktrees') },
    sessionWorkOpen: { load: () => h.read.push('work') },
    filesState: () => ({ cache: new Map() }), renderFileTree: () => h.read.push('files'),
  });
  h.run = () => { for (const fn of h.timers.splice(0)) fn(); return h.read.splice(0); };
  h.document = document;
  return h;
}

test('the page reads what is on screen, once for several changes, and nothing of another folder', () => {
  const git = page();
  git.tell({ path: 'c:\\w\\boat\\hull.txt', wide: false });
  git.tell({ path: 'c:\\w\\boat\\mast.txt', wide: false });
  assert.deepEqual(git.run(), ['work', 'changes'], 'a file of the repository, beside the folder that is attached');
  git.tell({ path: 'C:\\w\\other', wide: false });
  assert.deepEqual(git.run(), ['work']);
  git.tell({ path: 'C:\\w\\other', wide: true });
  assert.deepEqual(git.run(), ['work', 'changes'], 'it can be a worktree of the same repository');
  for (const [options, expected] of [[{ view: 'worktrees' }, ['work', 'worktrees']], [{ view: 'history' }, ['work']], [{ tab: 'files' }, ['work']], [{ shown: false }, ['work']]]) {
    const h = page(options);
    h.tell({ path: 'C:\\w\\boat', wide: true });
    assert.deepEqual(h.run(), expected, JSON.stringify(options));
  }
  const files = page({ tab: 'files' });
  files.tell({ path: 'C:\\w\\notes\\a.txt', wide: false });
  assert.deepEqual(files.run(), ['work', 'files']);
});

test('a hidden window reads nothing until it is seen, and then once', () => {
  const h = page();
  h.document.hidden = true;
  h.tell({ path: 'C:\\w\\boat', wide: false });
  assert.deepEqual([h.timers.length, h.run()], [0, []]);
  h.document.hidden = false;
  h.listen.visibilitychange();
  assert.deepEqual(h.run(), ['work', 'changes']);
  h.listen.visibilitychange();
  assert.deepEqual(h.run(), []);
});

test('main tells of what changes a folder, and not of what only looks', async () => {
  const handlers = {}, sent = [];
  const ipcMain = { handle: (name, fn) => { handlers[name] = fn; } };
  const log = { warn() {}, error() {} };
  const event = { sender: { id: 1 } };
  const projects = { attachedFolder: (_id, folder) => ({ path: folder }), ...require('../test-support/held-checkout') };
  const toldOf = (_event, place, how) => sent.push([place, how?.wide === true]);
  const all = new Proxy({}, { get: () => async () => ({}) });
  require('../git-worktrees-ipc').registerGitWorktreesIpc({ ipcMain, log, projects, allFolders: () => [], projectName: String, allSessions: () => [], liveSessions: () => [], elsewhereIds: () => [], create: () => all, told: toldOf });
  for (const action of ['list', 'plan', 'details']) await handlers['git-worktrees'](event, action, 'p', '/w/a');
  assert.deepEqual(sent, []);
  for (const action of ['add', 'prune', 'remove']) assert.equal((await handlers['git-worktrees'](event, action, 'p', '/w/a')).ok, true);
  assert.deepEqual(sent.splice(0), Array(3).fill(['/w/a', true]));
  require('../git-land-ipc').registerGitLandIpc({ ipcMain, log, projects, sessionFolders: () => ['/w/b'], create: () => all, createBehind: () => all, told: toldOf });
  for (const action of ['merges', 'behind']) await handlers['git-land'](event, action, { folder: '/w/b' });
  assert.deepEqual(sent, []);
  await handlers['git-land'](event, 'merge', { folder: '/w/b' });
  await handlers['git-land'](event, 'undo', { projectId: 'p', folderPath: '/w/a' });
  await handlers['git-land'](event, 'fetch', { folder: '/w/b' });
  assert.deepEqual(sent, [['/w/b', true], ['/w/a', true], ['/w/b', true]]);
});
