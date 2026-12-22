'use strict';
// slow-look.js: what no watch told of is found all the same, and nothing is done twice for what did not change.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSlowLook, LOOK_EVERY_MS } = require('../slow-look');

const LOG = { debug() {}, warn() {}, error(...a) { throw new Error(a.join(' ')); } };

function setup(t, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slow-look-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const s = { dir, sessions: new Map(), told: [], statuses: 0, timers: [] };
  s.write = (folder, id, text) => {
    fs.mkdirSync(path.join(dir, folder), { recursive: true });
    fs.appendFileSync(path.join(dir, folder, `${id}.jsonl`), text);
  };
  s.look = createSlowLook({
    projectsDir: dir, activeSessions: s.sessions, log: LOG,
    readStatuses: () => { s.statuses += 1; }, tell: (relative) => s.told.push(relative),
    setTimer: (fn, ms) => { s.timers.push({ fn, ms }); return s.timers.length; }, clearTimer: (id) => { s.timers[id - 1] = null; }, ...options,
  });
  return s;
}

test('a transcript that grew is told of once, and one that did not is not', async (t) => {
  const s = setup(t);
  s.sessions.set('a', { projectFolder: 'F' });
  s.sessions.set('b', { projectFolder: 'F' });
  s.write('F', 'a', 'one\n');
  s.write('F', 'b', 'one\n');
  await s.look.now();
  assert.deepEqual(s.told.sort(), [path.join('F', 'a.jsonl'), path.join('F', 'b.jsonl')], 'what came before the first look is not known');
  s.told.length = 0;
  await s.look.now();
  assert.deepEqual(s.told, []);
  s.write('F', 'a', 'two\n');
  await s.look.now();
  assert.deepEqual(s.told, [path.join('F', 'a.jsonl')]);
});

test('the transcript of the id a session has now is looked at, not one of a plain terminal or of a session that ended', async (t) => {
  const s = setup(t);
  for (const id of ['old', 'new', 'shell', 'ended', 'nowhere']) s.write('F', id, 'one\n');
  s.sessions.set('old', { projectFolder: 'F', realSessionId: 'new' });
  s.sessions.set('shell', { projectFolder: 'F', isPlainTerminal: true });
  s.sessions.set('ended', { projectFolder: 'F', exited: true });
  s.sessions.set('nowhere', { projectFolder: null });
  await s.look.now();
  assert.deepEqual(s.told, [path.join('F', 'new.jsonl')]);
});

test('one that is not written yet is told of when it is there', async (t) => {
  const s = setup(t);
  s.sessions.set('a', { projectFolder: 'F' });
  await s.look.now();
  assert.deepEqual(s.told, []);
  s.write('F', 'a', 'one\n');
  await s.look.now();
  assert.deepEqual(s.told, [path.join('F', 'a.jsonl')]);
});

test('the status files are read at each look while a session runs, and nothing at all while none does', async (t) => {
  const s = setup(t);
  await s.look.now();
  assert.equal(s.statuses, 0);
  s.sessions.set('a', { projectFolder: 'F' });
  await s.look.now();
  await s.look.now();
  assert.equal(s.statuses, 2);
});

test('it looks well within a minute, and not after it was stopped', async (t) => {
  const s = setup(t);
  assert.ok(LOOK_EVERY_MS <= 50000);
  s.look.start();
  s.look.start();
  assert.deepEqual(s.timers.map(({ ms }) => ms), [LOOK_EVERY_MS], 'one clock');
  s.look.stop();
  assert.deepEqual(s.timers, [null]);
});

test('a drive that does not answer is asked once, not again at every look', async (t) => {
  let asks = 0;
  const s = setup(t, { fs: { promises: { stat: () => { asks += 1; return new Promise(() => {}); } } } });
  s.sessions.set('a', { projectFolder: 'F' });
  s.look.now();
  s.look.now();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(asks, 1);
  assert.equal(s.statuses, 2, 'the status files are in another folder');
});

test('a failure in what is told does not end the looks', async (t) => {
  const failed = [];
  const s = setup(t, { log: { ...LOG, error: (...a) => failed.push(a) }, tell: () => { throw new Error('no'); } });
  s.sessions.set('a', { projectFolder: 'F' });
  s.write('F', 'a', 'one\n');
  await s.look.now();
  await s.look.now();
  assert.equal(failed.length, 2, 'not told, so it is tried again');
});
