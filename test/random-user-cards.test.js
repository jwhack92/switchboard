'use strict';
// The random user with the active sessions on top of the list (scripts/random-user/card-hands.js):
// what its rules call wrong. The run itself needs a screen: npm run random-user -- --cards

const test = require('node:test');
const assert = require('node:assert/strict');
const { judgeCards, judgeOrders, judgePlaces, timeless } = require('../scripts/random-user/card-hands');
const { makeSteps, KINDS, CARD_KINDS, SESSIONS, haveSessions } = require('../scripts/random-user/steps');

const card = (id, at, more) => ({ id, top: 24 + at * 127, height: 121, grows: false, flows: '', says: { state: 'Working 8m', context: '312K' }, should: { state: 'Working 9m', context: '312K' }, ...more });
/** A window with three cards, a pinned line under them, and two others behind the line, which is closed. */
const good = (more = {}) => ({
  window: 1, isOn: true, isHeld: false, filtered: false, active: 'a', size: 'large', size2: 'large', isAll: false, pressed: 'active', scrolled: 0, room: 700, keyboard: '', order: ['a', 'b', 'c'],
  cards: ['a', 'b', 'c'].map((id, i) => card(id, i)), drawn: ['a', 'b', 'c', 'p'], onTop: ['a', 'b', 'c'], pinnedOnTop: ['p'], isWhole: false, unlisted: [],
  label: 'All other sessions · 2 in 1 folder', shouldSay: { n: 2, folders: 1 }, all: ['a', 'b', 'c', 'p', 'x', 'y'], actives: ['a', 'b', 'c'], pinned: ['p'], belongs: ['a', 'b', 'c'], ...more,
});
const rules = (look) => judgeCards(look).map(({ rule }) => rule);

test('nothing is wrong with cards as they should be, a list that is not on screen, or one that ended and is still read', () => {
  assert.deepEqual(rules(good()), []);
  assert.deepEqual(rules(null), []);
  assert.deepEqual(rules(good({ belongs: ['b', 'c'], actives: ['b', 'c'] })), []);
  assert.deepEqual(rules(good({ isOn: false, cards: [], onTop: [], pinnedOnTop: [], order: ['c', 'a'], label: '', shouldSay: null, size: '', size2: '', isWhole: true, drawn: ['a', 'b', 'c', 'p', 'x', 'y'] })), [], 'turned off');
});

test('each rule finds what it is for', () => {
  for (const [rule, more] of [
    ['a session twice in the list', { drawn: ['a', 'b', 'c', 'p', 'a'] }],
    ['an active session is not in the list', { actives: ['a', 'b', 'c', 'd'] }],
    ['an active session is not on top', { actives: ['a', 'b', 'c', 'x'], drawn: ['a', 'b', 'c', 'p', 'x'] }],
    ['an active session has no card', { unlisted: ['n'] }],
    ['a card of one that is not active', { belongs: ['a', 'c'], actives: ['a', 'c'] }],
    ['a pinned one is not on top', { pinned: ['p', 'x'] }],
    ['a pinned line of one that is not', { pinned: [] }],
    ['a session is nowhere in the list', { isWhole: true, drawn: ['a', 'b', 'c', 'p', 'x'] }],
    ['the line counts wrong', { shouldSay: { n: 3, folders: 1 } }],
    ['the line counts wrong', { label: 'All other sessions · none in 0 folders' }],
    ['the cards have another size', { size2: 'two' }],
    ['the switch shows another view', { isAll: true }],
    ['the cards are not in the order that was kept', { order: ['b', 'a', 'c'] }],
    ['a card says something else (context)', { cards: [card('a', 0, { should: { state: 'Working', context: '' } })] }],
    ['a card says something else (state)', { cards: [card('a', 0, { should: { state: 'Needs you', context: '312K' } })] }],
    ['cards that are turned off', { isOn: false, order: [] }],
  ]) assert.deepEqual(rules(good(more)), [rule], rule);
});

test('while the pointer is on the list what is new waits, but no session is there twice', () => {
  assert.deepEqual(rules(good({ isHeld: true, actives: ['a', 'b', 'c', 'd'], size2: 'two' })), []);
  assert.deepEqual(rules(good({ isHeld: true, drawn: ['a', 'a'] })), ['a session twice in the list']);
});

test('the times on a card go on by themselves', () => {
  assert.equal(timeless('Working 8m'), 'Working');
  assert.equal(timeless('Just finished'), timeless('Finished 3m ago'));
  assert.notEqual(timeless('Idle'), timeless('Finished 3m ago'));
});

test('two windows have the cards that both have in one order', () => {
  const other = (onTop, more) => good({ window: 2, onTop, ...more });
  assert.deepEqual(judgeOrders([good(), other(['a', 'c'])]), []);
  assert.equal(judgeOrders([good(), other(['c', 'a'])]).length, 1);
  assert.deepEqual(judgeOrders([good(), null, other(['c', 'a'], { isHeld: true })]), []);
});

test('a card keeps its place, and in a step that does not touch the list its height and the keyboard too', () => {
  const places = (now, options, was = good()) => judgePlaces(was, now, options).map(({ rule }) => rule);
  const still = { still: true };
  assert.deepEqual(places(good({ onTop: ['a', 'b', 'c', 'd'] })), [], 'a new one comes last');
  assert.deepEqual(places(good({ onTop: ['b', 'c'] })), [], 'one has gone');
  assert.deepEqual(places(good({ onTop: ['b', 'a', 'c'] })), ['a card left its place']);
  assert.deepEqual(places(good({ onTop: ['b', 'c', 'a'] }), { isNew: (id) => id === 'a' }), [], 'started again it is a new one');
  const started = (onTop, more) => good({ onTop, ...more });
  assert.deepEqual(places(started(['d', 'a', 'b', 'c'])), ['a new card is not the last']);
  assert.deepEqual(places(started(['d', 'b', 'c']), { goesOn: (id) => id === 'd' }), [], 'after a /clear it has the place of a');
  assert.deepEqual(places(started(['a', 'd', 'b', 'c']), {}, good({ order: ['a', 'd', 'b', 'c'] })), [], 'another window has it already');
  const higher = good({ cards: [card('a', 0, { height: 138 }), card('b', 1), card('c', 2)] });
  assert.deepEqual(places(higher, still), ['a card moved by itself']);
  assert.deepEqual(places(higher), [], 'somebody did something there');
  assert.deepEqual(places(good({ cards: higher.cards.map((one) => ({ ...one, grows: true })) }), still), [], 'a search found a line in it');
  assert.deepEqual(places(good({ cards: higher.cards.map((one, i) => ({ ...one, flows: i ? '' : 'wf_1' })) }), still), [], 'a workflow began');
  assert.deepEqual(places(good(), still, good({ keyboard: 'si-b' })), ['the list lost the keyboard by itself']);
});

test('the steps with the cards are more of the same seed only when they are asked for, and any number of sessions can be had', () => {
  const kinds = (steps) => new Set(steps.map(({ kind }) => kind));
  const own = CARD_KINDS.map(([, kind]) => kind);
  assert.deepEqual(own.filter((kind) => kinds(makeSteps(1, 5000)).has(kind)), []);
  assert.deepEqual(kinds(makeSteps(1, 20000, [], { cards: true })), new Set([...KINDS.map(([, kind]) => kind), ...own]));
  const { length } = SESSIONS;
  try {
    haveSessions(3);
    assert.equal(new Set(SESSIONS.map(({ id }) => id)).size, 3);
    assert.ok(makeSteps(1, 500).every(({ s }) => s === undefined || s < 3));
  } finally { haveSessions(length); }
  assert.equal(SESSIONS.length, length);
});
