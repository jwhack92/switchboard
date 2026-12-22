'use strict';
// The answers in a card of the grid (public/grid-answers.js), with the buttons
// and the way of an answer of "Needs you" (public/answer-outside.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { cut, load, ROOT } = require('../test-support/source-cut');
const { keyPage } = require('../test-support/key-page');
const { ELEMENTS } = require('../test-support/page-elements');

const SHARED = cut('public/answer-outside.js', '  // --- One question, in the list and in a card of the grid ---', '  // --- The list ---');
const MAKE = ELEMENTS + cut('public/answer-outside.js', '  const make = ', '  function open() {');
const settle = async () => { for (let i = 0; i < 30; i += 1) await null; };
const question = (sessionId, key = 'k1', more = {}) => ({ sessionId, key, answered: false, choices: [{ n: 1, label: 'Yes' }, { n: 2, label: 'Yes, and don\'t ask\nagain' }], ...more });

function boot({ waiting = ['a'], rows = [question('a')], reply = { ok: true } } = {}) {
  const page = keyPage();
  const { document, window } = page;
  document.hidden = false;
  const grid = page.make('div', { attrs: { id: 'terminals' } });
  grid.clientHeight = 500;
  document.getElementById = () => grid;
  const at = { page, grid, asked: 0, sent: [], notes: [], rows, waiting: new Set(waiting), now: 10000, timers: [] };
  const cards = new Map(['a', 'b'].map((id) => {
    const card = page.make('div');
    const footer = page.make('div', { parent: card });
    footer.className = 'grid-card-footer';
    return [id, card];
  }));
  window.api = {
    getWaitingQuestions: async () => { at.asked += 1; return at.rows; },
    answerQuestion: async (wanted) => { at.sent.push(wanted); return reply; }, onQuestionsChanged: (fn) => { at.changed = fn; },
  };
  const globals = {
    ...page.globals, window, console, Date: { now: () => at.now }, setTimeout: (fn) => at.timers.push(fn), clearTimeout() {}, ResizeObserver: class { constructor(fn) { at.resized = fn; } observe() {} }, MutationObserver: class { constructor(fn) { at.cardsMoved = fn; } observe() {} }, gridCards: cards,
    sessionNeedsYou: (id) => at.waiting.has(id), isSessionSetAside: () => false, showStatusNote: (note) => at.notes.push(note), clearStatusNote: (key) => { at.notes = at.notes.filter((note) => note.key !== key); },
  };
  const shared = load(`const SETTLE_MS = 600; const SENT_MS = 1500;\n${MAKE}\n${SHARED}\nthis.shared = { choicesOf, sendChoice, sentLeft, isCurrent };`, { file: 'public/answer-outside.js', globals }).shared;
  at.context = load(fs.readFileSync(path.join(ROOT, 'public/grid-answers.js'), 'utf8'), { file: 'public/grid-answers.js', globals: { ...globals, AnswerOutside: shared, gridViewActive: true } });
  at.card = (id) => cards.get(id);
  at.bar = (id) => cards.get(id).querySelector('.grid-answers');
  at.buttons = (id) => [...(at.bar(id)?.querySelectorAll('.ao-choice') || [])];
  at.refresh = async () => { window.GridAnswers.refresh(); await settle(); };
  at.press = async (button) => { page.dispatch(button, { type: 'click' }); await settle(); };
  return at;
}

test('a card that waits has the choices, whole for a screen reader; another has none', async () => {
  const at = boot();
  await at.refresh();
  assert.deepEqual(at.buttons('a').map((b) => b.getAttribute('aria-label')), ['1. Yes', '2. Yes, and don\'t ask\nagain']);
  assert.equal(at.bar('b'), null);
  assert.equal(at.asked, 1);
});

test('what can get the keyboard in a card says what it is, with choices and once it is answered', async () => {
  const at = boot();
  await at.refresh();
  const said = () => [at.bar('a').getAttribute('role'), at.bar('a').getAttribute('aria-label')];
  assert.deepEqual(said(), ['group', 'Answers']);
  at.rows = [question('a', 'k1', { answered: true })];
  await at.refresh();
  assert.deepEqual(said(), ['status', null]);
});

test('a press sends the number for the question that was read, once, and only after it has stood for a moment', async () => {
  const at = boot();
  await at.refresh();
  const [yes] = at.buttons('a');
  await at.press(yes);
  assert.deepEqual(at.sent, [], 'it has just appeared under the pointer');
  assert.match(at.notes[0].text, /Nothing was sent\. It has just changed/);
  assert.equal(at.notes[0].ms, undefined, 'stays until it is closed');
  at.now += 700;
  await at.press(yes);
  await at.press(yes);
  assert.deepEqual(JSON.parse(JSON.stringify(at.sent)), [{ sessionId: 'a', key: 'k1', n: 1 }]);
  assert.equal(at.bar('a').textContent, 'Sent: 1. Yes');
  at.waiting.clear();
  at.now += 2000;
  await at.refresh();
  assert.equal(at.bar('a'), null);
});

test('a question that main no longer finds is said, and the next one is drawn', async () => {
  const at = boot({ reply: { ok: false, why: 'The question has changed.' } });
  await at.refresh();
  at.now += 700;
  at.rows = [question('a', 'k2')];
  await at.press(at.buttons('a')[0]);
  assert.equal(at.notes[0].text, 'Nothing was sent. The question has changed.');
  at.now += 700;
  await at.press(at.buttons('a')[1]);
  assert.equal(at.sent[1].key, 'k2');
});

test('one that cannot be read for certain has no buttons', async () => {
  const at = boot({ rows: [question('a', null, { choices: null })] });
  await at.refresh();
  assert.equal(at.bar('a'), null);
});

test('main is asked nothing while no card waits, the grid is closed or the window hidden', async () => {
  const at = boot({ waiting: ['elsewhere'] });
  await at.refresh();
  at.waiting.add('a');
  at.context.gridViewActive = false;
  await at.refresh();
  at.context.gridViewActive = true;
  at.page.document.hidden = true;
  await at.refresh();
  at.page.document.hidden = false;
  at.grid.clientHeight = 0; // another page lies over it
  await at.refresh();
  assert.equal(at.asked, 0);
  at.grid.clientHeight = 500;
  at.resized();
  await settle();
  assert.equal(at.asked, 1, 'it is there again');
});

test('the same question asked once more is a new one, with its answers', async () => {
  const at = boot();
  await at.refresh();
  at.now += 700;
  await at.press(at.buttons('a')[0]);
  at.rows = [question('a', 'k1', { answered: true })];
  at.now += 2000;
  await at.refresh();
  assert.equal(at.bar('a').textContent, 'Sent: 1. Yes', 'the session has not gone on yet');
  at.rows = [question('a')]; // main: no longer the one that was answered
  await at.refresh();
  assert.equal(at.buttons('a').length, 2);
});

test('when the cards have moved, a press on what came under the pointer counts only after a moment', async () => {
  const at = boot();
  await at.refresh();
  at.now += 5000;
  at.cardsMoved(); // a card came or went
  await at.press(at.buttons('a')[0]);
  assert.deepEqual(at.sent, []);
  at.now += 700;
  at.resized(); // other columns
  await at.press(at.buttons('a')[0]);
  assert.deepEqual(at.sent, []);
  at.now += 700;
  await at.press(at.buttons('a')[0]);
  assert.equal(at.sent.length, 1);
});

test('"Nothing was sent" goes when the next press is sent', async () => {
  const at = boot();
  await at.refresh();
  await at.press(at.buttons('a')[0]);
  assert.equal(at.notes.length, 1);
  at.now += 700;
  await at.press(at.buttons('a')[0]);
  assert.deepEqual(at.notes, []);
});

test('the keyboard stays in the card when its button goes, and is on no button of the next question', async () => {
  const at = boot();
  await at.refresh();
  at.now += 700;
  at.buttons('a')[0].focus();
  await at.press(at.buttons('a')[0]);
  const { document } = at.page;
  assert.equal(document.activeElement, at.bar('a'));
  at.now += 2000;
  at.rows = [question('a', 'k2')];
  await at.refresh();
  assert.equal(document.activeElement, at.bar('a'));
  assert.equal(at.buttons('a').length, 2);
  at.waiting.clear();
  await at.refresh();
  assert.equal(document.activeElement, at.card('a'));
});

test('a screen reader is told what the answers are to', async () => {
  const at = boot({ rows: [question('a', 'k1', { text: 'Bash command\n  npm test' })] });
  await at.refresh();
  assert.equal(at.bar('a').querySelector('.ao-choices').getAttribute('aria-label'), 'Answer: Bash command\n  npm test');
});
