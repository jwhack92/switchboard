'use strict';
// The pure parts of the random user (scripts/random-user): which steps a seed
// gives, how a failure is made shorter, and what the rules call wrong. The run
// itself needs a screen: `npm run random-user`.

const test = require('node:test');
const assert = require('node:assert/strict');
const { makeSteps, shortest, parseKey, KEYS, KINDS } = require('../scripts/random-user/steps');
const { judge, judgeTyped, typedIn } = require('../scripts/random-user/rules');

test('a seed always gives the same steps, another one others, and more steps begin the same', () => {
  assert.deepEqual(makeSteps(7, 50), makeSteps(7, 50));
  assert.notDeepEqual(makeSteps(7, 50), makeSteps(8, 50));
  assert.deepEqual(makeSteps(7, 80).slice(0, 50), makeSteps(7, 50));
  assert.deepEqual(new Set(makeSteps(1, 5000).map((step) => step.kind)), new Set(KINDS.map(([, kind]) => kind)));
});

test('the keys come from the list of keys, without those of the menu and the letters', () => {
  for (const key of ['Ctrl+Shift+P', 'Ctrl+Shift+[', 'Alt+Left', 'Esc', 'Shift+Tab']) assert.ok(KEYS.includes(key), key);
  for (const key of ['Ctrl+Q', 'Ctrl+R', 'F11', 'N', '/']) assert.ok(!KEYS.includes(key), key);
  assert.deepEqual(parseKey('Ctrl+Shift+P'), { key: 'P', code: 'KeyP', keyCode: 80, modifiers: 10 });
  assert.equal(parseKey('Ctrl+mouse wheel'), null);
});

test('the shortest list keeps the steps that a failure needs, and only those', async () => {
  let tries = 0;
  const fails = async (lists) => { tries += lists.length; return lists.find((list) => list.includes(17) && list.includes(83)) || null; };
  assert.deepEqual(await shortest(Array.from({ length: 100 }, (_, i) => i), fails), [17, 83]);
  assert.ok(tries < 120, `${tries} tries`);
  assert.deepEqual(await shortest([1], async () => null), [1]);
});

const terminal = (id, more) => ({ id, closed: false, opening: false, failed: false, shown: false, keyboard: false, ...more });
const good = (more = {}) => ({
  window: 1, tab: 'sessions', grid: false, active: 'a', task: false, focus: { name: 'textarea', seen: true, inert: false, inTop: false }, layers: [], modal: false, question: false,
  views: [], area: true, placeholder: false, placeholderOnTop: false, gridShown: false, room: 700, header: { id: 'a', name: 'A' }, title: 'A', wantedTitle: 'A', name: 'A', row: 'A', rowActive: true,
  activeRows: ['a'], paneRows: [], cards: [], focusedCards: [], owners: {}, running: ['a'], rows: ['a'], sessions: ['a'], held: false, older: null, waiting: { ids: 0, button: 0, cards: null }, nameless: [], twice: [], outside: [], open: [terminal('a', { shown: true, keyboard: true })], overflow: 0, ...more,
});
const rules = (...looks) => judge(looks).map(({ rule }) => rule);

test('nothing is wrong with a session on screen, a dialog over it, or a page in front', () => {
  assert.deepEqual(rules(good()), []);
  const under = [terminal('a', { shown: true })];
  assert.deepEqual(rules(good({ open: under, layers: ['div.box'], modal: true, focus: { name: 'button', seen: true, inTop: true } })), []);
  assert.deepEqual(rules(good({ open: under, layers: ['div.box'], modal: true, focus: null })), []);
  assert.deepEqual(rules(good({ open: [terminal('a')], views: ['stats-viewer'], area: false, header: null, focus: null })), []);
});

test('each rule finds what it is for', () => {
  const shown = (id) => terminal(id, { shown: true });
  for (const [rule, more] of [
    ['keyboard nowhere', { focus: null, open: [shown('a')] }],
    ['keyboard in something hidden', { focus: { name: 'input', seen: false } }],
    ['keyboard behind a dialog', { layers: ['div.box'], modal: true }],
    ['keyboard in another session', { open: [shown('a'), terminal('b', { keyboard: true })] }],
    ['two views', { area: false, views: ['stats-viewer', 'plan-viewer'], open: [terminal('a')] }],
    ['view and terminals', { views: ['stats-viewer'] }],
    ['nothing on screen', { area: false, header: null, open: [terminal('a')] }],
    ['placeholder', { placeholderOnTop: true }],
    ['two sessions', { open: [shown('a'), shown('b')] }],
    ['session without a card', { grid: true, gridShown: true, cards: ['a'], open: [shown('a'), shown('b')] }],
    ['header of another session', { header: { id: 'b', name: 'B' } }],
    ['names differ', { header: { id: 'a', name: 'Old' } }],
    ['row not marked', { rowActive: false, activeRows: [] }],
    ['keyboard does not show', { focus: { name: 'button', seen: true, marked: false } }],
    ['keyboard out of the window', { focus: { name: 'button', seen: true, outside: true } }],
    ['terminal without room', { room: 0 }],
    ['two rows for one session', { rows: ['a', 'b', 'a'] }],
    ['session without a row', { sessions: ['a', 'b'] }],
    ['count is wrong', { older: { count: 3, rows: 2 } }],
    ['count is wrong', { waiting: { ids: 1, button: 0, cards: null } }],
    ['count is wrong', { waiting: { ids: 1, button: 1, cards: 2 } }],
    ['session without a name', { nameless: ['a'] }],
    ['one id twice', { twice: ['x'] }],
    ['layer left over', { layers: ['div.modal-overlay.ao', 'div.modal-overlay.ao'] }],
    ['layer out of the window', { layers: ['div.ctx-menu'], outside: ['div.ctx-menu'] }],
    ['another row marked', { active: null, activeRows: ['a'], open: [], header: null, row: null, placeholder: true }],
  ]) assert.deepEqual(rules(good(more)), [rule]);
  // What does not have to hold: rows behind the closed line, under the pointer, or on another tab.
  assert.deepEqual(rules(good({ sessions: ['a', 'b'], older: { count: 1, rows: null } })), []);
  assert.deepEqual(rules(good({ sessions: ['a', 'b'], older: { count: 1, rows: 2 }, held: true })), []);
  assert.deepEqual(rules(good({ sessions: ['a', 'b'], tab: 'plans' })), []);
  assert.deepEqual(rules(good(), good({ window: 2 })), ['session in two windows']);
  assert.deepEqual(rules(good({ owners: { a: 2 } }), good({ window: 2, active: null, activeRows: [], open: [], header: null, placeholder: true, row: null })), ['windows disagree']);
});

test('what is typed has to reach its session whole, and no other', () => {
  const found = (...args) => judgeTyped(...args).map(({ rule }) => rule);
  assert.deepEqual(found({ a: 'word\r' }, { a: 'word\r' }), []);
  assert.deepEqual(found({ a: 'wor\r' }, { a: 'word\r' }), ['typed text is wrong']);
  assert.deepEqual(found({}, { a: 'word\r' }), ['typed text is lost']);
  assert.deepEqual(found({ a: 'word\r', b: 'x' }, { a: 'word\r' }), ['typed into another session']);
  assert.deepEqual(found({ b: '\x1b' }), ['typed into another session'], 'an Escape that closed something is not for the session');
  assert.deepEqual(found({ b: '\x1b' }, {}, ['b']), []);
  // An answer from the list, between two lines.
  assert.deepEqual(found({ a: 'one\r3two\r' }, { a: 'one\rtwo\r' }, ['a']), []);
  assert.deepEqual(found({ a: 'one\r3tw' }, { a: 'one\rtwo\r' }, ['a']), ['typed text is wrong']);
  // Typed while it started: the end of it, or all of it with the next word.
  assert.deepEqual(found({ a: 'rd\n' }, {}, [], { a: 'word\r' }), []);
  assert.deepEqual(found({ a: 'word\rmore\r' }, { a: 'more\r' }, [], { a: 'word\r' }), []);
  assert.deepEqual(found({ a: 'wo' }, {}, [], { a: 'word\r' }), ['typed text is wrong']);
});

test('what a terminal answers by itself was not typed', () => {
  assert.equal(typedIn('\x1b[I\x1b[?1;2ca\x1b[24;80R\x1b]11;rgb:1a1a/1a1a/1a1a\x1b\\b\x1b[<0;10;5M\x1b[O'), 'ab');
  assert.equal(typedIn('\x1b[A\x1b'), '\x1b[A\x1b', 'keys were');
});
