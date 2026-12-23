'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { useOwnDataDir, isOwnDataDir } = require('../worktree-data-dir');
const { buildPtyEnv } = require('../pty-env');
const { cut } = require('../test-support/source-cut');

/** An app folder whose .git is a file (a worktree), a folder (the main checkout) or absent (packaged). */
function appFolder(t, git) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-worktree-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const appDir = path.join(root, 'app-branch');
  fs.mkdirSync(appDir);
  if (git === 'file') fs.writeFileSync(path.join(appDir, '.git'), 'gitdir: elsewhere\n');
  if (git === 'folder') fs.mkdirSync(path.join(appDir, '.git'));
  return { root, appDir };
}

test('worktree data folder: a start from a git worktree gets a folder of its own', (t) => {
  const { root, appDir } = appFolder(t, 'file');
  const env = {};
  const dir = path.join(root, 'switchboard-worktrees', 'app-branch');
  assert.equal(useOwnDataDir({ appDir, env, tmpdir: root }), dir);
  assert.deepEqual(env, { SWITCHBOARD_DATA_DIR: dir });
});

test('worktree data folder: two worktrees of the same name in different places do not share one, and each finds its own again', (t) => {
  const { root, appDir } = appFolder(t, 'file');
  const other = path.join(root, 'elsewhere', 'app-branch');
  fs.mkdirSync(other, { recursive: true });
  fs.writeFileSync(path.join(other, '.git'), 'gitdir: elsewhere\n');
  // One from before there was a note: it goes on with its data.
  fs.mkdirSync(path.join(root, 'switchboard-worktrees', 'app-branch'), { recursive: true });
  const ask = (dir) => useOwnDataDir({ appDir: dir, env: {}, tmpdir: root });
  const [first, second] = [ask(appDir), ask(other)];
  assert.equal(first, path.join(root, 'switchboard-worktrees', 'app-branch'));
  assert.notEqual(second, first);
  assert.ok(isOwnDataDir(second, { tmpdir: root }));
  assert.deepEqual([ask(appDir), ask(other)], [first, second]);
});

test('worktree data folder: the main checkout and a packaged app keep the real folder', (t) => {
  for (const git of ['folder', 'none']) {
    const { root, appDir } = appFolder(t, git);
    const env = {};
    assert.equal(useOwnDataDir({ appDir, env, tmpdir: root }), null, git);
    assert.deepEqual(env, {}, git);
  }
});

test('worktree data folder: a folder that is named is used as it is', (t) => {
  const { root, appDir } = appFolder(t, 'file');
  const env = { SWITCHBOARD_DATA_DIR: 'D:\\mine' };
  assert.equal(useOwnDataDir({ appDir, env, tmpdir: root }), null);
  assert.deepEqual(env, { SWITCHBOARD_DATA_DIR: 'D:\\mine' });
});

test('worktree data folder: main.js decides it before anything reads the variable', () => {
  const main = cut('main.js', "const { app, BrowserWindow");
  const decides = main.indexOf("require('./worktree-data-dir')");
  assert.ok(decides > 0);
  assert.ok(decides < main.indexOf('process.env.SWITCHBOARD_DATA_DIR'), 'before the profile folder is set');
  assert.ok(decides < main.indexOf("require('./db')"), 'before the database is opened');
  assert.ok(decides < main.indexOf("require('./projects')"));
});

test('worktree data folder: what runs in a terminal does not get it, or a copy started there would share it; a named one is passed on', (t) => {
  const { appDir } = appFolder(t, 'file');
  const env = { HOME: '/home/u' };
  const dir = useOwnDataDir({ appDir, env });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  assert.ok(dir);
  assert.equal('SWITCHBOARD_DATA_DIR' in buildPtyEnv(env, 'linux'), false);
  assert.equal(buildPtyEnv({ ...env, SWITCHBOARD_DATA_DIR: '/mine' }, 'linux').SWITCHBOARD_DATA_DIR, '/mine');
});
