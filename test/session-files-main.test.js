'use strict';
// session-files.js: when the thread runs, what it is told, and who hears of it.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const EventEmitter = require('events');
const { createSessionFiles } = require('../session-files');

const [A, B, C] = ['a', 'b', 'c'].map((n) => `${n.repeat(8)}-1111-4111-8111-111111111111`);
const DIR = path.join(path.sep, 'projects');

function boot({ running = [] } = {}) {
  const h = { running, workers: [], timers: [], sent: [], folders: new Map() };
  h.files = createSessionFiles({
    projectsDir: DIR,
    registry: { broadcast: (...a) => h.sent.push(['all', ...a]), sendTo: (...a) => h.sent.push(a), windowIdOf: (e) => e.window },
    runningSessions: () => h.running.map((id) => ({ id, folder: 'F' })),
    folderOf: (id) => h.folders.get(id) || null,
    log: { error() {} },
    createWorker: () => {
      const w = new EventEmitter();
      Object.assign(w, { posts: [], postMessage: (m) => w.posts.push(m), terminate: () => { w.ended = true; return Promise.resolve(); } });
      h.workers.push(w);
      return w;
    },
    setTimer: (fn, ms) => { const timer = { fn, ms }; h.timers.push(timer); return timer; },
    clearTimer: (timer) => { h.timers = h.timers.filter((one) => one !== timer); },
  });
  h.page = (window) => ({ window, sender: new EventEmitter() });
  h.fire = () => h.timers[0].fn();
  return h;
}
const rel = (id) => path.join('F', id + '.jsonl');

test('nothing runs for one session alone; the second starts the thread and its end stops it', () => {
  const h = boot({ running: [A] });
  h.files.runningChanged();
  h.files.noteTranscript(rel(A));
  assert.equal(h.workers.length + h.timers.length, 0);
  h.running = [B, A];
  h.files.runningChanged();
  h.files.runningChanged();
  assert.deepEqual(h.workers[0].posts, [{ type: 'running', sessions: [A, B].map((id) => ({ id, dir: path.join(DIR, 'F', id) })) }]);
  h.workers[0].emit('message', { type: 'overlaps', overlaps: { [A]: [1] } });
  h.running = [A];
  h.files.runningChanged();
  assert.equal(h.workers[0].ended, true);
  assert.deepEqual(h.sent, [['all', 'session-files-overlaps', { [A]: [1] }], ['all', 'session-files-overlaps', {}]]);
});

test('the files of a session are read when no other runs: the thread stays until it has answered', async () => {
  const h = boot();
  h.folders.set(A, 'F');
  const answers = [h.files.list(A), h.files.list(A)];
  assert.equal(h.workers[0].ended, undefined);
  for (const { ask } of h.workers[0].posts) h.workers[0].emit('message', { type: 'list', ask, list: { files: [ask] } });
  assert.deepEqual(await Promise.all(answers), [{ files: [1] }, { files: [2] }]);
  assert.equal(h.workers[0].ended, true, 'then nothing needs it');
});

test('changes are told in one go: those of running sessions and of the one looked at, agents too', () => {
  const h = boot({ running: [A, B] });
  h.files.runningChanged();
  const agent = path.join('F', A, 'subagents', 'agent-x.jsonl');
  for (const name of [rel(A), rel(A), agent, rel(C), 'F', path.join('F', 'memory', 'a.md')]) h.files.noteTranscript(name);
  assert.deepEqual(h.timers.map((t) => t.ms).sort(), [1000, 3000]);
  h.fire();
  assert.equal(h.timers.length, 0);
  assert.deepEqual(h.workers[0].posts.at(-1).transcripts.map((x) => [x.id, x.relative, x.file]), [[A, rel(A), path.join(DIR, rel(A))], [A, agent, path.join(DIR, agent)]]);
});

test('an open panel keeps the thread, hears of its session while it can be seen, and lets go at the end of its page', async () => {
  const h = boot();
  const page = h.page(7);
  h.folders.set(C, 'G');
  h.files.watch(page, C, true);
  const answer = h.files.list(C);
  const [w] = h.workers;
  assert.deepEqual(w.posts.at(-1), { type: 'list', ask: 1, id: C, dir: path.join(DIR, 'G', C) });
  w.emit('message', { type: 'list', ask: 1, list: { files: [1] } });
  assert.deepEqual(await answer, { files: [1] });
  w.emit('message', { type: 'touched', ids: [C] });
  h.files.watch(page, C, false);
  w.emit('message', { type: 'touched', ids: [C] });
  assert.deepEqual(h.sent, [[7, 'session-files-touched', C]]);
  page.sender.emit('render-process-gone');
  assert.equal(w.ended, true);
});

test('a thread that dies answers what was asked, starts again with the next need, and not for ever', async () => {
  const h = boot({ running: [A, B] });
  for (let i = 1; i <= 3; i++) {
    h.files.runningChanged();
    assert.equal(h.workers.length, i);
    const answer = h.files.list(A);
    h.workers.at(-1).emit('error', new Error('boom'));
    assert.match((await answer).error, /could not be read/);
  }
  h.files.runningChanged();
  assert.equal(h.workers.length, 3);
  assert.match((await h.files.list(A)).error, /Restart/);
});

test('after missed changes everything is read again, and after the end of the app nothing', () => {
  const h = boot({ running: [A, B] });
  h.files.runningChanged();
  h.files.recheck();
  assert.equal(h.workers[0].posts.at(-1).again, true);
  h.files.shutdown();
  h.files.runningChanged();
  h.files.noteTranscript(rel(A));
  assert.deepEqual([h.workers.length, h.workers[0].ended, h.timers.length], [1, true, 0]);
});
