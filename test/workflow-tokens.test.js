'use strict';
// The tokens of the workflows at work (workflow-tokens.js) and the thread that reads them.

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createWorkflowTokens, READ_EVERY_MS, ANSWER_MS, FAILURES_MAX, FAILURES_MS, KEEP_MS, SILENT_MS } = require('../workflow-tokens');
const { SCAN_EVERY_MS } = require('../workflow-scanner');
const { readTokens, BYTES_MAX } = require('../workers/workflow-tokens');

const step = (input, output, more) => ({
  type: 'assistant', message: { role: 'assistant', content: [], usage: { input_tokens: input, cache_read_input_tokens: 1000, cache_creation_input_tokens: 100, output_tokens: output } }, ...more,
});
const lines = (...entries) => entries.map((entry) => JSON.stringify(entry) + '\n').join('');

function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-wt-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const write = (id, text) => { const file = path.join(dir, `agent-${id}.jsonl`); fs.writeFileSync(file, text); return fs.statSync(file).size; };
  const read = async (id, size = 0) => {
    const { writtenMs, ...one } = (await readTokens({ dir, agents: [{ id, size }] })).agents[0];
    assert.equal(writtenMs, one.size ? fs.statSync(path.join(dir, `agent-${id}.jsonl`)).mtimeMs : undefined);
    return one;
  };
  return { dir, write, read };
}

test('an agent has used what its last step took in, as Claude Code counts it', async (t) => {
  const { write, read } = folder(t);
  const size = write('a', lines(step(1, 1), step(55, 700), { type: 'user', message: { content: 'ok' } }) + '{"type":"assistant","message":{"usa');
  assert.deepEqual(await read('a'), { id: 'a', size, tokens: 1155 });
  assert.deepEqual(await read('a', size), { id: 'a', size }, 'not read again as long as it is');
});

test('an error that used nothing is not its last step, and numbers that are none count as none', async (t) => {
  const { write, read } = folder(t);
  const nothing = { type: 'assistant', message: { usage: { input_tokens: 0, output_tokens: 7 } } };
  write('a', lines(step(55, 50), nothing, { type: 'assistant', message: { usage: { input_tokens: 'many', cache_read_input_tokens: -4 } } }));
  assert.equal((await read('a')).tokens, 1155);
});

test('without a transcript it used nothing; one that is too long at its end says nothing', async (t) => {
  const { write, read } = folder(t);
  assert.deepEqual(await read('none'), { id: 'none', size: 0, tokens: 0 });
  const size = write('a', lines(step(55, 50), { type: 'user', message: { content: 'x'.repeat(BYTES_MAX) } }));
  assert.deepEqual(await read('a'), { id: 'a', size });
});

test('only a few files are open at a time', async (t) => {
  const { dir, write } = folder(t);
  const agents = Array.from({ length: 40 }, (_, i) => ({ id: `a${i}`, size: 0 }));
  for (const { id } of agents) write(id, lines(step(55, 50)));
  let open = 0, most = 0;
  const { open: openFile } = fs.promises;
  t.mock.method(fs.promises, 'open', async (...args) => {
    most = Math.max(most, ++open);
    const file = await openFile.apply(fs.promises, args);
    const close = file.close.bind(file);
    file.close = () => { open--; return close(); };
    return file;
  });
  const { agents: read } = await readTokens({ dir, agents });
  assert.equal(read.length, 40);
  assert.ok(most > 0 && most <= 4, String(most));
});

function rig(t, extra) {
  const h = { workers: [], T: 1000000, isSeen: true, errors: 0 };
  h.tokens = createWorkflowTokens({
    log: { error: () => { h.errors++; } }, now: () => h.T, later: (fn) => { h.later = fn; if (!h.waits) fn(); }, isSeen: () => h.isSeen,
    createWorker: () => {
      const worker = Object.assign(new EventEmitter(), { posted: [], ended: false, postMessage: (msg) => worker.posted.push(msg), terminate: () => { worker.ended = true; } });
      h.workers.push(worker);
      return worker;
    }, ...extra,
  });
  h.look = (...agents) => h.tokens.look([{ dir: 'w', agents: agents.map(([id, isEnded = false]) => ({ id, isEnded })) }]);
  h.asked = () => h.workers.at(-1)?.posted.splice(0).map((msg) => msg.agents.map(({ id, size }) => `${id}:${size}`).join(' ')) ?? [];
  h.answer = (...agents) => h.workers.at(-1).emit('message', { dir: 'w', agents: agents.map(([id, size, tokens, quietMs = 0]) => ({ id, size, ...(tokens !== undefined && { tokens }), writtenMs: h.T - quietMs })) });
  return h;
}

test('all are read once, then those at work every 10 s; one that has ended once more and never again', (t) => {
  const h = rig(t);
  h.look(['a', true], ['b'], ['c']);
  assert.deepEqual(h.asked(), ['a:0 b:0 c:0']);
  assert.equal(h.tokens.of('w'), 0);
  h.answer(['a', 10, 100000], ['b', 20, 50000], ['c', 0, 0]);
  assert.equal(h.tokens.of('w'), 150000);
  h.T += READ_EVERY_MS - 1;
  h.look(['a', true], ['b'], ['c']);
  assert.deepEqual(h.asked(), []);
  h.T += 1;
  h.look(['a', true], ['b', true], ['c']);
  assert.deepEqual(h.asked(), ['b:20 c:0']);
  h.answer(['b', 20], ['c', 5, 1234]);
  assert.equal(h.tokens.of('w'), 151000, 'three digits');
  h.T += READ_EVERY_MS;
  h.look(['a', true], ['b', true], ['c']);
  assert.deepEqual(h.asked(), ['c:5']);
});

test('with a scan every 5 s, and not to the millisecond, one at work is read at every second one', (t) => {
  const h = rig(t);
  const asked = [];
  for (let i = 0; i < 8; i++) {
    h.look(['a']);
    if (h.asked().length) { asked.push(i); h.answer(['a', i, 500]); }
    h.T += SCAN_EVERY_MS + (i % 2 ? 40 : -40);
  }
  assert.deepEqual(asked, [0, 2, 4, 6]);
});

test('one that has long written nothing is silent until it writes again; what is not known is not', (t) => {
  const h = rig(t);
  h.look(['a'], ['b'], ['c']);
  assert.equal(h.tokens.isSilent('w', 'a'), false);
  h.answer(['a', 10, 500, SILENT_MS], ['b', 10, 500, SILENT_MS - 1]);
  const silent = () => ['a', 'b', 'c'].filter((id) => h.tokens.isSilent('w', id));
  assert.deepEqual(silent(), ['a']);
  h.isSeen = false;
  h.T += SILENT_MS;
  h.look(['a'], ['b'], ['c']);
  assert.deepEqual(silent(), ['a'], 'while nothing is read nothing becomes silent');
  h.isSeen = true;
  h.look(['a'], ['b'], ['c']);
  h.answer(['a', 20, 600], ['b', 10, undefined, SILENT_MS * 2]);
  assert.deepEqual(silent(), ['b']);
});

test('what was read of a workflow is kept while nothing of it runs for a moment, but not for ever', (t) => {
  const h = rig(t);
  h.look(['a', true]);
  h.answer(['a', 10, 500]);
  h.asked();
  h.T += SCAN_EVERY_MS;
  h.tokens.look([]);
  assert.equal(h.tokens.of('w'), 500);
  h.T += SCAN_EVERY_MS;
  h.look(['a', true], ['b']);
  assert.deepEqual([h.tokens.of('w'), h.asked()], [500, ['b:0']]);
  h.T += KEEP_MS;
  h.tokens.look([]);
  assert.equal(h.tokens.of('w'), 0);
});

test('the scan does not wait for it, and of two scans the last one counts', (t) => {
  const h = rig(t);
  h.waits = true;
  h.look(['a']);
  h.look(['a'], ['b']);
  assert.equal(h.workers.length, 0);
  h.later();
  assert.deepEqual(h.asked(), ['a:0 b:0']);
});

test('while an answer is awaited nothing more is asked, and what could not be read is asked again', (t) => {
  const h = rig(t);
  h.look(['a', true]);
  h.asked();
  h.T += READ_EVERY_MS;
  h.look(['a', true]);
  assert.deepEqual(h.asked(), []);
  h.answer();
  h.look(['a', true]);
  assert.deepEqual(h.asked(), ['a:0']);
});

test('nothing is read while no window is seen, and what is known stays', (t) => {
  const h = rig(t);
  h.isSeen = false;
  h.look(['a']);
  assert.equal(h.workers.length, 0);
  h.isSeen = true;
  h.look(['a']);
  h.answer(['a', 1, 500]);
  h.isSeen = false;
  h.T += READ_EVERY_MS;
  h.asked();
  h.look(['a']);
  assert.deepEqual([h.asked(), h.tokens.of('w')], [[], 500]);
});

test('the thread runs while a workflow does, and ends with the app', (t) => {
  const h = rig(t);
  h.tokens.look([]);
  assert.equal(h.workers.length, 0);
  h.look(['a']);
  h.tokens.look([]);
  assert.equal(h.workers[0].ended, true);
  h.answer(['a', 1, 500]);
  assert.equal(h.tokens.of('w'), 0, 'an answer that comes late is of nothing');
  h.look(['a']);
  assert.deepEqual([h.workers.length, h.asked()], [2, ['a:0']]);
  h.tokens.shutdown();
  h.T += READ_EVERY_MS;
  h.look(['a']);
  assert.deepEqual([h.workers.length, h.workers[1].ended, h.errors], [2, true, 0]);
});

test('a thread that fails is started again with the next look, but not again and again; then no number stands still', (t) => {
  const h = rig(t);
  h.look(['a']);
  h.answer(['a', 1, 500]);
  h.T += READ_EVERY_MS;
  for (let i = 0; i < FAILURES_MAX + 2; i++) {
    assert.equal(h.tokens.of('w'), i <= FAILURES_MAX ? 500 : 0);
    h.look(['a']);
    h.workers.at(-1).emit('error', new Error('gone'));
    h.workers.at(-1).emit('exit', 1);
    h.T += READ_EVERY_MS;
  }
  assert.deepEqual([h.workers.length, h.errors], [FAILURES_MAX, FAILURES_MAX]);
  h.T += FAILURES_MS;
  h.look(['a']);
  assert.equal(h.workers.length, FAILURES_MAX + 1, 'an hour later it is tried again');
});

test('failures far apart never keep it away', (t) => {
  const h = rig(t);
  for (let i = 0; i < FAILURES_MAX + 2; i++) {
    h.look(['a']);
    h.workers.at(-1).emit('error', new Error('gone'));
    h.T += FAILURES_MS;
  }
  assert.equal(h.workers.length, FAILURES_MAX + 2);
});

test('a thread that does not answer is ended, and another one is asked', (t) => {
  const h = rig(t);
  h.look(['a']);
  h.T += ANSWER_MS - 1;
  h.look(['a']);
  assert.deepEqual([h.workers.length, h.errors], [1, 0]);
  h.T += 1;
  h.look(['a']);
  assert.deepEqual([h.workers.length, h.workers[0].ended, h.errors, h.asked()], [2, true, 1, ['a:0']]);
});

test('the real thread answers', async (t) => {
  const { dir, write } = folder(t);
  write('a', lines(step(55, 50)));
  write('b', lines(step(1055, 50)));
  const tokens = createWorkflowTokens({ log: { error: (...args) => assert.fail(args.join(' ')) } });
  t.after(() => tokens.shutdown());
  tokens.look([{ dir, agents: [{ id: 'a', isEnded: true }, { id: 'b', isEnded: false }] }]);
  for (let i = 0; i < 500 && !tokens.of(dir); i++) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(tokens.of(dir), 3310);
});
