'use strict';
// pty-natives.js: a file per terminal, kept from one start of the app to the next.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createNativePool } = require('../pty-natives');

function setUp(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pty-natives-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const s = { source: path.join(root, 'conpty.node'), dir: path.join(root, 'data', 'copies'), warnings: [] };
  fs.writeFileSync(s.source, 'version 1');
  s.pool = (options) => createNativePool({
    source: s.source, dir: s.dir, load: (file) => ({ loaded: fs.readFileSync(file, 'utf8') }), log: { warn: (text) => s.warnings.push(text) }, ...options,
  });
  return s;
}

test('each terminal has a file of its own, and one that was given back is used again', (t) => {
  const s = setUp(t);
  const pool = s.pool();
  const [a, b] = [pool.take(), pool.take()];
  assert.deepEqual([a, b].map((copy) => path.basename(copy.file)), ['conpty-1.node', 'conpty-2.node']);
  assert.notEqual(a.native, b.native);
  assert.equal(a.native.loaded, 'version 1');
  pool.give(a);
  assert.equal(pool.take(), a);
  assert.equal(path.basename(pool.take().file), 'conpty-3.node');
});

test('the next start of the app takes the files as they are, and replaces those of another version', (t) => {
  const s = setUp(t);
  const { file } = s.pool().take();
  const old = new Date(2020, 1, 1);
  fs.utimesSync(file, old, old);
  s.pool().take();
  assert.equal(fs.statSync(file).mtimeMs, old.getTime(), 'not written again');
  fs.writeFileSync(s.source, 'version 2');
  assert.equal(s.pool().take().native.loaded, 'version 2');
});

test('files written ahead are used as they are; those of another version are written anew, right ones and loaded ones are left alone', (t) => {
  const s = setUp(t);
  const loaded = [];
  s.pool({ ahead: 3, load: (file) => loaded.push(file) }).writeAhead();
  const files = () => fs.readdirSync(s.dir);
  assert.deepEqual(files(), ['conpty-1.node', 'conpty-2.node', 'conpty-3.node']);
  assert.deepEqual(loaded, [], 'loaded only for a terminal');
  const old = new Date(2020, 1, 1);
  const written = () => files().map((name) => fs.statSync(path.join(s.dir, name)).mtimeMs !== old.getTime());
  const age = () => { for (const name of files()) fs.utimesSync(path.join(s.dir, name), old, old); };
  age();
  s.pool({ ahead: 3 }).writeAhead();
  assert.deepEqual(written(), [false, false, false]);
  fs.writeFileSync(s.source, 'version 1.1');
  const pool = s.pool({ ahead: 3 });
  assert.equal(pool.take().native.loaded, 'version 1.1');
  age();
  pool.writeAhead();
  assert.deepEqual(written(), [false, true, true]);
  // Another version of the same size is seen when the file is taken.
  fs.writeFileSync(s.source, 'version 1.2');
  s.pool({ ahead: 3 }).writeAhead();
  assert.equal(s.pool().take().native.loaded, 'version 1.2');
});

test('no place to write ahead: nothing is said and nothing thrown, the first terminal says it', (t) => {
  const s = setUp(t);
  s.pool({ dir: path.join(s.source, 'copies') }).writeAhead();
  assert.deepEqual(s.warnings, []);
});

test('no copy to be had: null, and one warning; later ones are tried again', (t) => {
  const s = setUp(t);
  let blocked = true;
  const pool = s.pool({ load: () => { if (blocked) throw new Error('blocked by a policy'); return {}; } });
  assert.deepEqual([pool.take(), pool.take()], [null, null]);
  assert.equal(s.warnings.length, 1);
  assert.match(s.warnings[0], /blocked by a policy/);
  blocked = false;
  assert.equal(path.basename(pool.take().file), 'conpty-1.node');
});
