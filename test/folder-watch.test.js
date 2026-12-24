'use strict';
// folder-watch.js: the watch on a folder that is deleted ends, and says so once. Real folders and
// the real fs.watch where the operating system is what matters; a fake one for the others.

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createFolderWatch, watchFolder } = require('../folder-watch');

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (check) => { for (const end = Date.now() + 10_000; !check() && Date.now() < end;) await wait(20); return check(); };
// Not at one go: in Electron the parent can only go once the watch has let go of the folder.
const remove = (dir) => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
// macOS says nothing of the watched folder itself (libuv leaves it out).
const isTold = process.platform !== 'darwin';

function folder(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-folder-watch-')));
  t.after(() => remove(root));
  const dir = path.join(root, 'parent', 'watched');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a');
  return dir;
}

/** What the operating system says, and what comes through. */
function listen(t, dir, options) {
  const h = { raw: 0, heard: [], errors: [], closed: 0 };
  const watch = createFolderWatch({
    watch: (name, given, listener) => fs.watch(name, given, (...event) => { h.raw += 1; listener(...event); }),
  });
  h.watcher = watch(dir, options, (type, name) => h.heard.push(String(name)));
  h.watcher.on('error', (err) => h.errors.push(err));
  h.watcher.on('close', () => { h.closed += 1; });
  t.after(() => h.watcher.close());
  return h;
}

for (const recursive of [false, true]) {
  for (const [what, top] of [['it', (dir) => dir], ['its parent', (dir) => path.dirname(dir)]]) {
    test(`a real folder: ${what} is deleted${recursive ? ', watched with all below it' : ''}`, async (t) => {
      const dir = folder(t);
      const h = listen(t, dir, { recursive });
      await wait(100);
      await remove(top(dir));
      if (isTold) assert.ok(await until(() => h.errors.length), 'it is told that the folder is gone');
      await wait(100);
      const { raw } = h;
      assert.ok(raw < 50, `${raw} calls`);
      await wait(500);
      if (!isTold) return;
      assert.equal(h.raw, raw, 'the system says nothing more');
      assert.equal(h.closed, 1, 'the watch is closed');
      assert.equal(h.errors.length, 1);
      assert.equal(h.errors[0].isFolderGone, true);
      assert.ok(!h.heard.some((name) => path.isAbsolute(name)), 'no event names the folder itself');
      // Nothing holds the name any more.
      fs.mkdirSync(dir, { recursive: true });
      const again = listen(t, dir, { recursive });
      await wait(100);
      fs.writeFileSync(path.join(dir, 'b.txt'), 'b');
      assert.ok(await until(() => again.heard.includes('b.txt')), 'the new folder can be watched');
      assert.deepEqual(again.errors, []);
    });
  }
}

test('a real folder with a file of its own name: the file is no sign that the folder is gone', async (t) => {
  const dir = folder(t);
  const h = listen(t, dir, {});
  await wait(100);
  const file = path.join(dir, path.basename(dir));
  fs.writeFileSync(file, 'x');
  fs.rmSync(file);
  fs.writeFileSync(path.join(dir, 'last.txt'), 'x');
  assert.ok(await until(() => h.heard.includes('last.txt')));
  assert.ok(h.heard.includes(path.basename(dir)), 'it is told like every other');
  assert.deepEqual([h.errors, h.closed], [[], 0]);
});

/** A watch whose events the test sends. */
function fake(platform, options = {}) {
  const h = { errors: [], heard: [], closed: 0 };
  h.begin = (dir) => {
    h.watcher = createFolderWatch({
      platform, ...options,
      watch: (_dir, listener) => { h.say = listener; return Object.assign(new EventEmitter(), { close() { h.closed += 1; } }); },
    })(dir, (type, name) => h.heard.push([type, name]));
    h.watcher.on('error', (err) => h.errors.push(err));
    return h;
  };
  return h;
}

test('Windows: the path of the folder means that it is gone, however often it comes; its bare name is a file in it', () => {
  const h = fake('win32').begin('C:\\work\\notes');
  h.say('rename', 'notes');
  h.say('rename', null);
  assert.deepEqual([h.heard.length, h.errors.length], [2, 0]);
  for (let i = 0; i < 1000; i++) h.say('rename', '\\\\?\\C:\\work\\notes');
  h.say('rename', 'late.md');
  assert.deepEqual([h.heard.length, h.errors.length, h.closed], [2, 1, 1]);
});

test('Linux: the bare name is looked into, and a folder made anew at once is another one', async (t) => {
  const dir = folder(t);
  const h = fake('linux').begin(dir);
  h.say('rename', 'watched');
  h.say('change', 'watched');
  assert.deepEqual([h.heard.length, h.errors.length], [2, 0], 'the folder is there');
  await remove(dir);
  h.say('rename', 'a.txt');
  assert.equal(h.errors.length, 0, 'the event of the folder itself is still to come');
  h.say('rename', 'watched');
  h.say('rename', 'watched');
  assert.deepEqual([h.heard.length, h.errors.length, h.closed], [3, 1, 1]);

  let made = 'first';
  const anew = fake('linux', { identityOf: () => made }).begin(dir);
  made = 'second';
  anew.say('rename', 'watched');
  assert.deepEqual([anew.errors.length, anew.closed], [1, 1]);
});

test('Linux: an event without a name is no sign when it is not known what was there', () => {
  const h = fake('linux', { identityOf: () => null }).begin('/nowhere/watched');
  h.say('rename', null);
  assert.deepEqual([h.heard.length, h.errors.length, h.closed], [1, 0, 0]);
});

test('Linux: a file that is watched itself is always told by its name, also when it is gone', (t) => {
  const file = path.join(folder(t), 'a.txt');
  const h = fake('linux').begin(file);
  h.say('rename', 'a.txt');
  fs.rmSync(file);
  h.say('rename', 'a.txt');
  assert.deepEqual([h.heard.length, h.errors.length, h.closed], [2, 0, 0]);
});

test('without another one given, fs.watch is taken as it is at that moment', (t) => {
  const watched = t.mock.method(fs, 'watch', () => Object.assign(new EventEmitter(), { close() {} }));
  watchFolder('nowhere', () => {});
  assert.equal(watched.mock.callCount(), 1);
});
