'use strict';
// The list of tasks of a running session (session-tasks.js, session-tasks-read.js),
// read from transcripts in a folder of their own.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSessionTasks, FIRST_STEP, NO_LIST_BYTES } = require('../session-tasks');
const { TEXT_MOST, LISTED_MOST } = require('../session-tasks-read');

let n = 0;
const AT = '2026-12-01T10:00:00.000Z';
// The lines as Claude Code 2.1 writes them, without what nobody reads.
const said = (content, more) => ({ type: 'assistant', isSidechain: false, message: { role: 'assistant', content: [content] }, timestamp: AT, ...more });
const answer = (text = 'Done.') => said({ type: 'text', text });
const typed = (text, more) => ({ type: 'user', isSidechain: false, message: { role: 'user', content: text }, timestamp: AT, ...more });
function call(name, input, toolUseResult, { fails = false, ...more } = {}) {
  const id = `toolu_${++n}`;
  return [said({ type: 'tool_use', id, name, input }, more),
    { type: 'user', isSidechain: false, message: { role: 'user', content: [{ tool_use_id: id, type: 'tool_result', content: 'text', ...(fails && { is_error: true }) }] }, timestamp: AT, toolUseResult, ...more }];
}
const todo = (content, status = 'pending', activeForm = `Doing: ${content}`) => ({ content, status, activeForm });
const write = (todos, more) => call('TodoWrite', { todos }, { oldTodos: [], newTodos: todos }, more);
const create = (id, subject, more = {}) => call('TaskCreate', { subject, description: 'd', ...more }, { task: { id: String(id), subject } });
const update = (id, status, more = {}) => call('TaskUpdate', { taskId: String(id), status, ...more }, { success: true, taskId: String(id), updatedFields: ['status'] });
const filler = (bytes) => { const lines = [answer('x'.repeat(2000)), ...call('Read', { file_path: '/x' }, { file: 'y'.repeat(3000) }), typed('next')].map((line) => JSON.stringify(line) + '\n').join(''); return lines.repeat(Math.ceil(bytes / lines.length)); };

function rig(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-tasks-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'P'));
  const h = { changes: [], warnings: [], sessions: new Map([['a', { projectFolder: 'P' }]]) };
  h.start = () => {
    h.tasks = createSessionTasks({ projectsDir: dir, activeSessions: h.sessions, isSeen: () => !h.isHidden, onChange: (key) => { h.changes.push(key); if (h.breaks) throw new Error('no window'); }, log: { warn: (text) => h.warnings.push(text) } });
  };
  h.start();
  h.file = (id = 'a') => path.join(dir, 'P', `${id}.jsonl`);
  h.append = (id, ...lines) => fs.appendFileSync(h.file(id), lines.flat().map((line) => (typeof line === 'string' ? line : JSON.stringify(line) + '\n')).join(''));
  h.of = (key = 'a') => h.tasks.tasksOf(key, h.sessions.get(key));
  h.told = async (id = 'a') => { h.tasks.noteTranscript(path.join('P', `${id}.jsonl`)); await h.tasks.settled(); return h.of(); };
  h.write = async (...lines) => { h.append('a', ...lines); return h.told(); };
  h.says = () => { const now = h.of(); return now && `${now.done}/${now.total} ${now.doing}`; };
  return h;
}

test('TodoWrite: each call has the whole list, and the new one takes the place of the old', async (t) => {
  const h = rig(t);
  assert.equal(h.of(), null);
  await h.write(typed('go'), write([todo('Read', 'completed'), todo('Write tests', 'in_progress', 'Writing tests'), todo('Ship')]));
  assert.deepEqual(h.of(), {
    done: 1, total: 3, doing: 'Writing tests', turnsSince: 0, before: 0, more: 0,
    list: [{ text: 'Read', state: 'completed' }, { text: 'Write tests', state: 'in_progress' }, { text: 'Ship', state: 'pending' }],
  });
  await h.write(write([todo('Other', 'in_progress', '')]));
  assert.equal(h.says(), '0/1 Other');
  await h.write(write([]));
  assert.equal(h.of(), null);
  assert.deepEqual(h.changes, ['a', 'a', 'a']);
});

test('TaskCreate and TaskUpdate: the id is in the result; renamed, deleted, and with the names a model gives the fields', async (t) => {
  const h = rig(t);
  await h.write(create(1, 'Read', { activeForm: 'Reading' }), create(2, 'Write'), create(3, 'Ship'));
  assert.equal(h.says(), '0/3 ');
  await h.write(update(1, 'in_progress'));
  assert.equal(h.says(), '0/3 Reading');
  await h.write(update(1, 'completed'), call('TaskUpdate', { task_id: '2', status: 'in_progress', active_form: 'Writing' }, { success: true, taskId: '2' }), update(3, 'deleted'));
  assert.equal(h.says(), '1/2 Writing');
  await h.write(update(2, undefined, { subject: 'Write more', activeForm: 'Writing more' }));
  assert.deepEqual([h.says(), h.of().list[1].text], ['1/2 Writing more', 'Write more']);
});

test('a call that was refused, or has no result yet, changes nothing', async (t) => {
  const h = rig(t);
  await h.write(create(1, 'Read'));
  await h.write(write([todo('No')], { fails: true }), call('TaskUpdate', { taskId: '1', status: 'completed' }, { success: false, taskId: '1', error: 'x' }),
    update(9, 'completed'), call('TaskCreate', { subject: 'Blocked' }, 'Error: blocked', { fails: true }), create(2, 'Not yet')[0]);
  assert.equal(h.says(), '0/1 ');
});

test('once all is done the next task begins a new list', async (t) => {
  const h = rig(t);
  await h.write(create(1, 'Read'), create(2, 'Write'), update(1, 'completed'), update(2, 'completed'));
  assert.equal(h.says(), '2/2 ');
  await h.write(create(3, 'Next'));
  assert.equal(h.says(), '0/1 ');
});

test('TaskList says what there is, but is no work on the list', async (t) => {
  const h = rig(t);
  await h.write(create(1, 'Read', { activeForm: 'Reading' }), create(2, 'Write'), typed('and?'), answer());
  await h.write(call('TaskList', {}, { tasks: [{ id: '1', subject: 'Read', status: 'in_progress', blockedBy: [] }] }));
  assert.equal(h.says(), '0/1 Reading');
  assert.equal(h.of().turnsSince, 1);
});

test('the list of an agent does not count, nor text that only quotes a call', async (t) => {
  const h = rig(t);
  await h.write(write([todo('Agent')], { isSidechain: true }), typed(JSON.stringify(write([todo('Quoted')]))), answer(JSON.stringify(create(1, 'Quoted'))));
  assert.equal(h.of(), null);
  fs.mkdirSync(path.join(path.dirname(h.file()), 'a', 'subagents'), { recursive: true });
  h.tasks.noteTranscript(path.join('P', 'a', 'subagents', 'agent-x.jsonl'));
  await h.tasks.settled();
  assert.equal(h.of(), null);
});

test('the turns since it was touched: only what the user typed and Claude answered', async (t) => {
  const h = rig(t);
  await h.write(typed('go'), write([todo('Read', 'in_progress')]), answer());
  assert.equal(h.of().turnsSince, 0);
  await h.write(typed('note', { isMeta: true }), typed('<command-name>/cost</command-name>'), typed('<local-command-stdout>1 $</local-command-stdout>'), answer());
  assert.equal(h.of().turnsSince, 0);
  await h.write(typed('something else'));
  assert.equal(h.of().turnsSince, 0);
  await h.write(answer());
  assert.equal(h.of().turnsSince, 1);
  await h.write(typed([{ type: 'image', source: { data: 'x'.repeat(3 * 1024 * 1024) } }]), answer(), typed('more'), answer());
  assert.equal(h.of().turnsSince, 2);
  await h.write(typed('on'), call('Read', { file_path: '/x' }, {}), write([todo('Read', 'completed')]), answer());
  assert.equal(h.of().turnsSince, 0);
});

test('a list that a whole turn left alone is old from the next question on, not from its answer', async (t) => {
  const h = rig(t);
  await h.write(typed('go'), write([todo('Read', 'in_progress')]), answer(), typed('something else'), answer());
  assert.equal(h.of().turnsSince, 1);
  await h.write(typed('a third thing')); // it works now, and thinks for a minute before it writes
  assert.equal(h.of().turnsSince, 2);
  await h.write(write([todo('Read', 'completed'), todo('Write', 'in_progress')]));
  assert.equal(h.of().turnsSince, 0);
});

test('texts are one line and not endless, and a long list is cut but counted', async (t) => {
  const h = rig(t);
  await h.write(write([todo(`<b>a</b>\n\u202e  b\u0007${'\u{1f600}'.repeat(500)}`, 'in_progress', ''), ...Array.from({ length: LISTED_MOST + 9 }, (_, i) => todo(`t${i}`, 'completed'))]));
  const { list, more, total, done, doing } = h.of();
  assert.ok(list[0].text.startsWith('<b>a</b> b ') && [...doing].length === TEXT_MOST && doing.isWellFormed(), doing);
  assert.deepEqual([list.length, more, total, done], [LISTED_MOST, 10, LISTED_MOST + 10, LISTED_MOST + 9]);
});

test('of 300 tasks the windows get those around the one it works on', async (t) => {
  const h = rig(t);
  const many = (done, isWorking = true) => write(Array.from({ length: 300 }, (_, i) => todo(`t${i}`, i < done ? 'completed' : i === done && isWorking ? 'in_progress' : 'pending')));
  const range = () => { const { before, list, more } = h.of(); return [before, list[0].text, list.length, more]; };
  await h.write(many(150));
  assert.ok(h.of().list.some((task) => task.state === 'in_progress'));
  assert.deepEqual(range(), [130, 't130', LISTED_MOST, 70]);
  await h.write(many(150, false));
  assert.deepEqual(range(), [130, 't130', LISTED_MOST, 70], 'at rest: the first that is open');
  await h.write(many(5));
  assert.deepEqual(range(), [0, 't0', LISTED_MOST, 200]);
  await h.write(many(299));
  assert.deepEqual(range(), [200, 't200', LISTED_MOST, 0]);
  await h.write(many(300));
  assert.deepEqual(range(), [200, 't200', LISTED_MOST, 0]);
});

test('lines of another shape do no harm', async (t) => {
  const h = rig(t);
  await h.write(create(1, 'Read'), '{"name":"TodoWrite"\n', 'null "name":"TaskList"\n', '[1,"name":"TaskCreate"]\n', ...[null, 7, 'x', [], {}].flatMap((odd) => [
    ...call('TodoWrite', odd, odd), ...call('TodoWrite', { todos: odd }, odd), ...call('TaskCreate', odd, { task: odd }), ...call('TaskUpdate', odd, odd), ...call('TaskList', odd, { tasks: odd && [odd] }).slice(0, 1),
  ]), { type: 'assistant', message: null, x: '"name":"TodoWrite"' });
  assert.deepEqual(h.warnings, []);
  await h.write(write([null, 7, todo({}, 'odd', 3), todo('Fine')]));
  assert.deepEqual(h.of().list, [{ text: 'Task without a name', state: 'pending' }, { text: 'Fine', state: 'pending' }]);
});

test('a line that is cut off is read once it is whole, also when a letter was cut in two', async (t) => {
  const h = rig(t);
  const [first, second] = write([todo('Größe', 'in_progress', 'Größe')]).map((line) => Buffer.from(JSON.stringify(line) + '\n'));
  const at = first.indexOf(Buffer.from('ö')) + 1;
  fs.writeFileSync(h.file(), first.subarray(0, at));
  await h.told();
  fs.appendFileSync(h.file(), first.subarray(at));
  fs.appendFileSync(h.file(), second.subarray(0, 20));
  await h.told();
  assert.equal(h.of(), null);
  fs.appendFileSync(h.file(), second.subarray(20));
  await h.told();
  assert.equal(h.says(), '0/1 Größe');
});

test('after a restart the list is there again, read when the session is asked for', async (t) => {
  const h = rig(t);
  await h.write(create(1, 'Read'), create(2, 'Write'), update(1, 'completed'), typed('else'), answer());
  h.start();
  h.changes = [];
  assert.equal(h.of(), null);
  await h.tasks.settled();
  assert.deepEqual([h.says(), h.of().turnsSince, h.changes], ['1/2 ', 1, ['a']]);
  const had = h.tasks.bytesRead();
  h.of();
  await h.tasks.settled();
  assert.equal(h.tasks.bytesRead(), had);
});

test('after a restart a list that was only looked at near the end is as old as before', async (t) => {
  const h = rig(t);
  h.append('a', typed('go'), create(1, 'Read', { activeForm: 'Reading' }), update(1, 'in_progress'), answer(), typed('else'), answer(),
    filler(FIRST_STEP + 1e5), call('TaskList', {}, { tasks: [{ id: '1', subject: 'Read', status: 'in_progress', blockedBy: [] }] }), answer());
  h.of();
  await h.tasks.settled();
  assert.deepEqual([h.says(), h.of().turnsSince], ['0/1 Reading', 2]);
});

test('a window that cannot be told does not keep the other sessions from being read', async (t) => {
  const h = rig(t);
  h.sessions.set('b', { projectFolder: 'P' });
  for (const id of ['a', 'b']) h.append(id, create(1, 'Read'));
  h.breaks = true;
  h.of('a');
  h.of('b');
  await h.tasks.settled();
  assert.deepEqual([h.of('a').total, h.of('b').total, h.warnings.length], [1, 1, 2]);
});

test('/clear: the new transcript has no list. A fork goes on with its copy', async (t) => {
  const h = rig(t);
  await h.write(create(1, 'Read'), create(2, 'Write'), update(1, 'in_progress'));
  const move = async (from, to) => {
    const session = h.sessions.get(from);
    h.sessions.delete(from);
    h.sessions.set(to, session);
    session.realSessionId = to;
    h.of(to);
    await h.tasks.settled();
    return h.of(to);
  };
  fs.copyFileSync(h.file('a'), h.file('fork'));
  assert.equal((await move('a', 'fork')).doing, 'Read');
  h.append('cleared', typed('/clear'));
  assert.equal(await move('fork', 'cleared'), null);
  assert.equal(h.changes.at(-1), 'cleared');
  h.tasks.noteTranscript(path.join('P', 'a.jsonl')); // the old one is no session's now
  await h.tasks.settled();
  assert.equal(h.of('cleared'), null);
});

test('the windows are told of the list of a fork, though it is the one they had before', async (t) => {
  const h = rig(t);
  await h.write(create(1, 'Read'), update(1, 'in_progress'));
  const session = h.sessions.get('a');
  fs.copyFileSync(h.file('a'), h.file('fork'));
  h.sessions.clear();
  h.sessions.set('fork', session);
  session.realSessionId = 'fork';
  h.changes = [];
  assert.equal(h.of('fork'), null, 'main tells them of the new id at once, before its transcript is read');
  await h.tasks.settled();
  assert.deepEqual([h.changes, h.of('fork').doing], [['fork'], 'Read']);
});

test('a transcript that became shorter is read anew; a terminal and an ended session have no list', async (t) => {
  const h = rig(t);
  await h.write(typed('x'.repeat(5000)), create(1, 'Read'));
  fs.writeFileSync(h.file(), write([todo('New')]).map((line) => JSON.stringify(line) + '\n').join(''));
  await h.told();
  assert.equal(h.of().list[0].text, 'New');
  h.append('a', write([todo('Newer')]));
  h.tasks.recheck();
  await h.tasks.settled();
  assert.equal(h.of().list[0].text, 'Newer');
  h.sessions.get('a').exited = true;
  assert.equal(h.of(), null);
  h.sessions.set('t', { isPlainTerminal: true, projectFolder: 'P' });
  assert.equal(h.of('t'), null);
});

test('while no window is seen nothing is read, and what came meanwhile is read when one is', async (t) => {
  const h = rig(t);
  for (let i = 0; i < 20; i += 1) h.sessions.set(`s${i}`, { projectFolder: 'P' });
  await h.write(write([todo('Read', 'in_progress')]));
  const had = h.tasks.bytesRead();
  h.changes = [];
  h.isHidden = true;
  for (let i = 0; i < 20; i += 1) {
    h.append(`s${i}`, write([todo(`Of ${i}`)]));
    h.of(`s${i}`); // the taskbar asks for the signals all the time
    h.tasks.noteTranscript(path.join('P', `s${i}.jsonl`));
  }
  await h.write(write([todo('Read', 'completed')]));
  h.tasks.recheck();
  await h.tasks.settled();
  h.tasks.seen(); // a window came that is none of the app's
  await h.tasks.settled();
  assert.equal(h.tasks.bytesRead(), had);
  assert.equal(h.says(), '0/1 Doing: Read');
  h.isHidden = false;
  h.tasks.seen();
  await h.tasks.settled();
  assert.deepEqual([h.says(), h.of('s7').list[0].text, new Set(h.changes).size], ['1/1 ', 'Of 7', 21]);
  const all = h.tasks.bytesRead();
  h.tasks.seen();
  await h.tasks.settled();
  assert.equal(h.tasks.bytesRead(), all);
});

test('a fork made while no window is seen is told of when one is', async (t) => {
  const h = rig(t);
  await h.write(write([todo('Read', 'in_progress')]));
  h.isHidden = true;
  const session = h.sessions.get('a');
  h.sessions.clear();
  h.sessions.set('cleared', session);
  session.realSessionId = 'cleared';
  h.append('cleared', typed('/clear'));
  h.changes = [];
  assert.equal(h.of('cleared'), null, 'not the list of the old id');
  h.isHidden = false;
  h.tasks.seen();
  await h.tasks.settled();
  assert.deepEqual([h.of('cleared'), h.changes], [null, ['cleared']]);
});

test('100 MB: a list near the end is found there, one far back is put together, and none is given up on', async (t) => {
  const size = 100 * 1000 * 1000;
  for (const [what, before, after, says, most] of [
    ['TodoWrite near the end', [filler(size)], [write([todo('Read', 'in_progress', 'Reading')])], '0/1 Reading', FIRST_STEP + 1e6],
    ['tasks from the beginning on', [create(1, 'Read'), create(2, 'Write'), filler(size)], [update(1, 'completed')], '1/2 ', 2.4 * size],
    ['no list', [filler(size)], [], null, 1.4 * NO_LIST_BYTES],
  ]) {
    const h = rig(t);
    h.append('a', ...before, ...after);
    h.of();
    let longest = 0;
    let last = performance.now();
    let running = true;
    const watch = () => { const at = performance.now(); longest = Math.max(longest, at - last); last = at; if (running) setImmediate(watch); };
    watch();
    const from = performance.now();
    await h.tasks.settled();
    running = false;
    t.diagnostic(`${what}: ${Math.round(performance.now() - from)} ms, ${Math.round(h.tasks.bytesRead() / 1e6)} MB, the longest step ${longest.toFixed(1)} ms`);
    assert.equal(h.says(), says, what);
    assert.ok(h.tasks.bytesRead() <= most, `${what}: ${h.tasks.bytesRead()} bytes`);
    const had = h.tasks.bytesRead();
    await h.write(answer());
    assert.ok(h.tasks.bytesRead() - had < 1000);
    fs.rmSync(h.file());
  }
});

test('main.js: every way back on the screen has the missed lists read, and so has the slow look', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const [, names] = /for \(const name of \[([^\]]+)\]\) win\.on\(name, sessionTasks\.seen\)/.exec(src);
  assert.deepEqual(names.match(/\w+/g), ['show', 'restore', 'maximize', 'focus'], 'a minimized window that was maximized says only that');
  assert.match(src, /readStatuses: \(\) => \{ cliStatus\.readAgain\(\); sessionTasks\.seen\(\); \}/);
});
