'use strict';
// Claude Code names a project's transcript folder after its path, with every
// character that is not a-z, A-Z or 0-9 turned into "-". Two projects can so
// share one folder; each session still belongs to the one it ran in.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { encodeProjectPath, belongsToFolder } = require('../encode-project-path');
const { projectPathPicker, folderHasProject } = require('../folder-projects');
const { deriveProjectPath } = require('../derive-project-path');
const { projectsFolder } = require('../test-support/projects-folder');
const { cut, load } = require('../test-support/source-cut');

const win = process.platform === 'win32';
const ROOT = win ? 'C:\\w\\' : '/w/';
const seed = (cwd) => ({ type: 'project-seed', cwd });
const more = { type: 'assistant', message: { content: 'more' } };
// The names of both pairs come out the same: a space and a dash, two words in another script.
const PAIRS = [['x y', 'x-y'], ['\u9879\u76ee', '\u6587\u6863']].map((names) => names.map((n) => ROOT + n));

for (const [a, b] of PAIRS) {
  const folder = encodeProjectPath(a);
  const both = { [a]: ['in-a'], [b]: ['in-b'] };
  /** `first` is the session whose transcript comes first in the folder: the folder's own path was read out of that one. */
  const start = (t) => {
    const p = projectsFolder(t);
    p.session(folder, 'in-a', a);
    p.session(folder, 'in-b', b);
    return p;
  };

  test(`${a} and ${b}: two projects, each session in its own, also after it writes on`, (t) => {
    assert.equal(encodeProjectPath(b), folder);
    const p = start(t);
    assert.deepEqual(p.list(), both);
    // One small transcript, read again from its start, and one that is resumed at its end.
    p.append(folder, 'in-b', { type: 'assistant', message: { content: 'long '.repeat(2000) } });
    assert.deepEqual(p.list(), both);
    p.append(folder, 'in-b', more);
    assert.deepEqual(p.list(), both);
    assert.equal(p.db.getCachedSession('in-b').messageCount, 4);
  });

  test(`${a} and ${b}: the first scan of all folders keeps them apart as well`, async (t) => {
    const p = start(t);
    p.append(folder, 'seed', seed(b));
    await p.scan();
    assert.deepEqual(p.list(), both);
  });

  test(`${a} and ${b}: a project without sessions is listed next to the one that has some`, async (t) => {
    const p = projectsFolder(t);
    p.session(folder, 'in-a', a);
    p.append(folder, 'zz-seed', seed(b));
    assert.deepEqual(p.list(), { [a]: ['in-a'], [b]: [] });
    // Hidden, it is not; and the other one stays.
    p.db.settings.global = { hiddenProjects: [b] };
    assert.deepEqual(p.list(), { [a]: ['in-a'] });
    p.db.settings.global = null;
    // The same after the scan of all folders.
    const q = projectsFolder(t);
    q.session(folder, 'in-a', a);
    q.append(folder, 'zz-seed', seed(b));
    await q.scan();
    assert.deepEqual(q.list(), { [a]: ['in-a'], [b]: [] });
  });

  test(`${a} and ${b}: archiving the last session of one hides that one only`, (t) => {
    const p = start(t);
    p.append(folder, 'seed-b', seed(b));
    p.db.meta.set('in-b', { sessionId: 'in-b', archived: 1 });
    assert.deepEqual(p.list(), { [a]: ['in-a'] });
    assert.deepEqual(p.list({ archived: true }), both);
  });
}

test('a later change of directory does not move a session', (t) => {
  const [a, b] = PAIRS[0];
  const p = projectsFolder(t);
  p.session(encodeProjectPath(a), 's1', a);
  p.append(encodeProjectPath(a), 's1', { ...more, cwd: b }, { ...more, cwd: ROOT + 'elsewhere' });
  assert.deepEqual(p.list(), { [a]: ['s1'] });
});

test('a session whose transcript was moved to another folder belongs to the directory of that folder', (t) => {
  // A fork in a worktree opens with messages of the main checkout; a session that enters one takes its transcript along.
  const main = ROOT + 'app';
  const worktree = [ROOT + 'app', '.claude', 'worktrees', 'fix-1'].join(win ? '\\' : '/');
  const p = projectsFolder(t);
  p.session(encodeProjectPath(main), 's1', main, 'padding '.repeat(800));
  assert.deepEqual(p.list(), { [main]: ['s1'] });

  fs.mkdirSync(path.join(p.root, encodeProjectPath(worktree)));
  fs.renameSync(p.file(encodeProjectPath(main), 's1'), p.file(encodeProjectPath(worktree), 's1'));
  p.append(encodeProjectPath(worktree), 's1', { ...more, cwd: worktree });
  p.cache.refreshFolder(encodeProjectPath(worktree));
  assert.equal(p.db.getCachedSession('s1').projectPath, worktree);
});

test('a folder whose name fits none of its transcripts keeps one path for all of them, as before', (t) => {
  const p = projectsFolder(t);
  p.session('renamed-by-hand', 's1', ROOT + 'one');
  p.session('renamed-by-hand', 's2', ROOT + 'two');
  assert.deepEqual(p.list(), { [ROOT + 'one']: ['s1', 's2'] });
});

test('on Windows two spellings of one directory stay one project', { skip: !win }, (t) => {
  const p = projectsFolder(t);
  p.session('C--w-app', 's1', 'C:\\w\\app');
  p.session('C--w-app', 's2', 'c:\\W\\app');
  p.append('C--w-app', 'seed', seed('c:\\w\\App'));
  assert.deepEqual(p.list(), { 'C:\\w\\app': ['s1', 's2'] });
  // Also when the one that wrote first is not read again, and when the folder is asked for in another case.
  p.session('C--w-app', 's2', 'c:\\W\\app');
  p.cache.refreshFolder('c--w-app');
  assert.deepEqual(p.list(), { 'C:\\w\\app': ['s1', 's2'] });
  assert.deepEqual([...p.db.folders.keys()], ['C--w-app']);
});

test('projectPathPicker and belongsToFolder', () => {
  assert.equal(belongsToFolder('C:\\w\\my_app', 'C--w-my-app', 'linux'), true);
  assert.equal(belongsToFolder('c:\\w\\my_app', 'C--w-my-app', 'linux'), false);
  assert.equal(belongsToFolder('c:\\w\\my_app', 'C--w-my-app', 'win32'), true);
  assert.equal(belongsToFolder(null, 'C--w-my-app', 'win32'), false);

  const pick = projectPathPicker('C--w-my-app', 'C:\\w\\my_app', ['c:\\w\\my-app', null], 'win32');
  assert.equal(pick('C:\\W\\my-app'), 'c:\\w\\my-app', 'the spelling that is known already');
  assert.equal(pick('C:/w/my_app'), 'C:\\w\\my_app');
  assert.equal(pick('C:\\w\\my.app'), 'C:\\w\\my.app');
  assert.equal(pick('c:\\w\\MY.app'), 'C:\\w\\my.app', 'and one that was new a moment ago');
  assert.equal(pick('D:\\other'), 'C:\\w\\my_app', 'not of this folder');
  assert.equal(pick(null), 'C:\\w\\my_app');
  assert.equal(projectPathPicker('-w-a-b', '/w/a-b', [], 'linux')('/w/a b'), '/w/a b');
});

test('folderHasProject: a transcript or a seed of exactly that directory', (t) => {
  const [a, b] = PAIRS[0];
  const p = projectsFolder(t);
  p.session(encodeProjectPath(a), 's1', a);
  const dir = path.join(p.root, encodeProjectPath(a));
  assert.equal(folderHasProject(dir, (cwd) => cwd === a), true);
  assert.equal(folderHasProject(dir, (cwd) => cwd === b), false);
  assert.equal(folderHasProject(path.join(p.root, 'missing'), () => true), false);
  assert.equal(deriveProjectPath(dir), a);
});

test('while all folders are scanned in the worker, none is read on the main thread', async (t) => {
  // The cache is empty then, so every transcript would be read from its start.
  const p = projectsFolder(t);
  const [a] = PAIRS[0];
  p.session(encodeProjectPath(a), 's1', a);
  const scanned = p.scan();
  p.cache.refreshFolder(encodeProjectPath(a));
  p.cache.reconcileCacheFromFilesystem();
  assert.equal(p.db.rows.size, 0);
  await scanned;
  assert.deepEqual(p.list(), { [a]: ['s1'] });
  // What was written during the scan is picked up by the next look at the folders.
  p.append(encodeProjectPath(a), 's1', more);
  p.list();
  assert.equal(p.db.getCachedSession('s1').messageCount, 3);
});

test('sidebar: such projects get element ids of their own, or the buttons of one would act on the other', () => {
  const { folderId } = load(cut('public/sidebar.js', 'function folderId(projectPath) {', 'function buildSlugGroup(slug, sessions) {'), { file: 'public/sidebar.js' });
  const paths = [...PAIRS.flat(), ROOT + 'x_y', ROOT + 'x.y', ROOT + 'x_20_y', ROOT + 'x20y'];
  const ids = paths.map(folderId);
  assert.equal(new Set(ids).size, paths.length);
  for (const id of ids) assert.match(id, /^project-[a-zA-Z0-9_-]+$/);
});
