'use strict';
// The random user with the active sessions on top of the list (scripts/random-user/card-hands.js):
// what its rules call wrong. The run itself needs a screen: npm run random-user -- --cards

const test = require('node:test');
const assert = require('node:assert/strict');
const { judgeCards, judgeOrders, judgePlaces, timeless } = require('../scripts/random-user/card-hands');
const { makeSteps, KINDS, CARD_KINDS, SESSIONS, haveSessions } = require('../scripts/random-user/steps');

/** The boxes on top: [project, ...ids] each. */
const boxes = (...lists) => ({
  onTop: lists.flatMap(([, ...ids]) => ids), groups: lists.map(([key, ...ids]) => ({ key, count: ids.length > 1 ? String(ids.length) : '', ids })),
});
const OF = { a: 'harbor', b: 'pier', c: 'site', d: 'harbor', e: 'quay', x: 'harbor' };
const card = (id, at, more) => ({ id, top: 24 + at * 127, height: 121, grows: false, flows: '', says: { state: 'Working 8m', context: '312K' }, should: { state: 'Working 9m', context: '312K' }, ...more });
/** A window with three cards, each of a project of its own, a pinned line under them, and two others behind the line, which is closed. */
const good = (more = {}) => ({
  window: 1, isOn: true, isHeld: false, filtered: false, active: 'a', size: 'large', size2: 'large', isAll: false, pressed: 'active', scrolled: 0, room: 700, keyboard: '', order: ['a', 'b', 'c'],
  cards: ['a', 'b', 'c'].map((id, i) => card(id, i)), drawn: ['a', 'b', 'c', 'p'], pinnedOnTop: ['p'], isWhole: false, unlisted: [], of: OF,
  ...boxes(['harbor', 'a'], ['pier', 'b'], ['site', 'c']),
  label: 'All other sessions · 2 in 1 folder', shouldSay: { n: 2, folders: 1 }, all: ['a', 'b', 'c', 'p', 'x', 'y'], actives: ['a', 'b', 'c'], pinned: ['p'], belongs: ['a', 'b', 'c'], ...more,
});
const rules = (look) => judgeCards(look).map(({ rule }) => rule);

test('nothing is wrong with cards as they should be, a list that is not on screen, or one that ended and is still read', () => {
  assert.deepEqual(rules(good()), []);
  assert.deepEqual(rules(null), []);
  assert.deepEqual(rules(good({ belongs: ['b', 'c'], actives: ['b', 'c'] })), []);
  assert.deepEqual(rules(good({ isOn: false, cards: [], onTop: [], groups: [], pinnedOnTop: [], order: ['c', 'a'], label: '', shouldSay: null, size: '', size2: '', isWhole: true, drawn: ['a', 'b', 'c', 'p', 'x', 'y'] })), [], 'turned off');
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

test('a project stands on top once, over its own sessions, and where its first one does in the kept order', () => {
  const two = (more) => good({ ...boxes(['harbor', 'a', 'd'], ['pier', 'b']), order: ['a', 'b', 'd'], actives: ['a', 'b'], belongs: ['a', 'b', 'd'], drawn: ['a', 'b', 'd', 'p'], ...more });
  assert.deepEqual(rules(two()), [], 'the last of the kept order stands in its project');
  const away = { order: ['x', 'b', 'a', 'd'] };
  assert.deepEqual([rules(two(away)), rules(two({ ...away, of: { ...OF, x: undefined } }))], [[], ['the cards are not in the order that was kept']], 'also where another window alone shows the first one');
  assert.deepEqual(rules(two(boxes(['pier', 'b'], ['harbor', 'a', 'd']))), ['the cards are not in the order that was kept']);
  assert.deepEqual(rules(two(boxes(['harbor', 'a'], ['pier', 'b'], ['harbor', 'd']))), ['a project has two headers on top', 'the cards are not in the order that was kept']);
  const { groups } = boxes(['harbor', 'a', 'd'], ['pier', 'b']);
  assert.deepEqual(rules(two({ groups: [...groups, { key: 'site', count: '', ids: [] }] })), ['a header on top with no card']);
  assert.deepEqual(rules(two({ groups: [{ ...groups[0], count: '' }, groups[1]] })), ['a header counts its cards wrong']);
  assert.deepEqual(rules(two({ groups: [groups[0], { ...groups[1], count: '1' }] })), ['a header counts its cards wrong']);
  assert.deepEqual(rules(two({ of: { ...OF, d: 'pier' }, order: ['a', 'd', 'b'] })), ['a card under the header of another project']);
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
  const other = (lists, more) => good({ window: 2, ...boxes(...lists), ...more });
  const [harbor, pier, site] = [['harbor', 'a'], ['pier', 'b'], ['site', 'c']];
  assert.deepEqual(judgeOrders([good(), other([harbor, site])]), []);
  assert.equal(judgeOrders([good(), other([site, harbor, pier])]).length, 1, 'the same cards, and the projects in another order');
  assert.equal(judgeOrders([good(), other([site, harbor])]).length, 1, 'with other cards too');
  const two = good(boxes(['harbor', 'a', 'd'], pier));
  assert.equal(judgeOrders([two, other([['harbor', 'd', 'a']])]).length, 1, 'those of one project');
  assert.deepEqual(judgeOrders([good(), null, other([site, harbor, pier], { isHeld: true })]), []);
});

test('a card keeps its place, and in a step that does not touch the list its height and the keyboard too', () => {
  const places = (now, options, was = good()) => judgePlaces(was, now, options).map(({ rule }) => rule);
  const still = { still: true };
  const now = (...lists) => good(boxes(...lists));
  const [harbor, pier, site] = [['harbor', 'a'], ['pier', 'b'], ['site', 'c']];
  assert.deepEqual(places(now(harbor, pier, site, ['quay', 'e'])), [], 'a new project comes last');
  assert.deepEqual(places(now(['harbor', 'a', 'd'], pier, site)), [], 'a new one comes last in its project');
  assert.deepEqual(places(now(pier, site)), [], 'one has gone');
  assert.deepEqual(places(now(pier, harbor, site)), ['a card left its place']);
  assert.deepEqual(places(now(pier, site, harbor), { isNew: (id) => id === 'a' }), [], 'started again it is a new one');
  assert.deepEqual(places(now(['harbor', 'd', 'a'], pier, site)), ['a new card is not the last']);
  assert.deepEqual(places(now(['quay', 'e'], harbor, pier, site)), ['a new card is not the last'], 'a new project');
  assert.deepEqual(places(now(['harbor', 'd'], pier, site), { goesOn: (id) => id === 'd' }), [], 'after a /clear it has the place of a');
  assert.deepEqual(places(now(['harbor', 'a', 'd'], pier, site), {}, good({ order: ['a', 'd', 'b', 'c'] })), [], 'another window has it already');
  const was = good({ ...boxes(pier, ['harbor', 'd']), order: ['a', 'b', 'd'] });
  assert.deepEqual(places(now(['harbor', 'a', 'd'], pier), {}, was), ['a card left its place'], 'one that comes back takes its project nowhere: it stood there for it already');
  assert.deepEqual(places(now(['harbor', 'd'], pier, site), {}, good({ ...boxes(pier, site), order: ['a', 'b', 'c'] })), [], 'nor is that the last place for one that has a card in another window');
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
