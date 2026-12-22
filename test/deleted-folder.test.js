'use strict';
// A project's folder under ~/.claude/projects is deleted: its sessions leave
// the list and the search, also when the app was closed at the time.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { projectsFolder } = require('../test-support/projects-folder');

function twoProjects(t) {
  const p = projectsFolder(t);
  p.session('w-gone', 's1', '/w/gone');
  p.session('w-stays', 's2', '/w/stays');
  assert.deepEqual(p.list(), { '/w/gone': ['s1'], '/w/stays': ['s2'] });
  p.db.setName('s1', 'Named');
  return p;
}
const remove = (p, folder) => fs.rmSync(path.join(p.root, folder), { recursive: true, maxRetries: 10, retryDelay: 200 });

test('a folder deleted while the app was closed is gone from the list and from search', (t) => {
  const p = twoProjects(t);
  remove(p, 'w-gone');
  assert.deepEqual(p.list(), { '/w/stays': ['s2'] });
  assert.deepEqual([...p.db.search.keys()], ['s2']);
  assert.deepEqual([...p.db.folders.keys()], ['w-stays']);
  assert.equal(p.db.getMeta('s1').name, 'Named', 'the name is there if the folder comes back');
});

test('a folder that was already gone when it was indexed again leaves no search entries', (t) => {
  const p = twoProjects(t);
  remove(p, 'w-gone');
  p.cache.refreshFolder('w-gone');
  assert.deepEqual([...p.db.search.keys()], ['s2']);
});

test('while the projects folder itself cannot be read, nothing is forgotten', (t) => {
  const p = twoProjects(t);
  t.mock.method(console, 'error', () => {});
  fs.renameSync(p.root, p.root + '-away');
  try {
    p.list();
    assert.equal(p.db.rows.size, 2);
    assert.equal(p.db.search.size, 2);
  } finally { fs.renameSync(p.root + '-away', p.root); }
});

test('a report about a folder while the whole projects folder is away forgets nothing', (t) => {
  const p = twoProjects(t);
  for (const folder of ['w-gone', 'w-stays']) p.cache.refreshFolder(folder);
  fs.renameSync(p.root, p.root + '-away');
  try {
    assert.equal(p.cache.refreshFolder('w-gone', ['s1']), false);
    assert.equal(p.cache.refreshFolder('w-stays'), false);
    assert.equal(p.db.rows.size, 2);
    assert.equal(p.db.search.size, 2);
  } finally { fs.renameSync(p.root + '-away', p.root); }
  assert.deepEqual(p.list(), { '/w/gone': ['s1'], '/w/stays': ['s2'] });
});

test('on Windows a folder whose name changed only in case is the same folder', { skip: process.platform !== 'win32' }, (t) => {
  const p = twoProjects(t);
  fs.renameSync(path.join(p.root, 'w-gone'), path.join(p.root, 'W-Gone'));
  p.list();
  assert.ok(p.db.rows.has('s1'));
  assert.ok(p.db.search.has('s1'));
});

test('a folder that is a link stays in the list while the link is there', (t) => {
  const p = twoProjects(t);
  const [link, target] = [path.join(p.root, 'w-gone'), p.root + '-elsewhere'];
  t.after(() => { for (const dir of [target, target + '-out']) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  fs.renameSync(link, target);
  fs.symlinkSync(target, link, 'junction');
  p.cache.refreshFolder('w-gone');
  p.list();
  assert.ok(p.db.rows.has('s1'));
  fs.renameSync(target, target + '-out');   // the drive it points to is not there now
  p.list();
  assert.ok(p.db.rows.has('s1'));
  fs.unlinkSync(link);
  p.list();
  assert.ok(!p.db.folders.has('w-gone'));
});

/** Whether this disk takes two spellings of a name for one: Windows, and macOS as it comes. */
const ignoresCase = (dir) => {
  fs.mkdirSync(path.join(dir, 'case-probe'));
  try { return fs.existsSync(path.join(dir, 'CASE-PROBE')); } finally { fs.rmdirSync(path.join(dir, 'case-probe')); }
};

test('macOS: a project added again in other capitals keeps its sessions', (t) => {
  const p = projectsFolder(t);
  if (!ignoresCase(p.root)) return t.skip('this disk tells capitals apart');
  const { platform } = process;
  t.after(() => Object.defineProperty(process, 'platform', { value: platform }));
  Object.defineProperty(process, 'platform', { value: 'darwin' });
  p.session('-w-App', 's1', '/w/App');
  p.list();
  p.cache.refreshFolder('-w-app');   // add-project, with the path as it was typed
  assert.deepEqual(p.list(), { '/w/App': ['s1'] });
  assert.deepEqual([...p.db.folders.keys()], ['-w-App'], 'and is not kept under two names');
  p.append('-w-App', 's1', { type: 'assistant', message: { content: 'more' } });
  assert.deepEqual(p.list(), { '/w/App': ['s1'] });
});

test('db.js: forgetting a folder takes its search entries with it, as the projects watcher needs', (t) => {
  // main.js calls this one function when a folder is deleted while the app runs.
  const { spawnSync } = require('child_process');
  const dataDir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'sb-deleted-folder-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  // better-sqlite3 is built for Electron, so db.js runs there, as in db-schema-reconcile.test.js.
  const run = spawnSync(require('electron'), ['-e', `
    const db = require('./db');
    for (const [id, folder] of [['s1', 'w-gone'], ['s2', 'w-stays']]) {
      db.upsertCachedSessions([{ sessionId: id, folder, projectPath: '/' + folder, summary: 'x' }]);
      db.upsertSearchEntries([{ id, type: 'session', folder, title: 'findable', body: '' }]);
    }
    db.deleteCachedFolder('w-gone');
    console.log(JSON.stringify([db.getAllCached().map(r => r.sessionId), db.searchByType('session', ['findable'])]));
  `], { cwd: path.join(__dirname, '..'), env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', SWITCHBOARD_DATA_DIR: dataDir }, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout.trim().split('\n').pop()), [['s2'], ['s2']]);
});
