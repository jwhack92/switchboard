'use strict';
// The rules of the active sessions on top of the list (public/active-model.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { planOf, pxOf, agentsWanted, orderOf, othersLabel, foundText, stateWords, saysOf, askedOf, flowsText, flowText, agentsText } = require('../public/active-model');
const { ageText } = require('../public/sidebar-model');
const { pillFor } = require('../public/session-state');

/** cards: for each one the agents of its workflows, [[3, 1], []]. */
const plan = (cards, availablePx, more = {}) => planOf({ availablePx, cards: cards.map((flows, i) => ({ id: `s${i}`, flows, ...more.each?.[i] })), pinned: more.pinned, linePx: more.linePx });
const of = ({ cards }, part) => cards.map((card) => card[part]);
/** What stays free of the list, but for the count line and that of all others. */
const left = (it, availablePx) => availablePx - 65 - pxOf(it);

test('only the room decides how large they are', () => {
  const size = (count, availablePx) => plan(Array(count).fill([]), availablePx).size;
  assert.deepEqual([1, 3, 4, 5].map((n) => size(n, 720)), ['large', 'large', 'large', 'large'], 'more than three can be large');
  assert.deepEqual([6, 8, 9].map((n) => size(n, 720)), ['two', 'two', 'line']);
  assert.equal(size(9, 1400), 'large');
  assert.equal(size(21, 9000), 'line');
  assert.equal(size(1, 100), 'two', 'one says what it is at, whatever the height');
});

test('the plan never needs more than there is, whatever the height, and no card gets smaller in a higher list', () => {
  const cards = [[3, 2], [], [1, 0, 3, 3, 3, 3, 3]];
  let before = null;
  for (let px = 200; px < 2600; px += 7) {
    const it = plan(cards, px);
    if (it.size === 'large') {
      assert.ok(left(it, px) >= 0, `${px}: ${left(it, px)}`);
      if (before) assert.ok(pxOf(it) >= pxOf(before) - 40, `at ${px}`);    // the line "and 1 more" can go for one that is there
      before = it;
    }
  }
  assert.deepEqual([of(before, 'lines'), of(before, 'asks'), of(before, 'flows')], [[12, 12, 12], [true, true, true], [2, 0, 6]]);
  assert.deepEqual(of(before, 'agents'), [[3, 2], [], [1, 0, 3, 3, 3, 3]], 'no more lines than there are agents at most');
  assert.equal(before.cards[2].isMore, true);
});

test('the room is given in its order: bars, four lines, what the user typed, the agents, and more lines', () => {
  const base = 91 * 2 + 36 * 2 + 40 + 65;    // two cards with two lines each, and one bar
  const at = (more) => { const it = plan([[3], []], base + more); return [it.size, of(it, 'lines').join(), of(it, 'asks').join(), it.cards[0].agents.join()]; };
  assert.deepEqual(at(-1), ['two', '2,2', 'false,false', '0']);
  assert.deepEqual(at(0), ['large', '2,2', 'false,false', '0']);
  assert.deepEqual(at(18), ['large', '3,2', 'false,false', '0'], 'the one with the fewest gets the next one');
  assert.deepEqual(at(72), ['large', '4,4', 'false,false', '0']);
  assert.deepEqual(at(72 + 20), ['large', '4,4', 'true,false', '0']);
  assert.deepEqual(at(72 + 40 + 17), ['large', '4,4', 'true,true', '1']);
  assert.deepEqual(at(72 + 40 + 51), ['large', '4,4', 'true,true', '3']);
  assert.deepEqual(at(72 + 40 + 51 + 36), ['large', '5,5', 'true,true', '3']);
});

test('each workflow gets an agent before one gets two', () => {
  const it = plan([[3, 3], [3]], 91 * 2 + 72 * 2 + 40 * 3 + 40 + 65 + 17 * 4);
  assert.deepEqual(of(it, 'agents'), [[2, 1], [1]]);
});

test('too many workflows: the card with the most of them has fewer, and one line for the rest', () => {
  const nine = Array(9).fill(3);
  const wide = plan([nine, [1, 1]], 1400);
  assert.deepEqual([of(wide, 'flows'), of(wide, 'isMore')], [[6, 2], [true, false]]);
  const low = plan([nine, [1, 1]], 560);
  assert.deepEqual([low.size, of(low, 'flows'), of(low, 'isMore')], ['large', [3, 2], [true, false]]);
  assert.ok(left(low, 560) >= 0);
  assert.equal(plan([nine, [1, 1]], 400).size, 'two');
});

test('pinned ones take their lines first, but not more than four of them', () => {
  const at = (pinned, linePx) => plan([[], [], []], 560, { pinned, linePx }).size;
  assert.deepEqual([at(0), at(4), at(4, 40), at(40)], ['large', 'large', 'two', 'large']);
});

test('a terminal without Claude says nothing, so the others get its lines', () => {
  const it = plan([[], []], 520, { each: [{ isPlain: true }, {}] });
  assert.deepEqual([of(it, 'lines'), of(it, 'asks')], [[2, 12], [false, true]]);
});

test('rows count as the others do', () => {
  assert.equal(pxOf(plan(Array(12).fill([]), 600)), 0);
});

test('a workflow has room for as many agents as it had at work at once, and one that has just begun for three', () => {
  const NOW_MS = 10 * 60000;
  const at = (flow, seen = 0) => agentsWanted({ finished: 0, startedMs: 0, ...flow }, seen, NOW_MS);
  assert.equal(at({ started: 9, running: [{}] }), 1);
  assert.equal(at({ started: 9, running: [{}] }, 2), 2);
  assert.equal(at({ started: 9, finished: 2 }), 3, 'who runs is not known');
  assert.equal(at({ started: 9, finished: 9 }), 0);
  assert.equal(at({ started: 1, startedMs: NOW_MS - 5000, running: [{}] }), 3);
  assert.equal(at({ started: 1, startedMs: undefined, running: [{}] }), 1);
});

test('a card keeps its place, and a new one comes last', () => {
  assert.deepEqual(orderOf({ kept: ['a', 'b', 'c'], active: ['c', 'd', 'b', 'a'] }), { kept: ['a', 'b', 'c', 'd'], order: ['a', 'b', 'c', 'd'] });
  assert.deepEqual(orderOf({ kept: ['a', 'b', 'c'], active: ['c', 'a'] }), { kept: ['a', 'c'], order: ['a', 'c'] });
  assert.deepEqual(orderOf({ kept: ['a', 'c'], active: ['b', 'c', 'a'] }).order, ['a', 'c', 'b'], 'one that comes back is a new one');
});

test('while the window starts nobody loses his place', () => {
  const start = orderOf({ kept: ['a', 'b', 'c'], active: ['c'], settled: false });
  assert.deepEqual(start, { kept: ['a', 'b', 'c'], order: ['c'] });
  assert.deepEqual(orderOf({ kept: start.kept, active: ['c', 'b', 'a'] }).order, ['a', 'b', 'c']);
});

test('after a /clear the session has the place it had', () => {
  const priorOf = (id) => (id === 'b2' ? ['b0', 'b'] : []);
  assert.deepEqual(orderOf({ kept: ['a', 'b', 'c'], active: ['a', 'b2', 'c'], priorOf }).order, ['a', 'b2', 'c']);
  // Unless the one before it is active as well.
  assert.deepEqual(orderOf({ kept: ['a', 'b', 'c'], active: ['a', 'b', 'b2', 'c'], priorOf }).order, ['a', 'b', 'c', 'b2']);
});

test('the list of places does not grow for ever', () => {
  const many = Array.from({ length: 500 }, (_, i) => `s${i}`);
  const { kept } = orderOf({ kept: many, active: ['new'], settled: false });
  assert.equal(kept.length, 200);
  assert.equal(kept.at(-1), 'new');
});

test('the line of all others says how many there are, and what was found', () => {
  assert.equal(othersLabel({ sessions: 214, folders: 31 }), 'All other sessions · 214 in 31 folders');
  assert.equal(othersLabel({ sessions: 1, folders: 1 }), 'All other sessions · 1 in 1 folder');
  assert.equal(othersLabel({ sessions: 0, folders: 0 }), 'All other sessions · none in 0 folders');
  assert.equal(othersLabel({ sessions: 18, folders: 2, isAll: true }), 'All sessions · 18 in 2 folders', 'with nothing on top there are no others');
  assert.equal(othersLabel({ sessions: 1, folders: 1, found: 'search' }), '1 other session found');
  assert.equal(othersLabel({ sessions: 0, folders: 0, found: 'filter' }), 'No other session found');
});

test('a search says how many of what it found are on top', () => {
  assert.equal(foundText('6 sessions found.', 0), '6 sessions found.');
  assert.equal(foundText('1 session found.', 1), '1 session found. 1 is on top.');
  assert.equal(foundText('9 sessions found.', 2), '9 sessions found. 2 are on top.');
});

const NOW = Date.parse('2026-12-23T15:00:00Z');
const words = (st, more = {}) => stateWords(st, { pill: pillFor(st), nowMs: NOW, ago: ageText, ...more });

test('the state is said in words, with its time', () => {
  assert.equal(words({ state: 'running' }, { sinceMs: NOW - 8 * 60000 }), 'Working 8m');
  assert.equal(words({ state: 'running' }, { sinceMs: NOW - 20000 }), 'Working');
  assert.equal(words({ state: 'long', longMinutes: 70 }, { sinceMs: NOW - 70 * 60000 }), 'Working 1h');
  assert.equal(words({ state: 'attention' }), 'Needs you');
  assert.equal(words({ state: 'ready' }, { usedMs: NOW - 3 * 60000 }), 'Finished 3m ago');
  assert.equal(words({ state: 'ready' }, { usedMs: NOW - 20000 }), 'Just finished');
  assert.equal(words({ state: 'idle' }), 'Idle');
  assert.equal(words({ state: '' }), 'Ended');
  assert.equal(words({ state: 'running', behind: true, agents: 2 }), 'Agents at work');
  assert.equal(words({ state: 'idle', waiting: true, workflows: { count: 1, started: 3, finished: 1 } }), 'Workflow at work');
});

test('what the pill says is not said twice', () => {
  assert.equal(words({ state: 'error', word: 'turn failed' }), '');
  assert.equal(words({ state: 'aside', asideText: 'until 16:00' }), '');
  assert.equal(words({ state: 'idle', limitText: 'limit until 16:00' }), '');
  assert.equal(words({ state: 'idle', unsent: true }), '');
});

test('what it is about: the question, the last words of this turn, the step it is at, or how the answer began', () => {
  const now = { said: 'All done. It has a test.', last: 'It has a test.', doing: 'Runs npm test' };
  assert.equal(saysOf({ state: 'attention' }, { now, question: 'Which one first?' }), 'Which one first?');
  assert.equal(saysOf({ state: 'attention' }, { now }), 'Runs npm test');
  assert.equal(saysOf({ state: 'running' }, { now }), 'It has a test.');
  assert.equal(saysOf({ state: 'running' }, { now: { ...now, last: '' } }), 'Runs npm test');
  assert.equal(saysOf({ state: 'ready' }, { now }), 'All done. It has a test.');
  assert.equal(saysOf({ state: 'error', errorText: 'The service is overloaded' }, { now }), 'The service is overloaded');
  assert.equal(saysOf({ state: 'idle' }), '');
});

test('with room for more it is all that Claude wrote last, when that fits', () => {
  const full = 'The zone is lost when the date is written. '.repeat(10).trim();
  const now = { said: 'The zone is lost', last: 'It has a test.', asks: 'Shall I?', doing: 'Runs npm test', full };
  const says = (state, more = {}, widthPx = 360, lines = 9) => saysOf({ state }, { now: { ...now, ...more }, lines, widthPx });
  assert.equal(says('ready'), full);
  assert.equal(says('running'), full);
  assert.equal(says('ready', {}, 360, 4), 'Shall I?', 'four lines are what a small card has');
  assert.equal(says('ready', { full: undefined }), 'Shall I?');
  assert.equal(says('running', { notes: 'The tests pass.' }), 'The tests pass.', 'what it noted since is newer');
  assert.equal(says('running', { last: '' }), 'Runs npm test', 'it is the answer of an earlier turn');
  assert.equal(says('ready', { typed: 'Go on' }), 'You: Go on');
  assert.equal(says('attention'), 'Runs npm test');
});

test('of a text that is too long for the card it is the end, or the beginning when it asks nothing', () => {
  const full = Array.from({ length: 30 }, (_, i) => `This is sentence number ${i + 10}.`).join(' ');
  const says = (state, now, lines = 9) => saysOf({ state }, { now: { full, said: full.slice(0, 240), ...now }, lines, widthPx: 360 });
  const asks = says('ready', { full: `${full} Shall I?`, asks: 'Shall I?', last: 'Shall I?' });
  assert.match(asks, /^This is sentence number \d\d\. .*number 39\. Shall I\?$/);
  assert.ok(asks.length > 400 && asks.length <= 9 * 360 / 6.2, `${asks.length}`);
  assert.match(says('running', { last: 'This is sentence number 39.' }), /^This is .*number 39\.$/);
  assert.ok(says('running', { last: 'This is sentence number 39.' }).length > 400);
  assert.equal(says('ready', { asks: '' }), full, 'the card cuts it at its last line');
  assert.match(says('ready', { asks: 'And now?', full: full + '\u2026', end: `${full.slice(-300)} And now?` }), /number 39\. And now\?$/, 'longer than what was read');
  const long = `Which of them ${'and which '.repeat(60)}one?`;
  assert.equal(says('ready', { full: long, asks: 'Which one?' }), 'Which one?', 'one sentence that is too long');
  assert.equal(says('ready', { asks: 'Shall I?', full: `${full} Shall I?` }, 4), 'Shall I?', 'four lines are what a small card has');
});

test('what the user typed last has a line of its own, unless the card says just that', () => {
  assert.equal(askedOf({ asked: 'Keep the zone' }, 'It has a test.'), 'You: Keep the zone');
  assert.equal(askedOf({ typed: 'Keep the zone' }, 'You: Keep the zone'), '');
  assert.equal(askedOf({ typed: 'Keep the zone' }, 'Runs npm test'), 'You: Keep the zone');
  assert.equal(askedOf({ typed: '/review 12', asked: 'Keep the zone' }, 'You: /review 12'), '', 'the older message is not what was typed last');
  assert.deepEqual([askedOf({}, 'x'), askedOf(null, '')], ['', '']);
});

test('the workflows of a card with two lines are a few words', () => {
  assert.equal(flowsText({ count: 2, started: 625, finished: 609, list: [] }), '2 workflows · 609/625');
  assert.equal(flowsText({ count: 1, started: 1, finished: 0 }), '1 workflow · 0/1');
  assert.equal(flowsText(null), '');
  assert.equal(agentsText({ agents: 1 }), '1 agent');
  assert.equal(agentsText({ agents: 0 }), '');
});

test('a workflow says how far it is, for how long it runs and what it used, as Claude Code does', () => {
  const at = (ms, tokens) => flowText({ started: 583, finished: 571, startedMs: NOW - ms, tokens }, NOW);
  assert.deepEqual(at(3.6 * 3600000, 55200000), { done: '571/583', time: '3h36m', tokens: '\u2193 55.2m tokens' });
  assert.deepEqual([45000, 59999, 60000, 12.9 * 60000, 3600000, 27.2 * 3600000, -5000].map((ms) => at(ms).time), ['45s', '59s', '1m', '12m', '1h0m', '27h12m', '0s']);
  assert.deepEqual([950, 1000, 1240, 310000, 999400, 999950, 4100000, 99960000, 1.2e9].map((n) => at(0, n).tokens.split(' ')[1]), ['950', '1k', '1.2k', '310k', '999k', '1m', '4.1m', '100m', '1.2b']);
  assert.deepEqual(flowText({ started: 3, finished: 1 }, NOW), { done: '1/3', time: '', tokens: '' }, 'what is not known is left out');
  assert.equal(at(0, 0).tokens, '');
});

test('two windows that do not have the same cards leave each other alone, and no card loses its place', () => {
  // One is marked as unread in the second window only: the first one never drew it.
  const second = orderOf({ kept: ['a', 'b'], active: ['a', 'x', 'b'], drawn: ['a', 'b'] });
  assert.deepEqual(second.kept, ['a', 'b', 'x']);
  assert.deepEqual(orderOf({ kept: second.kept, active: ['a', 'b'], drawn: ['a', 'b'] }), { kept: ['a', 'b', 'x'], order: ['a', 'b'] });
  // The first window drops one that the second still has, which puts it back where it stands there.
  const { kept } = orderOf({ kept: ['a', 'b', 'c'], active: ['b', 'c'], drawn: ['a', 'b', 'c'] });
  assert.deepEqual(kept, ['b', 'c']);
  assert.deepEqual(orderOf({ kept, active: ['a', 'b', 'c'], drawn: ['a', 'b', 'c'] }).kept, ['a', 'b', 'c']);
  assert.deepEqual(orderOf({ kept: ['a', 'c'], active: ['c', 'b', 'a'], drawn: ['a', 'b', 'c'] }).kept, ['a', 'b', 'c']);
});

test('one that runs and is not in the list for a moment, as right after a /clear, keeps its place', () => {
  const runs = (id) => id === 'b2';
  const gone = orderOf({ kept: ['a', 'b2', 'c'], active: ['a', 'c'], drawn: ['a', 'b2', 'c'], runs });
  assert.deepEqual(gone, { kept: ['a', 'b2', 'c'], order: ['a', 'c'] });
  assert.deepEqual(orderOf({ kept: gone.kept, active: ['a', 'c', 'b2'], drawn: ['a', 'c'], runs }).order, ['a', 'b2', 'c']);
});

test('one that has just finished says so in words that make sense', () => {
  const at = (usedMs) => stateWords({ state: 'ready' }, { usedMs, nowMs: 10 * 60000, ago: ageText });
  assert.deepEqual([at(10 * 60000 - 5000), at(7 * 60000)], ['Just finished', 'Finished 3m ago']);
});
