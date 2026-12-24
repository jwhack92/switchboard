'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createSessionAnswer, READ_MS, QUIET_MS } = require('../session-answer');
const { createSessionSignals } = require('../session-signals');
const { cut, load } = require('../test-support/source-cut');

const ASKED = { kind: 'attention', text: 'Claude needs your permission' };
const BOX = { text: 'rm tide.txt', more: 0, choices: [{ n: 1, label: 'Yes' }, { n: 2, label: 'No' }], rest: false, key: 'rm tide.txt' };
const OTHER = { ...BOX, text: 'rm -rf /', key: 'rm -rf /' };
const settle = async () => { for (let i = 0; i < 20; i += 1) await null; };

/** Two windows; session a is shown in window 1, b in 2. read(id) is what a window reads on a screen. */
function boot() {
  const h = { warned: [], clock: 1000, sent: [], typed: [], screens: { a: BOX, b: BOX }, onRead: null, timers: [], handlers: {}, owners: new Map([['a', 1], ['b', 2]]) };
  h.sessions = new Map(['a', 'b'].map((id) => [id, { rendererAttached: true, outputMark: 5, projectPath: `/work/${id}` }]));
  h.a = h.sessions.get('a');
  h.signals = createSessionSignals({ activeSessions: h.sessions, stopStateOf: () => 'none', faults: () => [], now: () => h.clock, setTimer() {}, clearTimer() {}, statusFile: { knows: () => !!h.knows, look() {} } });
  const later = (fn, ms) => { const timer = { fn, at: h.clock + ms }; h.timers.push(timer); return timer; };
  h.advance = async (ms) => {
    const end = h.clock + ms;
    for (;;) {
      await settle();
      const [next] = h.timers.filter((t) => t.at <= end).sort((x, y) => x.at - y.at);
      if (!next) break;
      h.timers.splice(h.timers.indexOf(next), 1);
      h.clock = next.at;
      next.fn();
    }
    h.clock = end;
  };
  h.tell = (windowId, ...args) => h.handlers['question-read']({ windowId }, ...args);
  h.answers = createSessionAnswer({
    ipcMain: { handle: (name, fn) => { h.handlers[name] = fn; }, on: (name, fn) => { h.handlers[name] = fn; } },
    registry: {
      ownerId: (id) => h.owners.get(id) ?? null,
      windowIdOf: (event) => event.windowId,
      sendTo(windowId, channel, ...args) {
        h.sent.push([windowId, channel, ...args]);
        if (channel !== 'read-question') return;
        const [request, id] = args;
        h.lastRequest = request;
        if (h.onRead) { h.onRead(request, id, windowId); return; }
        queueMicrotask(() => h.tell(windowId, request, h.screens[id]));
      },
    },
    findSession: (id) => ({ id, session: h.sessions.get(id) || null }),
    signals: h.signals,
    write(session, data) { if (h.refuse) return false; h.typed.push([[...h.sessions].find(([, s]) => s === session)[0], data]); return true; },
    log: { info() {}, warn: (line) => h.warned.push(line) },
    versionOf: (session) => session.version ?? null,
    now: () => h.clock, setTimeout: later, clearTimeout: (timer) => { h.timers = h.timers.filter((t) => t !== timer); },
  });
  h.ask = (id) => h.signals.noteNeedsYou(h.sessions.get(id), id, ASKED.text);
  h.list = () => h.handlers['waiting-questions']({ windowId: 1 });
  h.answer = (wanted) => h.handlers['answer-question']({}, { sessionId: 'a', key: BOX.key, n: 1, ...wanted });
  return h;
}

test('the list has the sessions of every window, the one that waits longest first', async () => {
  const h = boot();
  h.ask('b');
  h.clock += 100;
  h.ask('a');
  const rows = await h.list();
  assert.deepEqual(rows.map((row) => [row.sessionId, row.since, row.windowId, row.text, row.answered]), [['b', 1000, 2, 'rm tide.txt', false], ['a', 1100, 1, 'rm tide.txt', false]]);
  assert.deepEqual(h.sent.map(([windowId, , , id]) => [windowId, id]), [[1, 'a'], [2, 'b']], 'each window is asked for its own');
});

test('a session that no window shows, a plain terminal and a window that says nothing: listed without choices', async () => {
  const h = boot();
  h.ask('a');
  h.ask('b');
  h.owners.delete('a');
  h.onRead = () => {};
  const list = h.list();
  await h.advance(READ_MS);
  assert.deepEqual((await list).map((row) => [row.sessionId, row.choices, row.key]), [['a', null, null], ['b', null, null]]);
  h.sent.length = 0;
  h.sessions.get('b').isPlainTerminal = true;
  assert.equal((await h.list()).length, 2);
  assert.deepEqual(h.sent, [], 'nobody is asked');
});

test('a press types the number, and only the number, into that session', async () => {
  const h = boot();
  h.ask('a');
  h.ask('b');
  assert.deepEqual(await h.answer({ sessionId: 'b', n: 2 }), { ok: true });
  assert.deepEqual(h.typed, [['b', '2']]);
});

test('the race: the question is another one when it is pressed', async () => {
  const h = boot();
  h.ask('a');
  h.screens.a = OTHER;
  assert.deepEqual(await h.answer(), { ok: false, why: 'The question has changed.' });
  h.screens.a = { ...BOX, choices: null, key: null };
  assert.equal((await h.answer()).ok, false, 'the box is half drawn');
  h.screens.a = { ...BOX, choices: [{ n: 2, label: 'No' }] };
  assert.equal((await h.answer()).ok, false, 'the choice is gone');
  assert.deepEqual(h.typed, []);
});

test('the race: output comes while the screen is read. It is read again, and counts as it is then', async () => {
  const h = boot();
  h.ask('a');
  let reads = 0;
  h.onRead = (request, id, windowId) => {
    reads += 1;
    if (reads === 1) h.a.outputMark += 1; // the next question is on its way to the window
    h.tell(windowId, request, reads === 1 ? BOX : OTHER);
  };
  const answer = h.answer();
  await h.advance(1000);
  assert.deepEqual(await answer, { ok: false, why: 'The question has changed.' });
  assert.equal(reads, 2);

  h.onRead = (request, id, windowId) => { h.a.outputMark += 1; h.tell(windowId, request, BOX); };
  const restless = h.answer();
  await h.advance(10000);
  assert.deepEqual(await restless, { ok: false, why: 'The screen of the session does not come to rest.' });
  assert.deepEqual(h.typed, []);
});

test('the race: somebody answers in the terminal at the same moment', async () => {
  const h = boot();
  h.ask('a');
  h.a._typedAt = h.clock - 10; // the key has gone out, the screen does not show it yet
  const answer = h.answer();
  await h.advance(QUIET_MS - 20);
  assert.equal(h.sent.length, 0, 'not even looked at');
  h.screens.a = OTHER;
  await h.advance(1000);
  assert.deepEqual(await answer, { ok: false, why: 'The question has changed.' });
  // The key comes while the screen is read.
  h.onRead = (request, id, windowId) => { h.a._typedAt = h.clock; h.signals.noteInput(h.a, 'a', '1'); h.tell(windowId, request, BOX); };
  assert.deepEqual(await h.answer(), { ok: false, why: 'The session no longer waits for an answer.' });
  assert.deepEqual(h.typed, []);
});

test('the race: the session ends, goes to another window or is stopped meanwhile', async () => {
  for (const [what, why] of [
    [(h) => { h.sessions.delete('a'); }, 'The session has ended.'],
    [(h) => { h.sessions.set('a', { ...h.a }); }, 'The session has ended.'],
    [(h) => { h.a.exited = true; }, 'The session has ended.'],
    [(h) => { h.refuse = true; }, 'The session takes no input now.'],
  ]) {
    const h = boot();
    h.ask('a');
    h.onRead = (request, id, windowId) => { what(h); h.tell(windowId, request, BOX); };
    assert.deepEqual(await h.answer(), { ok: false, why });
    assert.deepEqual(h.typed, []);
  }
  const h = boot();
  h.ask('a');
  h.onRead = (request, id, windowId) => { h.owners.set('a', 2); h.tell(windowId, request, windowId === 1 ? BOX : OTHER); };
  const moved = h.answer();
  await h.advance(1000);
  assert.deepEqual(await moved, { ok: false, why: 'The question has changed.' });
});

test('only the window that was asked can say what is on the screen, once, and not too late', async () => {
  const h = boot();
  h.ask('a');
  h.onRead = () => {};
  const answer = h.answer();
  await settle();
  h.tell(2, h.lastRequest, BOX);
  h.tell(null, h.lastRequest, BOX);
  h.tell(1, h.lastRequest + 1, BOX);
  await h.advance(READ_MS);
  assert.deepEqual(await answer, { ok: false, why: 'Its screen cannot be read. Open the session.' });
  h.tell(1, h.lastRequest, BOX);
  await h.advance(READ_MS);
  assert.deepEqual(h.typed, []);
  h.onRead = (request, id, windowId) => h.tell(windowId, request, { text: 'x', choices: 'all', key: BOX.key });
  assert.equal((await h.answer()).ok, false, 'not the form of an answer');
});

test('two presses at once, or from two windows, are one answer', async () => {
  const h = boot();
  h.ask('a');
  const [one, two] = await Promise.all([h.answer(), h.answer({ n: 2 })]);
  assert.deepEqual([one.ok, two], [true, { ok: false, why: 'Another answer is on its way into it.' }]);
  // Its screen still shows the box when the next press comes.
  h.clock += QUIET_MS;
  assert.deepEqual(await h.answer(), { ok: false, why: 'This question has an answer already.' });
  assert.equal((await h.list())[0].answered, true);
  assert.deepEqual(h.typed, [['a', '1']]);

  // It worked, and asks the very same thing again: that is a new question.
  h.signals.noteAnswered(h.a, 'a');
  h.clock += 10;
  h.ask('a');
  assert.deepEqual(await h.answer(), { ok: false, why: 'This question has an answer already.' }, 'nothing was printed yet: the old box');
  h.a.outputMark += 1;
  assert.deepEqual(await h.answer(), { ok: true });
});

test('the next question of the same wait can be answered', async () => {
  const h = boot();
  h.ask('a');
  assert.equal((await h.answer()).ok, true);
  h.clock += QUIET_MS;
  h.screens.a = OTHER;
  assert.equal((await h.list())[0].answered, false);
  assert.deepEqual(await h.answer({ key: OTHER.key, n: 2 }), { ok: true });
  assert.deepEqual(h.typed, [['a', '1'], ['a', '2']]);
});

test('a session that does not wait, and anything that is no answer, type nothing', async () => {
  const h = boot();
  assert.deepEqual(await h.answer(), { ok: false, why: 'The session no longer waits for an answer.' });
  h.ask('a');
  for (const wanted of [{ n: 0 }, { n: 10 }, { n: '1' }, { n: 1.5 }, { n: null }, { key: null }, { key: '' }, { sessionId: 7 }]) assert.equal((await h.answer(wanted)).ok, false);
  assert.equal((await h.handlers['answer-question']({}, null)).ok, false);
  assert.equal((await h.answer({ sessionId: 'gone' })).ok, false);
  assert.deepEqual(h.typed, []);
});

test('an open list is told once that it is old, and a closed one never', async () => {
  const h = boot();
  h.ask('a');
  h.answers.output(h.a);
  await h.advance(5000);
  assert.deepEqual(h.sent, [], 'no list was ever open');
  await h.list();
  h.sent.length = 0;
  h.answers.output(h.sessions.get('b')); // it does not wait
  await h.advance(5000);
  assert.deepEqual(h.sent, []);
  for (let i = 0; i < 50; i += 1) h.answers.output(h.a);
  await h.advance(5000);
  h.answers.output(h.a);
  await h.advance(5000);
  assert.deepEqual(h.sent, [[1, 'questions-changed']]);
});

test('who asked while the window of a session was loaded again is told once its text is there', async () => {
  const h = boot();
  h.ask('a');
  h.a.rendererAttached = false;
  assert.equal((await h.list())[0].text, '', 'nobody can read it');
  h.sent.length = 0;
  const main = {};
  load(cut('main.js', "ipcMain.on('history-in'", '// A page goes, by a reload or with its window'), { file: 'main.js', globals: {
    ipcMain: { on: (name, fn) => { main[name] = fn; } }, sessionAnswer: h.answers,
    resolveLiveSession: (id) => ({ id, session: h.sessions.get(id) }),
    registry: { isOwner: (id, windowId) => h.owners.get(id) === windowId, windowIdOf: (event) => event.windowId },
    sessionHandover: { isIn(session) { session.rendererAttached = true; } },
  } });
  main['history-in']({ windowId: 2 }, 'a', 1);
  await h.advance(5000);
  assert.deepEqual(h.sent, [], 'another window has nothing to say of it');
  main['history-in']({ windowId: 1 }, 'a', 1);
  await h.advance(5000);
  assert.deepEqual(h.sent, [[1, 'questions-changed']]);
  assert.equal((await h.list())[0].text, BOX.text);
});

test('a list that no window has, the one of the small window, is told once too, and by its function', async () => {
  const h = boot();
  h.ask('a');
  let told = 0;
  const tell = () => { told += 1; };
  assert.equal((await h.answers.list(tell))[0].key, BOX.key);
  for (let i = 0; i < 5; i += 1) h.answers.output(h.a);
  await h.advance(5000);
  h.answers.output(h.a);
  await h.advance(5000);
  assert.equal(told, 1);
  assert.deepEqual(h.sent.filter(([, channel]) => channel === 'questions-changed'), []);
});

test('a question of an unknown form is one line in the log for each version and part, without a word of the screen', () => {
  const h = boot();
  const tell = (windowId, ...args) => h.handlers['unknown-question']({ windowId }, ...args);
  h.a.version = '9.9.1';
  tell(1, 'a', 'hints');
  tell(1, 'a', 'hints');
  tell(2, 'b', 'hints');
  tell(1, 'a', 'choices');
  assert.deepEqual(h.warned, [
    '[answer] a question of Claude Code 9.9.1 has a form that is not known here: hints',
    '[answer] a question of Claude Code (version not known) has a form that is not known here: hints',
    '[answer] a question of Claude Code 9.9.1 has a form that is not known here: choices',
  ]);
  for (const args of [[2, 'a', 'top'], [1, 'a', 'rm tide.txt'], [1, 'a', null], [1, 'gone', 'top']]) tell(...args);
  assert.equal(h.warned.length, 3, 'another window, another word, a session that is gone');
});

test('two questions with the same words: an answer to the first, given late, does not go to the second', async () => {
  // It is answered in the terminal, and the same is asked again: after some work, or at once in the same wait (its status file decides).
  for (const again of [
    (h) => { h.signals.noteAnswered(h.a, 'a'); h.clock += 10; h.ask('a'); },
    (h) => { h.knows = true; h.signals.noteInput(h.a, 'a', '1'); },
  ]) {
    const h = boot();
    h.ask('a');
    const [{ asked }] = await h.list();
    again(h);
    h.a.outputMark += 1;
    assert.deepEqual(await h.answer({ asked }), { ok: false, why: 'The question has changed.' });
    const [now] = await h.list();
    assert.deepEqual(await h.answer({ asked: now.asked }), { ok: true });
    assert.deepEqual(h.typed, [['a', '1']]);
  }
});

test('a list read right after a key, with the old box still on the screen, is no list of the next question', async () => {
  const h = boot();
  h.knows = true;
  h.ask('a');
  h.signals.noteInput(h.a, 'a', '1');
  h.clock += 20;
  const [{ asked }] = await h.list();
  h.a.outputMark += 1; // the next one, in the same words
  assert.deepEqual(await h.answer({ asked }), { ok: false, why: 'The question has changed.' });
  assert.deepEqual(await h.answer({ asked: (await h.list())[0].asked }), { ok: true });

  // A key that did nothing: it holds nothing up for long.
  const still = boot();
  still.knows = true;
  still.ask('a');
  still.signals.noteInput(still.a, 'a', '9');
  still.clock += 5000;
  assert.deepEqual(await still.answer({ asked: (await still.list())[0].asked }), { ok: true });
});
