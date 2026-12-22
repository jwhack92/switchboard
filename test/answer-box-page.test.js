'use strict';
// public/answer-box.js: the page of the small window. What the keys may do and
// when, what follows an answer, and what happens to a text that was not sent.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { load, ROOT } = require('../test-support/source-cut');
const { keyPage } = require('../test-support/key-page');
const { ELEMENTS } = require('../test-support/page-elements');

const read = (name) => fs.readFileSync(path.join(ROOT, 'public', name), 'utf8');
const SOURCE = `${ELEMENTS}\n${read('question-card.js')}\n${read('answer-box.js')}`;
const settle = async () => { for (let i = 0; i < 60; i += 1) await null; };
const YES_NO = [{ n: 1, label: 'Yes' }, { n: 2, label: 'No' }];
const asks = (sessionId, more = {}) => ({ sessionId, kind: 'asks', since: 5, name: `Name ${sessionId}`, project: 'harbor',
  question: { sessionId, text: `ask ${sessionId}`, more: 0, choices: YES_NO, rest: false, key: `k-${sessionId}`, asked: '5:0', answered: false, ...more } });
const done = (sessionId, since = 6) => ({ sessionId, kind: 'done', since, name: `Name ${sessionId}`, project: 'harbor' });

async function boot(rows, { reply = { ok: true }, sent = { sent: true, why: '' } } = {}) {
  const page = keyPage();
  const { document, window, make } = page;
  const at = { page, rows, reply, sent, now: 100000, calls: [], heights: [], timers: [], words: 'It is painted.' };
  make('div', { className: 'ab-head' });
  const scroll = make('div', { className: 'ab-scroll' });
  make('div', { id: 'card-place', parent: scroll });
  const foot = make('div', { className: 'ab-foot' });
  for (const id of ['count', 'says', 'keys']) make('div', { id, parent: foot });
  for (const id of ['open', 'seen', 'next', 'close']) make('button', { id, className: 'ab-btn', parent: foot });
  document.getElementById = (id) => document.querySelector(`#${id}`);
  window.api = {
    onAnswerBox: (cb) => { at.tell = cb; }, ready() {}, height: (px) => at.heights.push(px),
    close: () => at.calls.push('close'), show: (id) => at.calls.push(`show ${id}`), seen: (id) => at.calls.push(`seen ${id}`),
    rows: async () => at.rows, words: async () => at.words,
    answerQuestion: async ({ sessionId, key, n, asked }) => { at.calls.push(`answer ${sessionId} ${key} ${n} ${asked}`); return at.reply; },
    send: async (id, text) => { at.calls.push(`send ${id} ${text}`); return at.sent; },
  };
  class Clock extends Date { static now() { return at.now; } }
  load(SOURCE, { file: 'public/answer-box.js', globals: {
    ...page.globals, console, Date: Clock, setTimeout: (fn, ms) => { const timer = { fn, ms }; at.timers.push(timer); return timer; },
    clearTimeout: (timer) => { at.timers = at.timers.filter((one) => one !== timer); },
    ScheduleRunText: { runTime: () => 'yesterday', clockTime: () => '9:00 AM' },
  } });
  at.id = (id) => document.getElementById(id);
  at.name = () => document.querySelector('.ab-name')?.textContent ?? '';
  at.field = () => document.querySelector('.ab-field');
  at.focus = () => document.activeElement;
  at.key = async (key, more) => { page.press(key, more); page.dispatch(document.activeElement, { type: 'keyup', key }); await settle(); };
  at.rest = (ms = 700) => { at.now += ms; };
  at.open = async () => { at.tell('open', rows.map(({ question, ...head }) => head)); await settle(); };
  at.change = async (next) => { at.rows = next; at.tell('changed'); await settle(); };
  await at.open();
  return at;
}

test('keys meant for the program before answer nothing, however many come; half a second after the last one they count', async () => {
  const at = await boot([asks('a')]);
  assert.ok(at.focus().className.includes('ab-card'), 'no answer has the keyboard');
  for (const key of ['1', 'Enter', 'Tab', 'ArrowDown', 'Enter', ' ', '1', 'Enter']) { at.rest(300); await at.key(key); }
  assert.deepEqual([at.calls, at.focus().className], [[], 'ab-card ab-asks']);
  at.rest(500);
  await at.key('2');
  assert.deepEqual([at.calls, at.focus().dataset.n], [[], 2], 'a number only goes there');
  at.rest(100);
  await at.key('Enter');
  assert.deepEqual(at.calls, ['answer a k-a 2 5:0']);
});

test('after an answer the next question comes, and the keys begin anew: a second Enter does not answer it', async () => {
  const at = await boot([asks('a'), asks('b')]);
  assert.equal(at.id('count').textContent, '1 of 2 waiting');
  at.rest();
  await at.key('1');
  at.rows = [asks('b')];
  await at.key('Enter');
  assert.equal(at.name(), 'Name b');
  assert.match(at.id('says').textContent, /^Name a: Sent: 1\. Yes\.$/);
  for (const key of ['1', 'Enter', 'Enter']) { at.rest(100); await at.key(key); }
  assert.equal(at.calls.length, 1);
  assert.ok(at.focus().className.includes('ab-card'));
});

test('a held Enter is one answer', async () => {
  const at = await boot([asks('a')]);
  at.rest();
  await at.key('1');
  await at.key('Enter', { repeat: true });
  assert.deepEqual(at.calls, []);
});

test('after the last one it says that nothing waits, and closes; what comes meanwhile stays', async () => {
  const at = await boot([asks('a')]);
  at.rest();
  await at.key('1');
  await at.key('Enter');
  assert.match(at.id('card-place').textContent, /Sent: 1\. Yes\. Nothing else waits for you\.$/);
  const over = () => at.timers.filter(({ ms }) => ms === 2000);
  assert.equal(over().length, 1);
  await at.change([asks('a', { answered: true })]);
  assert.equal(over().length, 1, 'the same box is still on the screen of the session');
  await at.change([asks('a', { asked: '5:1', key: 'k2', text: 'and now?' })]);
  assert.deepEqual([over().length, at.name()], [0, 'Name a'], 'its next question');
  await at.change([]);
  over()[0].fn();
  assert.deepEqual(at.calls.at(-1), 'close');
});

test('refused: nothing goes on, it says why, and the way to the session is the next thing to press', async () => {
  const at = await boot([asks('a'), asks('b')], { reply: { ok: false, why: 'The question has changed.' } });
  at.rest();
  await at.key('1');
  await at.key('Enter');
  assert.deepEqual([at.name(), at.id('says').textContent, at.focus().id], ['Name a', 'Not sent. The question has changed.', 'open']);
  await at.key('Enter');
  assert.equal(at.calls.at(-1), 'show a');
});

test('the question changes while it stands there: the keyboard leaves the answer, and an Enter that was on its way does nothing', async () => {
  const at = await boot([asks('a')]);
  at.rest();
  await at.key('1');
  await at.change([asks('a', { asked: '5:1', key: 'other', text: 'rm -rf' })]);
  await at.key('Enter');
  assert.deepEqual(at.calls, []);
  assert.match(at.page.document.querySelector('.ab-text').textContent, /rm -rf/);
});

test('a finished session: its last words, a field that has the keyboard, and Enter sends', async () => {
  const at = await boot([done('a'), done('b')]);
  assert.equal(at.page.document.querySelector('.ab-text').textContent, 'It is painted.');
  assert.equal(at.focus(), at.field());
  at.field().value = 'typed too early';
  await at.key('Enter');
  assert.deepEqual(at.calls, []);
  at.rest();
  at.field().value = 'and now blue';
  await at.key('Enter', { shiftKey: true });
  await at.key('Enter', { isComposing: true });
  assert.deepEqual(at.calls, [], 'a new line, and a word that is being composed');
  await at.key('Enter');
  assert.deepEqual([at.calls, at.name()], [['send a and now blue'], 'Name b']);
  await at.change([done('a'), done('b')]);
  assert.equal(at.id('count').textContent, '1 waits for you', 'its turn has not begun yet, and it does not come back');
  await at.change([done('a', 90), done('b')]);
  assert.equal(at.id('count').textContent, '2 of 2 waiting', 'it has finished once more');
});

test('a text that was not sent is there again: after a refusal, after another session, and the next time', async () => {
  const at = await boot([done('a'), asks('b')], { sent: { sent: false, why: 'There is text at the prompt.' } });
  at.rest();
  at.field().value = 'blue';
  await at.key('Enter');
  assert.deepEqual([at.field().value, at.id('says').textContent], ['blue', 'Not sent. There is text at the prompt.']);
  at.field().value = 'light blue';
  await at.key('PageDown');
  assert.equal(at.name(), 'Name b');
  at.rest();
  await at.key('PageUp');
  assert.equal(at.field().value, 'light blue');
  at.tell('closed');
  assert.equal(at.id('card-place').textContent, '', 'nothing old is seen when it comes again');
  await at.open();
  assert.equal(at.field().value, 'light blue');
});

test('news of other sessions, or another name, leave the text that is being written and its keys alone', async () => {
  const at = await boot([done('a')]);
  at.rest();
  await at.key('x');
  const field = at.field();
  field.value = 'half a sen';
  await at.change([asks('b'), { ...done('a'), name: 'Better name' }]);
  assert.deepEqual([at.field(), at.name(), at.id('count').textContent], [field, 'Better name', '2 of 2 waiting']);
  field.value = 'half a sentence';
  await at.key('Enter');
  assert.deepEqual(at.calls, ['send a half a sentence'], 'without a pause');
});

test('Escape closes at once, but only when it is let go: held down it would go on into the program before', async () => {
  const at = await boot([asks('a')]);
  at.page.press('Escape');
  at.page.press('Escape', { repeat: true });
  assert.deepEqual(at.calls, []);
  at.page.dispatch(at.focus(), { type: 'keyup', key: 'Escape' });
  assert.deepEqual(at.calls, ['close']);
});

test('one that cannot be answered here says so, and Mark as read takes a finished one off', async () => {
  const at = await boot([asks('a', { choices: null, key: null }), done('b')]);
  assert.match(at.page.document.querySelector('.ab-hint').textContent, /open the session/);
  assert.equal(at.id('seen').hidden, true);
  at.rest();
  await at.key('PageDown');
  assert.equal(at.id('seen').hidden, false);
  at.rows = [at.rows[0]];
  at.id('seen').click();
  await settle();
  assert.deepEqual([at.calls, at.name()], [['seen b'], 'Name a']);
});

test('closed while a message is on its way: it is sent, and its text does not come back', async () => {
  const at = await boot([done('a')]);
  let arrive;
  at.page.window.api.send = () => new Promise((resolve) => { arrive = resolve; });
  at.rest();
  at.field().value = 'blue';
  await at.key('Enter');
  at.tell('closed');
  await at.open();
  assert.equal(at.field().value, 'blue', 'not sent yet, as far as anybody knows');
  arrive({ sent: true, why: '' });
  await settle();
  assert.deepEqual([at.calls, at.field()], [[], null], 'nothing waits any more');
  await at.change([done('a', 90)]);
  assert.equal(at.field().value, '');
});

test('closed and opened again while the questions are read: they are read once more, not for ever', async () => {
  const at = await boot([asks('a')]);
  const arrive = [];
  at.page.window.api.rows = () => new Promise((resolve) => { arrive.push(resolve); });
  at.tell('changed');
  at.tell('closed');
  await at.open();
  arrive[0]([asks('old')]);
  await settle();
  assert.deepEqual([arrive.length, at.name()], [2, 'Name a']);
  arrive[1]([asks('b')]);
  await settle();
  assert.deepEqual([arrive.length, at.name()], [2, 'Name b']);
});

test('text of a session is only ever text', () => {
  for (const name of ['answer-box.js', 'question-card.js']) assert.doesNotMatch(read(name), /innerHTML|insertAdjacentHTML|outerHTML/);
  assert.match(read('answer-box.html'), /default-src 'none'/);
});
