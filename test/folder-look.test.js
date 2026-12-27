'use strict';
// folder-look.js: a window is told when something in the folder it lists changes. Real folders,
// and a timer that is run by hand.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createFolderLook } = require('../folder-look');

function looking(t, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folder-look-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const page = { dir, sent: [], timers: [], waits: [], reads: 0 };
  const fsp = { lstat: fs.promises.lstat, readdir: (...args) => { page.reads++; return fs.promises.readdir(...args); } };
  page.look = createFolderLook({
    send: (...args) => page.sent.push(args), fsp, now: () => 0,
    setTimer: (fn, ms) => { page.timers.push(fn); page.waits.push(ms); return fn; },
    clearTimer: (fn) => { page.timers = page.timers.filter((one) => one !== fn); }, ...extra,
  });
  const armed = async (count) => { for (let i = 0; page.timers.length < count && i < 500; i++) await new Promise((resolve) => setTimeout(resolve, 2)); };
  page.armed = armed;
  /** One round: the timer fires, and the look is done when the next one is set. */
  page.round = async () => { const now = page.timers.splice(0); now.forEach((fn) => fn()); await armed(now.length); return page.sent.splice(0); };
  return page;
}

test('told of a file more, a file less and one that was written, and of nothing else', async (t) => {
  const page = looking(t);
  const at = (name) => path.join(page.dir, name);
  fs.writeFileSync(at('a.txt'), 'one');
  page.look.look(1, page.dir);
  await page.armed(1);
  assert.deepEqual(await page.round(), []);
  fs.writeFileSync(at('b.txt'), '');
  assert.deepEqual(await page.round(), [[1, page.dir]]);
  assert.deepEqual(await page.round(), []);
  fs.appendFileSync(at('a.txt'), ' two');
  assert.deepEqual(await page.round(), [[1, page.dir]]);
  fs.rmSync(at('b.txt'));
  assert.deepEqual(await page.round(), [[1, page.dir]]);
  assert.equal(page.waits.every((ms) => ms === 2000), true);
});

test('a folder that goes is told once, and once more when it is back', async (t) => {
  const page = looking(t);
  const dir = path.join(page.dir, 'in');
  fs.mkdirSync(dir);
  page.look.look(1, dir);
  await page.armed(1);
  fs.rmdirSync(dir);
  assert.deepEqual(await page.round(), [[1, dir]]);
  assert.deepEqual(await page.round(), []);
  fs.mkdirSync(dir);
  assert.deepEqual(await page.round(), [[1, dir]]);
});

test('the folders above can be renamed while it looks', async (t) => {
  const page = looking(t);
  const dir = path.join(page.dir, 'one', 'two');
  fs.mkdirSync(dir, { recursive: true });
  page.look.look(1, dir);
  await page.armed(1);
  fs.renameSync(path.join(page.dir, 'one'), path.join(page.dir, 'other')); // EPERM on Windows with fs.watch
  assert.deepEqual(await page.round(), [[1, dir]]);
});

test('one folder to a window: the one before, a closed window and no folder are let go of', async (t) => {
  const page = looking(t);
  const [a, b] = ['a', 'b'].map((name) => path.join(page.dir, name));
  fs.mkdirSync(a);
  fs.mkdirSync(b);
  page.look.look(1, a);
  page.look.look(2, a);
  await page.armed(2);
  page.look.look(1, b);
  await page.armed(2);
  fs.writeFileSync(path.join(a, 'x'), '');
  assert.deepEqual(await page.round(), [[2, a]]);
  page.look.release(2);
  page.look.look(1, null);
  assert.deepEqual(page.timers, []);
  page.look.look(1, a);
  page.look.look(1, b);   // while the first look at a is on its way
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(page.timers.length, 1);
  page.look.look(1, 'not/whole');
  page.look.look(null, a);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(page.timers, []);
});

test('on a share only the date of the folder is asked for, and a slow disk gets its rest', async (t) => {
  let clock = 0;
  const page = looking(t, { isFar: () => true, now: () => (clock += 500) });
  page.look.look(1, page.dir);
  await page.armed(1);
  assert.equal(page.reads, 0);
  assert.deepEqual(page.waits, [10000]);
});
