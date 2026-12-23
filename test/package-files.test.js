'use strict';
// The installed app has only the files that "build.files" in package.json names.
// Everything else runs from the source folder, where nothing is ever missing: the
// price table and the window's icon were not in the installed app, and nobody saw it.
// No build here: test-support/package-files.js reads what the app asks for, and
// applies the patterns as electron-builder does.
//
// It fails on a new file? Then name the file in "build.files", or below with the reason.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { ROOT } = require('../test-support/source-cut');
const { packaged, unpacked, usedFiles, readScript, readPage } = require('../test-support/package-files');

const readJson = (name) => JSON.parse(fs.readFileSync(path.join(ROOT, name), 'utf8'));
const { build } = readJson('package.json');
const lock = readJson('package-lock.json');
const isPackaged = packaged({ build, lock });

// Asked for, but not there in the source either. The code looks first and goes on without.
const NOWHERE = {
  'public/pptx-preview.html': 'project-files.js asks whether it is there',
  // better-sqlite3 looks there when none of its ready-made files fits (lib/binding.js).
  'node_modules/better-sqlite3/build/Debug/better_sqlite3.node': 'only where it was compiled',
  'node_modules/better-sqlite3/build/Release/better_sqlite3.node': 'only where it was compiled',
};
// Only for the development.
const NOT_FOR_USERS = {
  'electron-reloader': 'loaded with SWITCHBOARD_HOT_RELOAD=1, in a try',
  'public/codemirror-setup.js': 'the source of codemirror-bundle.js, which is there',
  'public/icon.png': 'no page shows it',
};
const DEVELOPMENT = /^(?:test|test-support|scripts|docs|build|\.github|\.claude)\/|^(?:\.git\w+|LICENSE|README\.md|CLAUDE\.md|package-lock\.json)$/;
// Paths that are only known when the app runs, and what they can be.
const READ_BY_HAND = {
  'page-bundles.js': [], // esbuild, and only when it runs from source
  'main.js': ['public/index.html', 'public/window-down.html'], // show(page) of a window that crashed
  'taskbar.js': [...Array(9).keys()].map((i) => `public/taskbar-count/${i + 1}.png`).concat('public/taskbar-count/9plus.png'),
  'pty-spawn.js': ['node_modules/node-pty/lib/utils.js'],
  'workers/pty-connect.js': ['node_modules/node-pty/lib/utils.js'],
  'workers/console-pids.js': ['node_modules/node-pty/lib/utils.js'],
  'workers/pty-close.js': [], // a copy of conpty.node in the user's data folder (pty-natives.js)
};
const START = ['main.js', 'preload.js', 'package.json', ...Object.values(READ_BY_HAND).flat()];
const { used, unclear } = usedFiles(START, Object.keys(NOT_FOR_USERS));

test('package: every file that main, its modules and the pages load is in it', () => {
  assert.ok(used.size > 300, `only ${used.size} files were found`);
  const missing = [...used].filter(([file]) => !(file in NOWHERE) && !isPackaged(file));
  assert.deepEqual(missing.map(([file, by]) => `${file}, named by ${by}`), []);
  for (const file of Object.keys(NOWHERE)) {
    assert.ok(used.has(file), `${file} is not asked for any more: take it off the list`);
    assert.ok(!fs.existsSync(path.join(ROOT, file)), `${file} exists now: it has to be in the package, take it off the list`);
  }
});

test('package: a file that is loaded is also there', () => {
  // Made by "npm run bundle:codemirror" before every build.
  const absent = [...used].filter(([file]) => !(file in NOWHERE) && file !== 'public/codemirror-bundle.js' && !fs.existsSync(path.join(ROOT, file)));
  assert.deepEqual(absent.map(([file, by]) => `${file}, named by ${by}`), []);
});

test('package: a path that is put together while the app runs is on the list', () => {
  assert.deepEqual([...new Set(unclear.map((place) => place.replace(/:\d+$/, '')))].sort(), Object.keys(READ_BY_HAND).sort(), unclear.join(', '));
});

test('package: every file of the repository is in it or left out on purpose', () => {
  // With the ones git does not know yet: they are the new ones.
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: ROOT, encoding: 'utf8' }).split('\0')
    .filter((file) => file && fs.existsSync(path.join(ROOT, file)) && !DEVELOPMENT.test(file));
  assert.ok(files.length > 150);
  assert.deepEqual(files.filter((file) => isPackaged(file) === file in NOT_FOR_USERS), []);
  assert.ok(isPackaged('build/icon.png'), 'the icon of the windows');
  for (const one of ['win32-x64', 'darwin-arm64', 'darwin-x64', 'linux-x64', 'linux-arm64']) {
    const file = `node_modules/better-sqlite3/prebuilds/${one}.node`; // the name is put together while the app runs
    assert.ok(fs.existsSync(path.join(ROOT, file)) && isPackaged(file) && unpacked(build)(file), file);
  }
});

test('package: nothing of the development is in it', () => {
  for (const file of ['test/package-files.test.js', 'scripts/smoke/run.js', '.claude/commands/release.md', '.env', 'README.md', 'build/icon.ico',
    'node_modules/acorn/dist/acorn.js', 'node_modules/@xterm/xterm/lib/xterm.js.map', 'node_modules/better-sqlite3/deps/sqlite3/sqlite3.c']) {
    assert.equal(isPackaged(file), false, file);
  }
});

test('package: no platform has a file list of its own', () => {
  // electron-builder makes a second list of it. One that only leaves out ("!...") then
  // means "everything but that": the tests and .env files went into the package.
  for (const platform of ['win', 'mac', 'linux']) assert.equal(build[platform].files, undefined, platform);
});

test('package: programs and native modules are real files, for each system', () => {
  // The system cannot load or start what is inside app.asar.
  const outside = unpacked(build);
  assert.equal(outside('main.js'), false);
  const pty = 'node_modules/node-pty';
  const prebuilt = fs.readdirSync(path.join(ROOT, pty, 'prebuilds'), { recursive: true })
    .map((file) => `${pty}/prebuilds/${file.split(path.sep).join('/')}`).filter((file) => /(\.node|\.exe|\.dll|spawn-helper)$/.test(file));
  assert.ok(prebuilt.some((file) => file.includes('win32-x64/conpty.node')));
  assert.ok(prebuilt.some((file) => file.includes('darwin-arm64/spawn-helper')));
  for (const file of [...prebuilt, `${pty}/build/Release/pty.node`, `${pty}/build/Release/spawn-helper`, `${pty}/lib/worker/conoutSocketWorker.js`,
    'node_modules/better-sqlite3/build/Release/better_sqlite3.node']) {
    assert.ok(isPackaged(file), `${file} is not in the package`);
    assert.ok(outside(file), `${file} is inside app.asar`);
  }
});

test('package-files: a script says what it loads', () => {
  const { requires, paths } = readScript(`
    const a = require('./a'); try { require('b'); } catch { require('c'); }
    const d = require(name); require.resolve('e/lib');
    new Worker(path.join(__dirname, 'workers', 'f.js')); fs.readFileSync(__dirname + '/g.json'); path.join(__dirname, 'public', page);
    require(path.join(__dirname, 'h')); path.join(home, 'i');`);
  assert.deepEqual(requires.map((r) => [r.name, r.tried]), [['./a', false], ['b', true], ['c', false], [null, false], ['e/lib', false]]);
  assert.deepEqual(paths.map((p) => p.parts), [['workers', 'f.js'], ['/g.json'], ['public', null], ['h']]);
});

test('package-files: a page and a style say what they load', () => {
  assert.deepEqual(readPage('x.html', '<!-- <script src="old.js"></script> --><link rel="stylesheet" href="a.css"><script defer src=\'b.js?1\'></script><img alt="" src="data:x"><script src="https://x/y.js"></script>'), ['a.css', 'b.js']);
  assert.deepEqual(readPage('x.css', '/* url(old.png) */ a { background: url("c.png") center } b { mask: url(data:x) } @import "d.css";'), ['c.png', 'd.css']);
});
