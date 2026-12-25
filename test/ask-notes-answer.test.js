'use strict';
// The Claude process that answers questions to the notes (ask-notes-answer.js): one that is reused, ends
// when it is not needed, and never leaves a question without an end. The program is a stand-in.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { EventEmitter } = require('events');
const { createAnswerer, argsFor, RECYCLE_AFTER, SILENT_MS, IDLE_MS } = require('../ask-notes-answer');

const tick = async () => { for (let i = 0; i < 5; i++) await new Promise(setImmediate); };

function setup({ byHand = false, launch, ...more } = {}) {
  const h = { vetoes: 0, told: [], children: [], ended: [], forgotten: [], logged: [], isHalted: false, timers: [], prepared: [], used: [] };
  const spawn = (file, args, options) => {
    const child = Object.assign(new EventEmitter(), { pid: undefined, file, args, options, written: [], stdout: new EventEmitter(), stderr: new EventEmitter() });
    child.stdin = Object.assign(new EventEmitter(), { write: (text) => child.written.push(JSON.parse(text).message.content) });
    child.begin = () => { child.pid = 100 + h.children.length; child.emit('spawn'); };
    child.say = (...events) => child.stdout.emit('data', Buffer.from(events.map((event) => JSON.stringify(event) + '\n').join('')));
    child.answer = (text, more) => child.say({ type: 'assistant', message: { content: [{ type: 'text', text }] }, ...more }, { type: 'result', is_error: !!more?.error });
    h.children.push(child);
    if (!byHand) setImmediate(child.begin);
    return child;
  };
  const note = (level) => (text) => h.logged.push(`${level} ${text}`);
  h.answerer = createAnswerer({
    launch: launch || ((args) => ({ file: 'claude', args })), spawn, env: { A: '1' }, record: { dir: 'registry' }, log: { info: note('info'), warn: note('warn') },
    end: (child) => h.ended.push(child.pid), forget: (pid) => h.forgotten.push(pid), haltedNow: () => h.isHalted, tell: (event) => h.told.push(event), used: (spent) => h.used.push(spent), vetoed: () => { h.vetoes += 1; },
    later: (fn, ms) => { const one = setTimeout(() => {}, 0); h.timers.push({ one, fn, ms }); return one; }, sayMs: 1, ...more,
  });
  /** What a timer of this length would do, the one set last. */
  h.after = (ms) => h.timers.findLast((timer) => timer.ms === ms).fn();
  h.ask = async (askId, more) => {
    h.answerer.ask({
      askId, question: `q${askId}`, folder: '/kb', model: 'small', isFollowUp: false, nameOf: (file) => file,
      isThere: async () => !h.isGone, sourcesOf: async (block) => (block ? [{ path: 'a', n: 1, to: 1 }] : []),
      prepare: async ({ given, before, earlier }) => {
        h.prepared.push({ given: [...given.keys()], before, earlier: [...earlier.keys()] });
        const notes = ['a.md', 'b.md'].map((file) => ({ path: file, version: 1, lines: [1], matches: [1] }));
        return { message: `m${askId}`, gave: notes, notes };
      }, ...more,
    });
    await tick();
    return h.children.at(-1);
  };
  h.kinds = (askId) => h.told.filter((event) => event.askId === askId).map((event) => event.kind);
  return h;
}

test('it may only read, only in the folder, and never past the permissions', () => {
  const args = argsFor('small');
  for (const flag of ['-p', '--restricted', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence', '--verbose']) assert.ok(args.includes(flag), flag);
  assert.deepEqual(args.slice(-4), ['--tools', 'Read', '--allowedTools', 'Read(./**)']);
  assert.deepEqual([args[args.indexOf('--model') + 1], args[args.indexOf('--effort') + 1]], ['small', 'medium']);
  assert.doesNotMatch(args.join(' '), /dangerously|bypass|--safe-mode|--bare/);
});

test('a question: the notes that are read, the text as it comes, the answer with its sources', async () => {
  const h = setup();
  const child = await h.ask(1);
  assert.deepEqual(child.written, ['m1']);
  assert.deepEqual([child.options.cwd, child.options.env.A, child.options.windowsHide, child.options.record.dir, child.options.record.tag], ['/kb', '1', true, 'registry', 'ask-notes-warm']);
  child.say({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'It is ' } } });
  h.after(1);
  child.say({ type: 'assistant', message: { content: [{ type: 'text', text: 'Let me look.' }, { type: 'tool_use', name: 'Read', input: { file_path: 'c.md' } }] } });
  child.answer('It is blue.\n\nSources:\n- a.md:1');
  await tick();
  assert.deepEqual(h.told, [
    { askId: 1, kind: 'reading', count: 2 }, { askId: 1, kind: 'text', text: 'It is' }, { askId: 1, kind: 'reading', count: 3 },
    { askId: 1, kind: 'done', text: 'It is blue.', sources: [{ path: 'a', n: 1, to: 1 }], found: true },
  ]);
});

test('what a question cost is told once, also of one that was stopped', async () => {
  const h = setup();
  const usage = { input_tokens: 900, output_tokens: 3 };
  const child = await h.ask(1);
  child.say({ type: 'assistant', message: { id: 'a', usage, content: [{ type: 'text', text: 'Blue.' }] } }, { type: 'result', usage: { ...usage, output_tokens: 50 }, total_cost_usd: 0.25 });
  await tick();
  await h.ask(2, { isFollowUp: true });
  child.say({ type: 'assistant', message: { id: 'b', usage, content: [{ type: 'text', text: 'Green' }] } });
  h.answerer.stop(2);
  h.answerer.end();
  assert.deepEqual(h.used.map((one) => [one.model, one.input, one.output]), [['small', 900, 50], ['small', 900, 3]]);
  assert.equal(h.used[0].usd, 0.25);
  // Stopped before it said how much it read: about what was sent.
  const soon = setup();
  await soon.ask(1);
  soon.answerer.stop(1);
  assert.ok(soon.used[0].input > 100, JSON.stringify(soon.used));
});

test('a follow-up goes to the same process, a new question to a fresh one', async () => {
  const h = setup();
  (await h.ask(1)).answer('one');
  await tick();
  (await h.ask(2, { isFollowUp: true })).answer('two');
  await tick();
  assert.equal(h.children.length, 1);
  assert.deepEqual(h.prepared[1], { given: ['a.md', 'b.md'], before: [], earlier: [] }, 'it knows what it was asked');
  await h.ask(3);
  assert.deepEqual([h.children.length, h.ended, h.prepared[2]], [2, [100 + 1], { given: [], before: [], earlier: [] }]);
});

test('a follow-up after the process has gone, or with another model, tells what came before', async () => {
  const h = setup();
  (await h.ask(1)).answer('one');
  await tick();
  h.after(IDLE_MS);
  assert.equal(h.answerer.isRunning(), false);
  const before = [{ question: 'q1', answer: 'one' }];
  (await h.ask(2, { isFollowUp: true })).answer('two');
  await tick();
  assert.deepEqual(h.prepared[1], { given: [], before, earlier: ['a.md', 'b.md'] }, 'and which notes it was from');
  await h.ask(3, { isFollowUp: true, model: 'large' });
  assert.deepEqual(h.prepared[2].before, [...before, { question: 'q2', answer: 'two' }]);
  await h.ask(4, { isFollowUp: true, model: 'large', folder: '/other' });
  assert.deepEqual([h.prepared[3].before, h.prepared[3].earlier], [[], []], 'nothing of one folder is told to another');
});

test('a follow-up that brings no new note still says how many it is from; lines that were given add up', async () => {
  const h = setup();
  let given;
  const prepare = (gave, notes) => async (known) => { given = known.given; return { message: 'm', gave, notes }; };
  const note = (lines, version = 1) => ({ path: 'a.md', version, lines });
  const asked = [{ path: 'a.md', matches: [1] }];
  (await h.ask(1, { prepare: prepare([note([1, 2])], asked) })).answer('one');
  await tick();
  (await h.ask(2, { isFollowUp: true, prepare: prepare([note([9])], asked) })).answer('two');
  await tick();
  assert.deepEqual([...given.get('a.md').lines], [1, 2, 9]);
  (await h.ask(3, { isFollowUp: true, prepare: prepare([], []) })).answer('three');
  await tick();
  assert.deepEqual(h.told.filter((event) => event.kind === 'reading').map((event) => event.count), [1, 1, 1]);
  await h.ask(4, { isFollowUp: true, prepare: prepare([note([5], 2)], asked) });
  assert.deepEqual([...given.get('a.md').lines], [5], 'the note was changed meanwhile');
});

test('it is recycled before its conversation grows without bound', async () => {
  const h = setup();
  for (let i = 1; i <= RECYCLE_AFTER + 1; i++) { (await h.ask(i, { isFollowUp: i > 1 })).answer('x'); await tick(); }
  assert.equal(h.children.length, 2);
  assert.equal(h.prepared.at(-1).before.length, 6);
});

test('a new question ends the one before, a stop ends it, and what comes after is not heard', async () => {
  const h = setup();
  const first = await h.ask(1);
  const second = await h.ask(2);
  first.answer('late');
  first.emit('exit', 0);
  await tick();
  assert.deepEqual([h.kinds(1), h.kinds(2)], [['reading', 'stopped'], ['reading']]);
  h.answerer.stop(1);
  assert.equal(h.kinds(2).length, 1, 'the number of an old question stops nothing');
  h.answerer.stop(2);
  second.answer('late');
  await tick();
  assert.deepEqual(h.kinds(2), ['reading', 'stopped']);
  assert.deepEqual([h.ended.length, h.answerer.isRunning()], [2, false]);
});

test('a process that is not there yet when it is stopped ends as soon as it is', async () => {
  const h = setup({ byHand: true });
  const child = await h.ask(1);
  h.answerer.stop(1);
  assert.deepEqual([h.kinds(1).at(-1), h.ended], ['stopped', []]);
  child.begin();
  assert.deepEqual([h.ended, child.written], [[101], []]);
});

test('a minute of silence, five minutes in all, and a process that dies end it with a sentence', async () => {
  const h = setup();
  await h.ask(1);
  h.after(SILENT_MS);
  await h.ask(2);
  h.after(5 * 60_000);
  const child = await h.ask(3);
  child.stderr.emit('data', 'out of memory');
  child.emit('exit', 1);
  assert.deepEqual(h.told.filter((event) => event.kind === 'failed').map((event) => event.error), [
    'Claude has said nothing for a minute.', 'The answer took more than 5 minutes.', 'Claude Code ended before the answer was there. It said: out of memory']);
  assert.deepEqual([h.ended.length, h.forgotten], [2, [103]]);
});

test('the minute begins again with all that is said, and the ten minutes with each answer', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = setup({ later: undefined });
  const child = await h.ask(1);
  for (let i = 0; i < 4; i++) {
    t.mock.timers.tick(50_000);
    child.say({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'more ' } } });
  }
  t.mock.timers.tick(59_000);
  assert.equal(h.kinds(1).at(-1), 'text', '259 seconds, and never a minute of silence');
  t.mock.timers.tick(1000);
  assert.equal(h.told.at(-1).error, 'Claude has said nothing for a minute.');
  for (const askId of [2, 3]) {
    (await h.ask(askId, { isFollowUp: true })).answer('x');
    await tick();
    t.mock.timers.tick(599_000);
    assert.equal(h.answerer.isRunning(), true);
  }
  t.mock.timers.tick(1000);
  assert.equal(h.answerer.isRunning(), false);
});

test('an answer that is there is not lost when the process ends right after it', async () => {
  const h = setup();
  let go;
  const child = await h.ask(1, { sourcesOf: () => new Promise((resolve) => { go = resolve; }) });
  child.answer('blue');
  child.emit('exit', 0);
  go([]);
  await tick();
  assert.deepEqual(h.told.at(-1), { askId: 1, kind: 'done', text: 'blue', sources: [], found: true });
});

test('a limit, a missing login and other words of the program', async () => {
  const h = setup();
  const said = async (askId, text, error) => { (await h.ask(askId)).answer(text, { error }); await tick(); const { kind, askId: _no, ...rest } = h.told.at(-1); return rest; };
  assert.deepEqual(await said(1, "You've hit your session limit \u00b7 resets 3:45pm (Europe/Berlin)", 'rate_limit'), { error: "Claude Code said: You've hit your session limit \u00b7 resets 3:45pm (Europe/Berlin)", isLimit: true, isLogin: false });
  assert.deepEqual(await said(2, 'Not logged in \u00b7 Please run /login', 'authentication_failed'), { error: 'Claude Code is not signed in. Type /login in a session, then try again.', isLimit: false, isLogin: true });
  assert.deepEqual(await said(3, 'API Error: 529 Overloaded', 'server_error'), { error: 'Claude Code said: API Error: 529 Overloaded', isLimit: false, isLogin: false });
  assert.equal((await said(4, '', undefined)).error, 'Claude gave no answer.');
});

test('an error after the first words of an answer says what went wrong, and not what was answered', async () => {
  const h = setup();
  const said = async (askId, ...events) => {
    const child = await h.ask(askId);
    child.say({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'To sign in, type /login. You have hit your session limit' } } }, ...events);
    await tick();
    const { error, isLimit, isLogin } = h.told.at(-1);
    return [error, isLimit, isLogin];
  };
  const words = 'To sign in, type /login. You have hit your session limit';
  assert.deepEqual(await said(1, { type: 'result', is_error: true, errors: ['out of turns'] }), ['Claude Code said: out of turns', false, false]);
  assert.deepEqual(await said(2, { type: 'result', is_error: true, result: words }), ['Claude Code ended the answer with an error and did not say which.', false, false]);
  assert.deepEqual(await said(3, { type: 'assistant', error: 'server_error', message: { content: [{ type: 'text', text: 'API Error: 500' }] } }, { type: 'result', is_error: true, result: 'API Error: 500' }), ['Claude Code said: API Error: 500', false, false]);
  assert.deepEqual(await said(4, { type: 'result', is_error: true, result: 'Not logged in' }), ['Claude Code is not signed in. Type /login in a session, then try again.', false, true]);
});

test('all starts are stopped: before, while it starts, and while it answers', async () => {
  const h = setup({ byHand: true });
  h.isHalted = true;
  await h.ask(1);
  assert.equal(h.children.length, 0);
  h.isHalted = false;
  const child = await h.ask(2);
  h.isHalted = true;
  child.begin();
  assert.deepEqual([h.ended, child.written], [[101], []]);
  h.isHalted = false;
  const next = await h.ask(3);
  next.begin();
  h.isHalted = true;
  next.emit('exit', null);
  assert.deepEqual(h.told.filter((event) => event.kind === 'failed').map((event) => event.error), Array(3).fill('All starts are stopped, so Claude is not asked.'));
  assert.equal(h.vetoes, 2, 'the third was asked already');
  assert.ok(h.used.at(-1).input > 0, 'and what was sent to it was paid');
});

test('a program that is not there, cannot start or cannot be recorded', async () => {
  const none = setup({ launch: () => ({ error: 'Claude Code was not found on this computer.' }) });
  await none.ask(1);
  assert.equal(none.told[0].error, 'Claude Code was not found on this computer.');
  const h = setup({ byHand: true });
  (await h.ask(1)).emit('error', Object.assign(new Error('x'), { code: 'ENOENT' }));
  (await h.ask(2)).emit('error', Object.assign(new Error('x'), { code: 'NOT_RECORDED' }));
  assert.match(h.told.at(-1).error, /list of running programs/);
  assert.deepEqual(h.told.filter((event) => event.kind === 'failed').length, 1, 'the first was not waited for any more');
  for (const [isGone, words] of [[false, 'Claude Code could not be started.'], [true, 'This folder does not answer now.']]) {
    h.isGone = isGone;
    (await h.ask(3)).emit('error', Object.assign(new Error('x'), { code: 'ENOENT' }));
    await tick();
    assert.equal(h.told.at(-1).error, words);
  }
  assert.equal(h.answerer.isRunning(), false);
});

test('letters cut in two, half lines and other output are put together or passed over', async () => {
  const h = setup();
  const child = await h.ask(1);
  const bytes = Buffer.from(`no json\nnull\n5\n${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'größer 完了' }, null] } })}\n${JSON.stringify({ type: 'result', is_error: false })}\n`);
  for (const byte of bytes) child.stdout.emit('data', Buffer.from([byte]));
  await tick();
  assert.equal(h.told.at(-1).text, 'größer 完了');
});

test('nothing of a question or an answer is logged, and nothing starts after the end', async () => {
  const h = setup();
  const child = await h.ask(1, { question: 'secretword' });
  child.stderr.emit('data', 'secretword');
  child.answer('secretword', { error: 'server_error' });
  await tick();
  h.answerer.close();
  await h.ask(2);
  assert.equal(h.children.length, 1);
  assert.ok(h.logged.length > 1);
  assert.doesNotMatch(h.logged.join('\n'), /secretword|q2/);
});
