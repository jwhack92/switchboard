'use strict';
// file-watch.js: a viewer hears about a file that was replaced by rename, not
// only about one written in place. Real files and the real fs.watch where the
// operating system is what matters; a fake watch where the order of events is.

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createFileWatchers } = require('../file-watch');
const { goneName } = require('../test-support/folder-gone');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-file-watch-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

let count = 0;
const newFile = () => { const p = path.join(dir, `f${++count}.md`); fs.writeFileSync(p, 'one\n'); return p; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(condition, what) {
  for (const end = Date.now() + 10_000; Date.now() < end;) { if (condition()) return; await wait(25); }
  assert.fail(`never happened: ${what}`);
}
/** Save the way many programs do. */
function replace(filePath, text) {
  fs.writeFileSync(filePath + '.tmp', text);
  fs.renameSync(filePath + '.tmp', filePath);
}

/** A fake fs.watch: each call is a watcher the test can make speak. */
function fakeWatch() {
  const made = [];
  const watch = (filePath, cb) => {
    if (!fs.existsSync(filePath)) throw new Error('ENOENT');
    const watcher = Object.assign(new EventEmitter(), { closed: false, close() { this.closed = true; }, say: cb });
    made.push(watcher);
    return watcher;
  };
  return { made, watch };
}
const make = (more) => {
  const sent = [];
  const fake = fakeWatch();
  const w = createFileWatchers({ send: (...args) => sent.push(args), watch: fake.watch, settleMs: 10, retryMs: 10, retries: 30, ...more });
  return { w, sent, made: fake.made };
};

// A file of its own each, and most of the time an event is waited for: some at a time.
test.describe('watched', { concurrency: 4 }, () => {

test('a file replaced by rename is reported, every time, and so is a write after it', async (t) => {
  const filePath = newFile();
  const sent = [];
  const w = createFileWatchers({ send: (...args) => sent.push(args), settleMs: 30, retryMs: 20 });
  t.after(() => w.release(1));
  assert.deepEqual(w.watch(filePath, 1), { ok: true });
  // macOS takes a moment before a new watch reports anything.
  await wait(100);
  for (const step of [
    () => replace(filePath, 'two\n'),
    () => replace(filePath, 'three\n'),
    () => fs.writeFileSync(filePath, 'four\n'),
  ]) {
    await wait(150);
    sent.length = 0;
    step();
    await until(() => sent.length, String(step));
    assert.deepEqual(sent[0], [1, filePath]);
  }
});

test('a burst of events is one message, and a write in place keeps the watch', async () => {
  const filePath = newFile();
  const { w, sent, made } = make();
  w.watch(filePath, 1);
  for (let i = 0; i < 5; i++) made[0].say('change');
  await until(() => sent.length, 'the message');
  await wait(60);
  assert.equal(sent.length, 1);
  assert.equal(made.length, 1);
  w.release(1);
});

test('a replaced file is watched anew, also when only a change was reported', async () => {
  const filePath = newFile();
  const { w, sent, made } = make();
  w.watch(filePath, 1);
  made[0].say('rename');
  await until(() => sent.length === 1, 'the first message');
  assert.equal(made.length, 2);
  assert.equal(made[0].closed, true);
  // Linux says only 'change' as long as another program holds the old file open.
  replace(filePath, 'two\n');
  made[1].say('change');
  await until(() => sent.length === 2, 'the second message');
  assert.equal(made.length, 3);
  w.release(1);
  assert.equal(made[2].closed, true);
});

test('a file that is missing for a moment is waited for, one that stays away is reported as gone, once', async () => {
  const filePath = newFile();
  const { w, sent, made } = make({ retries: 200 });
  w.watch(filePath, 1);
  fs.rmSync(filePath);
  made[0].say('rename');
  await wait(60);
  assert.equal(sent.length, 0);
  fs.writeFileSync(filePath, 'back\n');
  await until(() => sent.length, 'the message after it came back');
  w.release(1);

  const gone = make({ retries: 2 });
  const other = newFile();
  gone.w.watch(other, 1);
  fs.rmSync(other);
  gone.made[0].say('rename');
  await until(() => gone.sent.length, 'the message that it is gone');
  await wait(60);
  assert.deepEqual(gone.sent, [[1, other, { gone: true }]]);
  assert.equal(gone.made[0].closed, true);

  // Its folder is watched now. Another file in it is not this one.
  fs.writeFileSync(other, 'again\n');
  gone.made[1].say('rename', 'another.md');
  await wait(60);
  assert.equal(gone.sent.length, 1);
  gone.made[1].say('rename', path.basename(other));
  await until(() => gone.sent.length === 2, 'the message that it is back');
  assert.deepEqual(gone.sent[1], [1, other]);
  assert.equal(gone.made[1].closed, true, 'the file itself is watched again');
  gone.w.release(1);
});

test('an error of the watch is heard and ends in a new watch', async () => {
  const filePath = newFile();
  const { w, sent, made } = make();
  w.watch(filePath, 1);
  made[0].emit('error', new Error('EPERM'));
  await until(() => sent.length, 'the message');
  assert.equal(made.length, 2);
  w.release(1);
});

test('two windows share a watch; the last one to leave ends it, and nothing is sent after', async () => {
  const filePath = newFile();
  const { w, sent, made } = make();
  w.watch(filePath, 1);
  w.watch(filePath, 2);
  assert.equal(made.length, 1);
  w.unwatch(filePath, 1);
  made[0].say('change');
  await until(() => sent.length, 'the message');
  assert.deepEqual(sent, [[2, filePath]]);
  made[0].say('change');
  w.release(2);
  assert.equal(made[0].closed, true);
  await wait(50);
  assert.equal(sent.length, 1);
});

test('two viewers of one window show the file; closing one leaves the watch to the other', async () => {
  const filePath = newFile();
  const { w, sent, made } = make();
  w.watch(filePath, 1);
  w.watch(filePath, 1);
  w.unwatch(filePath, 1);
  made[0].say('change');
  await until(() => sent.length, 'the message for the viewer that is still open');
  assert.deepEqual(sent, [[1, filePath]], 'one message, not one per viewer');
  w.unwatch(filePath, 1);
  assert.equal(made[0].closed, true);

  // A window that closed says nothing for each of its viewers.
  w.watch(filePath, 1);
  w.watch(filePath, 1);
  w.release(1);
  assert.equal(made[1].closed, true);
});

test('no window, or no file: an answer, not a throw', () => {
  const { w } = make();
  assert.equal(w.watch(newFile(), null).ok, false);
  assert.equal(w.watch(path.join(dir, 'nope'), 1).ok, false);
  assert.deepEqual(w.unwatch(path.join(dir, 'nope'), 1), { ok: true });
});

/** answers() of folder-access.js: each question stays open until the test answers it. */
function asking() {
  const open = [];
  return { open, answers: () => new Promise((resolve) => open.push(resolve)) };
}

test('a viewer that closes, or whose window closes, while the share is still being asked leaves no watch behind', async () => {
  const { open, answers } = asking();
  const { w, made } = make({ answers });
  const filePath = newFile();
  const closed = w.watch(filePath, 1);
  w.unwatch(filePath, 1);
  const released = w.watch(filePath, 2);
  w.release(2);
  for (const answer of open.splice(0)) answer(true);
  await Promise.all([closed, released]);
  assert.equal(made.length, 0);

  // Two viewers, one closes: the other still hears of changes.
  const first = w.watch(filePath, 1), second = w.watch(filePath, 1);
  w.unwatch(filePath, 1);
  for (const answer of open.splice(0)) answer(true);
  assert.deepEqual(await Promise.all([first, second]), [{ ok: true }, { ok: true }]);
  assert.equal(made.length, 1);
  w.unwatch(filePath, 1);
  assert.equal(made[0].closed, true);
});

test('a share that does not answer is not watched, and the next viewer asks again', async () => {
  const { open, answers } = asking();
  const { w, made } = make({ answers });
  const filePath = newFile();
  const refused = w.watch(filePath, 1);
  open.pop()(false);
  assert.equal((await refused).ok, false);
  const again = w.watch(filePath, 1);
  open.pop()(true);
  assert.deepEqual(await again, { ok: true });
  assert.equal(made.length, 1);
  w.release(1);
});

test('a rename while the share is being asked neither fails nor watches too early', async () => {
  const { open, answers } = asking();
  const { w, made } = make({ answers });
  const filePath = newFile();
  const watching = w.watch(filePath, 1);
  assert.equal(await w.without(path.dirname(filePath), async () => 'done'), 'done');
  assert.equal(made.length, 0);
  open.pop()(true);
  await watching;
  assert.equal(made.length, 1);
  w.release(1);
});

});

test('when the watch ends because the server is gone, the file is not looked at until the share answers', async (t) => {
  let up = true;
  const { w, sent, made } = make({ answers: async () => up });
  const filePath = newFile();
  await w.watch(filePath, 1);
  up = false;
  made[0].emit('error', new Error('gone'));
  await wait(60);
  assert.deepEqual([sent.length, made.length], [0, 1]);
  const looks = t.mock.method(fs, 'realpathSync');
  await w.without(path.join(dir, 'other'), () => {});
  assert.equal(looks.mock.callCount(), 0, 'nor when another file is renamed');
  up = true;
  w.again();
  await until(() => sent.length, 'the message after it came back');
  assert.equal(made.length, 2);
  w.release(1);
});

test('a file that is written without a pause is reported while that lasts', async () => {
  const filePath = newFile();
  const { w, sent, made } = make({ settleMs: 50, maxWaitMs: 200 });
  w.watch(filePath, 1);
  const writer = setInterval(() => made[0].say('change'), 10);
  try { await until(() => sent.length >= 2, 'two messages during the writing'); } finally { clearInterval(writer); }
  w.release(1);
});

test('a file that was deleted and comes back much later is reported by the real watch', async (t) => {
  const filePath = newFile();
  const sent = [];
  const w = createFileWatchers({ send: (...args) => sent.push(args), settleMs: 20, retryMs: 10, retries: 2 });
  t.after(() => w.release(1));
  w.watch(filePath, 1);
  await wait(100);
  fs.rmSync(filePath);
  await until(() => sent.some(([, , more]) => more?.gone), 'the message that it is gone');
  await wait(100);
  sent.length = 0;
  fs.writeFileSync(filePath, 'back\n');
  await until(() => sent.length, 'the message that it is back');
  assert.deepEqual(sent[0], [1, filePath]);
  sent.length = 0;
  await wait(150);
  fs.writeFileSync(filePath, 'and written\n');
  await until(() => sent.length, 'a write after that');
});

test('a file that went while its watch was held is reported as gone', async (t) => {
  // Put in the recycle bin in one window, open in another.
  const filePath = newFile();
  const { w, sent } = make({ settleMs: 10, retryMs: 10, retries: 2 });
  t.after(() => w.release(1));
  w.watch(filePath, 1);
  await w.without(filePath, () => fs.unlinkSync(filePath));
  await until(() => sent.length, 'the message that it is gone');
  assert.deepEqual(sent, [[1, filePath, { gone: true }]]);
});

test('a file that is missing when it is opened is reported when it comes', async (t) => {
  const filePath = path.join(dir, 'later.md');
  const sent = [];
  const w = createFileWatchers({ send: (...args) => sent.push(args), settleMs: 20, retryMs: 10, retries: 2 });
  t.after(() => w.release(1));
  assert.equal(w.watch(filePath, 1).ok, false);
  await wait(100);
  assert.deepEqual(sent, []);
  fs.writeFileSync(filePath, 'there\n');
  await until(() => sent.length, 'the message that it is there');
  assert.deepEqual(sent[0], [1, filePath]);
});

test('a file is gone, and then its folder too: the watch for its return ends', async (t) => {
  const folder = path.join(dir, 'goes');
  const filePath = path.join(folder, 'a.md');
  fs.mkdirSync(folder);
  fs.writeFileSync(filePath, 'one\n');
  const { w, sent, made } = make({ retries: 2 });
  t.after(() => w.release(1));
  w.watch(filePath, 1);
  fs.rmSync(filePath);
  made[0].say('rename', 'a.md');
  await until(() => sent.length, 'the message that it is gone');
  fs.rmdirSync(folder);
  for (let i = 0; i < 100; i++) made[1].say('rename', goneName(folder));
  assert.equal(made[1].closed, true);
  await wait(60);
  assert.deepEqual([made.length, sent], [2, [[1, filePath, { gone: true }]]]);
});

test('the folder of a watched file is deleted: told as gone once, with the real watch', async (t) => {
  const folder = path.join(dir, 'goes-at-once');
  const filePath = path.join(folder, 'a.md');
  fs.mkdirSync(folder);
  fs.writeFileSync(filePath, 'one\n');
  let calls = 0;
  const sent = [];
  const watch = (name, heard) => fs.watch(name, (...event) => { calls += 1; heard(...event); });
  const w = createFileWatchers({ send: (...args) => sent.push(args), watch, settleMs: 20, retryMs: 10, retries: 2 });
  t.after(() => w.release(1));
  w.watch(filePath, 1);
  await wait(100);
  fs.rmSync(folder, { recursive: true, maxRetries: 10, retryDelay: 100 });
  await until(() => sent.length, 'the message that it is gone');
  await wait(300);
  assert.deepEqual(sent, [[1, filePath, { gone: true }]]);
  assert.ok(calls < 50, `${calls} calls`);
});
