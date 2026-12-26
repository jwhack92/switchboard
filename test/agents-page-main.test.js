'use strict';
// agents-page.js: when the thread runs, what it is told, and who hears of it.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const EventEmitter = require('events');
const { createAgentsPage } = require('../agents-page');

function boot() {
  const h = { workers: [], timers: [], sent: [], alive: 5, handlers: {} };
  h.page = createAgentsPage({
    projectsDir: 'P', log: { error() {} },
    registry: { sendTo: (...a) => h.sent.push(a), windowIdOf: (e) => e.window },
    folderOf: (id) => (id === 'lost' ? null : 'F'), aliveSince: () => h.alive,
    createWorker: () => {
      const w = new EventEmitter();
      Object.assign(w, { posts: [], postMessage: (m) => w.posts.push(m), terminate: () => { w.ended = true; return Promise.resolve(); } });
      h.workers.push(w);
      return w;
    },
    setTimer: (fn, ms) => { const timer = { fn, ms }; h.timers.push(timer); return timer; },
    clearTimer: (timer) => { h.timers = h.timers.filter((one) => one !== timer); },
  });
  h.page.registerIpc({ handle: (name, fn) => { h.handlers[name] = fn; } });
  h.window = (window) => ({ window, sender: new EventEmitter() });
  h.answer = (answer) => { const w = h.workers.at(-1); w.emit('message', { type: 'answer', ask: w.posts.at(-1).ask, answer }); };
  h.call = (name, ...args) => h.handlers[`agents-page-${name}`](...args);
  return h;
}
const LIST = { agents: [1], runs: {} };

test('nothing runs or is read while no page is open', async () => {
  const h = boot();
  h.page.noteTranscript('F/a.jsonl');
  h.page.runningChanged();
  h.page.recheck();
  assert.deepEqual(await h.call('find', h.window(1), 'x'), { error: 'the reading failed. Close this page and open it again.' });
  assert.equal(h.workers.length + h.timers.length + h.sent.length, 0);
});

test('an open page is answered, hears what is new of its session only, and its end stops the thread', async () => {
  const h = boot(), one = h.window(1);
  const list = h.call('open', one, 'a');
  assert.deepEqual(h.workers[0].posts, [{ type: 'open', id: 'a', dir: path.join('P', 'F', 'a'), ask: 1 }]);
  h.answer(LIST);
  assert.deepEqual(await list, { ...LIST, aliveSince: 5 });
  for (const name of ['a.jsonl', path.join('a', 'subagents', 'agent-x.jsonl'), 'b.jsonl', path.join('a', 'subagents', 'agent-x.jsonl')]) h.page.noteTranscript(path.join('F', name));
  assert.deepEqual(h.timers.map((t) => t.ms).sort((a, b) => a - b), [250, 1000]);
  h.timers[0].fn();
  assert.equal(h.timers.length, 0);
  assert.deepEqual(h.workers[0].posts.at(-1), { type: 'changed', id: 'a', names: ['', 'subagents/agent-x.jsonl'] });
  h.workers[0].emit('message', { type: 'agents', id: 'a', agents: [2], gone: ['x'], runs: null });
  h.alive = null;
  h.page.runningChanged();
  h.page.runningChanged();
  assert.deepEqual(h.sent, [[1, 'agents-page-news', 'a', { agents: [2], gone: ['x'], runs: null }], [1, 'agents-page-news', 'a', { aliveSince: null }]]);
  h.call('leave', one, 'closed');
  assert.equal(h.workers[0].ended, true);
});

test('a hidden window has nothing read; a page that goes away is forgotten', async () => {
  const h = boot(), one = h.window(1), two = h.window(2);
  h.call('open', one, 'a');
  h.call('open', two, 'b');
  h.call('leave', one, 'hidden');
  h.page.noteTranscript(path.join('F', 'a.jsonl'));
  h.page.recheck();
  assert.equal(h.timers.length, 0);
  assert.deepEqual(h.sent, [[2, 'agents-page-news', 'b', { again: true }]]);
  one.sender.emit('did-navigate');
  assert.deepEqual(h.workers[0].posts.at(-1), { type: 'close', id: 'a' });
  two.sender.emit('render-process-gone');
  assert.equal(h.workers[0].ended, true);
});

test('a thread that dies answers what was asked, and the next page has a new one', async () => {
  const h = boot(), one = h.window(1);
  const list = h.call('open', one, 'a');
  h.workers[0].emit('error', new Error('boom'));
  assert.match((await list).error, /failed/);
  assert.deepEqual(h.sent, [[1, 'agents-page-news', 'a', { error: 'the reading failed. Close this page and open it again.' }]], 'the page is told, also when it asked nothing');
  h.call('open', one, 'a');
  assert.equal(h.workers.length, 2);
  h.page.shutdown();
  assert.equal(h.workers[1].ended, true);
  assert.match((await h.call('open', one, 'a')).error, /failed/);
});

test('a session without a folder has no agents, and odd questions reach no file', async () => {
  const h = boot(), one = h.window(1);
  assert.deepEqual(await h.call('open', one, 'lost'), { agents: [], runs: {}, aliveSince: 5 });
  assert.match((await h.call('open', one, { a: 1 })).error, /failed/);
  assert.equal(h.workers.length, 0);
  h.call('open', one, 'a');
  h.call('more', one, 'agent-x', -4);
  assert.deepEqual(h.workers[0].posts.at(-1), { type: 'more', key: 'agent-x', from: null, id: 'a', ask: 2 });
});

test('what a page asks about a workflow goes to the thread with its own session, as text', async () => {
  const h = boot(), one = h.window(1);
  assert.match((await h.call('workflow', one, 'wf_1')).error, /failed/, 'no page is open');
  h.call('open', one, 'a');
  const asked = h.call('workflow', one, 'wf_1');
  assert.deepEqual(h.workers[0].posts.at(-1), { type: 'workflow', run: 'wf_1', id: 'a', ask: 2 });
  h.answer({ status: 'done' });
  assert.deepEqual(await asked, { status: 'done' });
  h.call('workflow', one, { toString: () => 'x' });
  assert.equal(h.workers[0].posts.at(-1).run, 'x');
});

test('a program that ended while the thread read is known to have ended', async () => {
  const h = boot();
  const list = h.call('open', h.window(1), 'a', 'wf_1', 'x1');
  assert.deepEqual([h.workers[0].posts[0].run, h.workers[0].posts[0].task], ['wf_1', 'x1']);
  h.alive = null;
  h.page.runningChanged();
  h.answer(LIST);
  assert.equal((await list).aliveSince, null);
});
