'use strict';
// session-files-read.js and the thread's half of it (workers/session-files.js),
// on transcripts written here.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createFileCalls } = require('../session-files-read');
const { createFilesOfSessions, RECENT_MS, ASKED_KEPT } = require('../workers/session-files');

const NOW = Date.parse('2026-12-22T12:00:00.000Z');
const MIN = 60000;
const iso = (ms) => new Date(ms).toISOString();
const line = (entry) => JSON.stringify(entry) + '\n';
const callLine = (id, name, input, more) => line({ type: 'assistant', cwd: '/work', timestamp: iso(NOW), message: { content: [{ type: 'tool_use', id, name, input }] }, ...more });
const resultLine = (id, ms, block = {}, more = {}) => line({ type: 'user', timestamp: iso(ms), message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok', ...block }] }, ...more });
/** A call and its result. */
const done = (id, name, file, ms = NOW, block, more) => callLine(id, name, { [name === 'NotebookEdit' ? 'notebook_path' : 'file_path']: file }) + resultLine(id, ms, block, more);

function folder(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-files-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}
const brief = (reader) => reader.calls.map((c) => [c.id, c.kind, path.basename(c.path)]);

test('it finds what each file tool did, and leaves out what failed, was refused or still waits', (t) => {
  const file = path.join(folder(t), 't.jsonl');
  fs.writeFileSync(file, [
    done('r', 'Read', '/work/a.js'),
    done('c', 'Write', '/work/new.js', NOW, {}, { toolUseResult: { type: 'create' } }),
    done('c2', 'Write', '/work/new2.js', NOW, { content: 'File created successfully at: /work/new2.js' }),
    done('w', 'Write', '/work/a.js', NOW, {}, { toolUseResult: { type: 'update' } }),
    done('e', 'Edit', 'rel.js'),
    done('m', 'MultiEdit', '/work/a.js'),
    done('n', 'NotebookEdit', '/work/n.ipynb'),
    done('no', 'Edit', '/work/refused.js', NOW, { is_error: true }),
    done('nr', 'Read', '/work/missing.js', NOW, { is_error: true }),
    callLine('wait', 'Edit', { file_path: '/work/waits.js' }),
    done('b', 'Bash', '/work/bash.js'),
    done('odd', 'Edit', { a: 1 }),
    done('e', 'Edit', 'rel.js'), // the same line again
    line({ type: 'user', message: { content: `{"type":"tool_use","name":"Edit","id":"quoted"}` } }),
    '{"type":"assistant","tool_use" broken\n',
  ].join(''));
  const reader = createFileCalls(file);
  assert.equal(reader.read(), true);
  assert.deepEqual(brief(reader), [['r', 'read', 'a.js'], ['c', 'create', 'new.js'], ['c2', 'create', 'new2.js'], ['w', 'write', 'a.js'],
    ['e', 'edit', 'rel.js'], ['m', 'edit', 'a.js'], ['n', 'edit', 'n.ipynb']]);
  assert.equal(reader.calls[4].path, path.normalize('/work/rel.js'));
});

test('several calls in one line and their results in one line', (t) => {
  const file = path.join(folder(t), 't.jsonl');
  const use = (id, name, f) => ({ type: 'tool_use', id, name, input: { file_path: f } });
  const res = (id, is_error) => ({ type: 'tool_result', tool_use_id: id, is_error, content: 'x' });
  fs.writeFileSync(file, line({ type: 'assistant', message: { content: [use('1', 'Read', '/a'), use('2', 'Edit', '/b'), use('3', 'Read', '/c')] } })
    + line({ type: 'user', timestamp: iso(NOW), message: { content: [res('1', true), res('2', false), res('3')] } }));
  const reader = createFileCalls(file);
  reader.read();
  assert.deepEqual(reader.calls.map((c) => [c.id, c.ms]), [['2', NOW], ['3', NOW]]);
});

test('it reads only what is new, holds a half line back, and starts again on another file', (t) => {
  const file = path.join(folder(t), 't.jsonl');
  const edit = callLine('2', 'Edit', { file_path: '/b' }), result = resultLine('2', NOW);
  fs.writeFileSync(file, done('1', 'Edit', '/a') + edit + result.slice(0, 30));
  const reader = createFileCalls(file);
  reader.read();
  assert.deepEqual(brief(reader).map((c) => c[0]), ['1']);
  const before = reader.bytesRead;
  fs.appendFileSync(file, result.slice(30));
  assert.equal(reader.read(), true);
  assert.equal(reader.bytesRead - before, result.length);
  assert.deepEqual(brief(reader).map((c) => c[0]), ['1', '2']);
  assert.equal(reader.read(), false);
  fs.writeFileSync(file, done('9', 'Edit', '/z'.repeat(400)) + done('10', 'Edit', '/y'.repeat(400)));
  assert.equal(reader.read(), true);
  assert.deepEqual(brief(reader).map((c) => c[0]), ['9', '10']);
});

test('with a time to begin at it reads the end of a long transcript only', (t) => {
  const file = path.join(folder(t), 't.jsonl');
  const filler = (ms) => line({ type: 'user', timestamp: iso(ms), message: { content: 'x'.repeat(100000) } });
  let text = done('old', 'Edit', '/a', NOW - 90 * 60 * MIN);
  for (let i = 0; i < 80; i++) text += filler(NOW - (80 - i) * 60 * MIN);
  fs.writeFileSync(file, text + done('new', 'Edit', '/b', NOW));
  const reader = createFileCalls(file);
  reader.read({ since: NOW - 5 * 60 * MIN });
  assert.deepEqual([brief(reader).map((c) => c[0]), reader.whole], [['new'], false]);
  assert.ok(reader.bytesRead < text.length / 2, String(reader.bytesRead));
  // One nobody wrote in since then is not read at all, but what comes next is.
  fs.utimesSync(file, NOW / 1000 - 86400, NOW / 1000 - 86400);
  const resting = createFileCalls(file);
  resting.read({ since: NOW - MIN });
  assert.equal(resting.calls.length + resting.bytesRead, 0);
  fs.appendFileSync(file, done('next', 'Edit', '/c'));
  resting.read();
  assert.deepEqual(brief(resting).map((c) => c[0]), ['next']);
});

// --- The thread ---

const ID = (n) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;

function thread(t) {
  const root = folder(t);
  const posts = [], timers = [];
  let now = NOW;
  const { handle, known } = createFilesOfSessions({
    post: (msg) => posts.push(JSON.parse(JSON.stringify(msg))), now: () => now,
    setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.at(-1); }, clearTimer: (timer) => { if (timer) timers.splice(timers.indexOf(timer), 1); },
  });
  const dir = (id) => path.join(root, 'F', id);
  const write = (id, text, agent = '') => {
    const relative = path.join('F', id + (agent ? path.join('/', 'subagents', agent) : '') + '.jsonl');
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, text);
    fs.utimesSync(file, now / 1000, now / 1000);
    return { id, dir: dir(id), file, relative };
  };
  return {
    root, posts, timers, write, known,
    running: (...ids) => handle({ type: 'running', sessions: ids.map((id) => ({ id, dir: dir(id) })) }),
    changed: (...transcripts) => handle({ type: 'changed', transcripts }),
    async list(id) { await handle({ type: 'list', ask: 1, id, dir: dir(id) }); return posts.pop().list.files; },
    pass(ms) { now += ms; },
    overlaps: () => posts.filter((p) => p.type === 'overlaps').at(-1)?.overlaps,
  };
}
const [A, B, C] = [ID('a'), ID('b'), ID('c')];

test('a list has every file once, newest first, with the files of the agents', async (t) => {
  const h = thread(t);
  const a = path.join(h.root, 'a.js'), b = path.join(h.root, 'b.js'), c = path.join(h.root, 'c.js');
  h.write(A, done('1', 'Read', a, NOW - 9 * MIN) + done('2', 'Edit', a, NOW - 8 * MIN) + done('3', 'Edit', a, NOW - 7 * MIN) + done('4', 'Read', c, NOW));
  h.write(A, done('5', 'Write', b, NOW - 5 * MIN, {}, { toolUseResult: { type: 'create' } }), 'agent-x1');
  h.write(A, done('6', 'Read', a, NOW - 2 * MIN), 'workflows/wf_1/agent-y2');
  const files = await h.list(A);
  assert.deepEqual(files.map((f) => [path.basename(f.path), f.counts, f.changed, f.changedByAgent, f.agent]), [
    ['c.js', { read: 1 }, false, false, false],
    ['a.js', { read: 2, edit: 2 }, true, false, true],
    ['b.js', { create: 1 }, true, true, true],
  ]);
  assert.equal(files[1].changedMs, NOW - 7 * MIN);
  assert.deepEqual(files[1].events.map((e) => [e.id, e.agentKey]), [['6', 'wf_1/agent-y2'], ['3', null], ['2', null], ['1', null]]);
  assert.equal(files[2].events[0].agentKey, 'agent-x1');
  assert.deepEqual(await h.list(C), []);
});

test('two running sessions that change one file are told of each other, for an hour', async (t) => {
  const h = thread(t);
  const file = path.join(h.root, 'a.js');
  h.write(A, done('1', 'Edit', file, NOW - 3 * 60 * MIN));
  h.write(B, done('2', 'Read', file, NOW - MIN));
  await h.running(A, B);
  assert.equal(h.overlaps(), undefined, 'reading is no change');
  await h.changed(h.write(B, done('3', 'Edit', file, NOW), 'agent-x'));
  assert.deepEqual(h.overlaps(), { [A]: [{ path: file, others: [{ sessionId: B, ms: NOW }] }] }, 'A\'s own change is older than an hour');
  assert.deepEqual(h.posts.find((p) => p.type === 'touched').ids, [B]);
  await h.changed(h.write(A, done('4', 'Edit', file, NOW)));
  assert.deepEqual(Object.keys(h.overlaps()).sort(), [A, B]);
  assert.deepEqual((await h.list(B))[0].others, [{ sessionId: A, ms: NOW }]);
  h.pass(RECENT_MS + 1);
  h.timers[0].fn();
  assert.deepEqual(h.overlaps(), {});
  assert.equal(h.timers.length, 0);
});

test('a session that has ended does not count, and one that is only looked at is told of the others', async (t) => {
  const h = thread(t);
  const file = path.join(h.root, 'a.js');
  for (const [id, call] of [[A, '1'], [B, '2']]) h.write(id, done(call, 'Edit', file, NOW));
  await h.running(A, B);
  assert.equal(Object.keys(h.overlaps()).length, 2);
  await h.running(A);
  assert.deepEqual(h.overlaps(), {});
  assert.deepEqual((await h.list(B))[0].others.map((o) => o.sessionId), [A]);
  assert.deepEqual((await h.list(A))[0].others, []);
});

test('a fork begins with the calls of the session it comes from: they are not its own', async (t) => {
  const h = thread(t);
  const file = path.join(h.root, 'a.js');
  const said = done('1', 'Edit', file, NOW);
  h.write(A, said);
  await new Promise((resolve) => setTimeout(resolve, 20)); // born later
  h.write(B, said);
  await h.running(A, B);
  assert.equal(h.overlaps(), undefined);
  assert.equal((await h.list(B))[0].others.length, 1, 'its panel says that the other one changed the file');
  await h.changed(h.write(B, done('2', 'Edit', file, NOW)));
  assert.deepEqual(Object.keys(h.overlaps()).sort(), [A, B]);
});

test('the same path in two worktrees is two files', async (t) => {
  const h = thread(t);
  h.write(A, done('1', 'Edit', path.join(h.root, 'one', 'a.js')));
  h.write(B, done('2', 'Edit', path.join(h.root, 'two', 'a.js')));
  await h.running(A, B);
  assert.equal(h.overlaps(), undefined);
});

test('the thread runs for days: of the sessions that do not run it keeps only those a page asked for last', async (t) => {
  const h = thread(t);
  const ids = Array.from({ length: 12 }, (_, n) => ID(n.toString(16)));
  const written = ids.map((id) => h.write(id, done(`call-${id}`, 'Edit', '/work/a.js')));
  await h.running(ids[0], ids[1]);
  for (const id of ids.slice(2)) assert.equal((await h.list(id)).length, 1);
  assert.deepEqual(h.known(), [ids[0], ids[1], ...ids.slice(-ASKED_KEPT)]);
  assert.equal((await h.list(ids[2])).length, 1, 'one that was let go of is read again');

  // The last lines of a session can be told of after its end.
  await h.running(ids[1]);
  for (const one of written.slice(2, 9)) await h.changed(one);
  assert.equal(h.known().length, 1 + ASKED_KEPT);
  assert.ok(h.known().includes(ids[1]), 'one that runs stays');
});
