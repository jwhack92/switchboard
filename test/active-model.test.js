'use strict';
// The rules of the active sessions on top of the list (public/active-model.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { planOf, pxOf, linesFor, huesOf, phaseOf, nowOf, textInTime, orderOf, groupsOf, moveSession, moveGroup, othersLabel, foundText, isYours, stateWords, stateParts, saysOf, askedOf, flowsText, flowText, agentsText } = require('../public/active-model');
const { ageText } = require('../public/sidebar-model');
const { pillFor } = require('../public/session-state');

/** A card with all it can have. */
const FULL = { title: 1, lines: 3, now: true, next: true, context: true, flows: 0 };
const plan = (cards, availablePx, more = {}) => planOf({ availablePx, cards: cards.map((card, i) => ({ id: `s${i}`, ...FULL, ...card })), ...more });
const of = ({ cards }, part) => cards.map((card) => card[part]);
/** What stays free of the list, but for the count line and that of all others. */
const left = (it, availablePx) => availablePx - 65 - pxOf(it);

test('a card is as high as what is in it, and no higher', () => {
  const small = plan([{ lines: 1, now: false, next: false, context: false }], 900);
  const large = plan([{ flows: 1 }], 900);
  assert.deepEqual([small.size, pxOf(small)], ['large', 48 + 12 + 20 + 4 + 18]);
  assert.equal(pxOf(large), 48 + 12 + 20 + 4 + 54 + 39 + 56 + 21);
  assert.equal(pxOf(plan([{ flows: 1 }], 4000)), pxOf(large), 'more room makes no card larger');
  assert.equal(pxOf(plan([{ title: 2, lines: 0, now: false, next: false, context: false }], 900)), 48 + 12 + 40, 'a terminal');
});

test('only the room decides how large they are', () => {
  const size = (count, availablePx) => plan(Array(count).fill({ lines: 2 }), availablePx).size;
  assert.deepEqual([1, 3, 4, 5].map((n) => size(n, 610)), ['large', 'large', 'large', 'large']);
  assert.deepEqual([5, 6, 7].map((n) => size(n, 600)), ['large', 'two', 'line']);
  assert.equal(size(9, 1400), 'large');
  assert.equal(size(21, 9000), 'line');
  assert.equal(size(1, 100), 'two', 'one says what it is at, whatever the height');
});

test('three sessions, two with a workflow and one with a long name, are large in a list of 641 px', () => {
  const it = plan([{ lines: 2, flows: 1 }, { title: 2, flows: 1 }, { lines: 2 }], 641);
  assert.equal(it.size, 'large');
  assert.ok(left(it, 641) >= 0);
  assert.deepEqual([of(it, 'title'), of(it, 'lines'), of(it, 'now')], [[1, 2, 1], [2, 2, 2], [true, true, true]]);
});

test('what there is no room for is given up in this order', () => {
  // One card with a workflow, one pixel less than it needs each time.
  const seen = [];
  let px = 65 + pxOf(plan([{ asks: true, flows: 1 }], 4000));
  for (let it = plan([{ asks: true, flows: 1 }], px); it.size === 'large'; it = plan([{ asks: true, flows: 1 }], px)) {
    const { lines, asks, now, next, isLine, title, context } = it.cards[0];
    seen.push([asks, lines, isLine, next, now, context].join());
    assert.equal(title, 1);
    px = 65 + pxOf(it) - 1;
  }
  assert.deepEqual(seen, ['true,3,false,true,true,true', 'false,3,false,true,true,true', 'false,2,false,true,true,true', 'false,2,true,true,true,true',
    'false,2,true,false,true,true', 'false,2,true,false,false,true', 'false,2,true,false,false,false', 'false,1,true,false,false,false']);
});

test('Next and Now stand there whole where there is room, and nothing else is given up for that', () => {
  const both = [{ lines: 2, nowLines: 2, nextLines: 3 }, { lines: 2, now: false, nextLines: 2 }];
  const rows = (it) => it.cards.map(({ now, next, nowLines, nextLines }) => [now && nowLines, next && nextLines]);
  const whole = plan(both, 4000);
  assert.deepEqual(rows(whole), [[2, 3], [false, 2]]);
  const oneEach = both.map((card) => ({ ...card, nowLines: 1, nextLines: 1 }));
  const least = pxOf(plan(oneEach, 4000));
  assert.equal(pxOf(whole), least + 4 * 18);
  // From one line each to all of them: what there is no room for is only cut off.
  const seen = [0, 1, 2, 3, 4].map((n) => rows(plan(both, 65 + least + n * 18)).flat().join());
  assert.deepEqual(seen, ['1,1,false,1', '1,2,false,1', '1,2,false,2', '1,3,false,2', '2,3,false,2']);
  for (let px = 100; px < 65 + pxOf(whole) + 20; px += 5) {
    const [it, plain] = [plan(both, px), plan(oneEach, px)];
    for (const part of ['lines', 'now', 'next', 'context']) assert.deepEqual(of(it, part), of(plain, part), `${part} at ${px}`);
    assert.equal(it.size, plain.size);
    if (it.size === 'large') assert.ok(left(it, px) >= 0, `at ${px}`);
  }
  assert.deepEqual(rows(plan([{ nextLines: 9 }], 4000)), [[1, 3]], 'no more than three');
});

test('the highest card gives up first, and all workflows change their look together', () => {
  const both = [{ asks: true, flows: 2 }, { lines: 3, flows: 1 }];
  const all = pxOf(plan(both, 4000));
  assert.deepEqual(of(plan(both, 65 + all - 1 - 18), 'lines'), [2, 3]);
  for (let px = 300; px < 65 + all; px += 7) assert.equal(new Set(of(plan(both, px), 'isLine')).size, 1, `at ${px}`);
});

test('the plan never needs more than there is, whatever the height, and says no less in a higher list', () => {
  const cards = [{ flows: 2 }, {}, { flows: 7 }];
  let before = 0;
  for (let px = 200; px < 2600; px += 7) {
    const it = plan(cards, px);
    if (it.size !== 'large') { assert.equal(before, 0); continue; }
    assert.ok(left(it, px) >= 0, `${px}: ${left(it, px)}`);
    const says = of(it, 'lines').reduce((a, b) => a + b) + of(it, 'flows').reduce((a, b) => a + b);
    assert.ok(says >= before, `at ${px}`);
    before = says;
  }
  assert.equal(before, 9 + 8);
});

test('five in a list of 645 px keep their band and their name, and all have their context or none', () => {
  const five = [{ flows: 1 }, {}, {}, { flows: 1 }, {}];
  const it = plan(five, 645);
  assert.deepEqual([it.size, of(it, 'flows')], ['large', [1, 0, 0, 1, 0]]);
  for (let px = 500; px < 1200; px += 7) assert.equal(new Set(of(plan(five, px), 'context')).size, 1, `at ${px}`);
});

test('a second line that was only held gives its room to its own card, and lines come back to one without a text of a model', () => {
  const held = Array(5).fill({ lines: 1, held: 2 });
  assert.deepEqual(of(plan(held, 890), 'next'), Array(5).fill(true), 'they lost it, though everything had room');
  for (let px = 300; px < 1000; px += 1) {
    const it = plan(held, px);
    assert.ok(it.size !== 'large' || left(it, px) >= 0, `at ${px}`);
    // One of them gets a real second line: nothing changes in the others.
    const other = plan([{ lines: 2, held: 2 }, ...held.slice(1)], px);
    assert.deepEqual([other.size, other.cards.slice(1)], [it.size, it.cards.slice(1)], `at ${px}`);
  }
  const plain = plan(Array(3).fill({ lines: 3, asks: true, now: false, next: false }), 463);
  assert.deepEqual([plain.size, left(plain, 463) < 18], ['large', true], `${left(plain, 463)} px stay empty`);
});

test('more than six workflows, or no room for them: one line stands for the rest', () => {
  const nine = { flows: 9 };
  assert.deepEqual([of(plan([nine], 2000), 'flows'), of(plan([nine], 2000), 'isMore')], [[6], [true]]);
  const low = plan([nine, { flows: 2 }], 520);
  assert.deepEqual([low.size, of(low, 'isLine')], ['large', [true, true]]);
  assert.ok(low.cards[0].flows >= 1 && low.cards[0].flows <= 3 && low.cards[0].isMore, JSON.stringify(low.cards[0]));
});

test('pinned ones take their lines first, but not more than four of them', () => {
  const at = (pinned, linePx) => plan([{}, {}, {}, {}], 610, { pinned, linePx }).size;
  assert.deepEqual([at(0), at(4), at(4, 45), at(40)], ['large', 'large', 'two', 'large']);
});

test('rows count as the others do', () => {
  assert.equal(pxOf(plan(Array(12).fill({}), 600)), 0);
});

test('sessions of one project have one header, and each a frame of its own', () => {
  const bare = { title: 1, lines: 0, now: false, next: false, context: false };
  const px = (groups, availablePx = 4000) => pxOf(plan(groups.map((group) => ({ ...bare, group })), availablePx));
  assert.equal(px(['a']), 41 + 7 + 32);
  assert.equal(px(['a', 'a']), 41 + 2 * (7 + 32));
  assert.equal(px(['a', 'b']), 2 * (41 + 7 + 32));
  assert.equal(px(['a', 'a', 'b', 'a']), 2 * 41 + 4 * (7 + 32));
  assert.deepEqual([plan([{ group: 'a' }, { group: 'b' }, { group: 'a' }], 900).groups, plan([{}, {}], 900).groups], [2, 2]);
  // Of two lines each: the headers and the frames are counted as well, and stand closer together.
  const two = plan(Array(8).fill({ group: 'a' }), 65 + 38 + 8 * (5 + 46));
  assert.deepEqual([two.size, pxOf(two)], ['two', 38 + 8 * (5 + 46)]);
  assert.equal(plan(Array(8).fill({ group: 'a' }), 65 + 38 + 8 * (5 + 46) - 1).size, 'line');
});

test('of two lines a card without anything for the second one has only the first', () => {
  const cards = [{ group: 'a', isBare: true }, { group: 'a' }, { group: 'b' }];
  const low = plan(cards, 300);
  assert.deepEqual([low.size, pxOf(low)], ['two', 2 * 38 + 3 * 5 + 28 + 2 * 46]);
  assert.equal(plan(cards, 65 + pxOf(low)).size, 'two', 'its room is enough');
  assert.equal(plan(cards, 64 + pxOf(low)).size, 'line');
});

test('one to twenty sessions in one to eight projects never need more than there is', () => {
  const sizes = new Set();
  for (let groups = 1; groups <= 8; groups += 1) {
    for (let count = groups; count <= 20; count += 1) {
      const cards = Array.from({ length: count }, (_, i) => ({ group: `p${i % groups}`, title: 1 + i % 2, lines: i % 4, flows: i % 3, nowLines: 2, nextLines: 3 }));
      for (let px = 200; px < 4200; px += 83) {
        const it = plan(cards, px);
        sizes.add(it.size);
        assert.equal(it.groups, groups);
        if (it.size === 'line') assert.ok(count > 1 && px < 65 + groups * 38 + count * (5 + 46), `${count} in ${groups} at ${px}: there is room for two lines`);
        else if (count > 1) assert.ok(left(it, px) >= 0, `${count} in ${groups} at ${px}: ${left(it, px)}`);
      }
    }
  }
  assert.deepEqual([...sizes].sort(), ['large', 'line', 'two']);
});

test('without a text of a model there are as many lines as it needs, and three at most', () => {
  assert.deepEqual([linesFor(0, false), linesFor(1, true), linesFor(2, true), linesFor(9, true)],
    [{ lines: 0, asks: false }, { lines: 1, asks: true }, { lines: 2, asks: true }, { lines: 3, asks: true }]);
});

test('a project gets the first color that no other has, and keeps it', () => {
  const three = huesOf({}, ['a', 'b', 'c']);
  assert.deepEqual(three, { a: 1, b: 2, c: 3 });
  assert.deepEqual(huesOf(three, ['d', 'b']), { a: 1, b: 2, c: 3, d: 4 });
  assert.deepEqual(huesOf({ a: 1, c: 3 }, ['b']), { a: 1, b: 2, c: 3 });
  const eight = huesOf({}, [...'abcdefgh']);
  assert.deepEqual(Object.values(eight), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(huesOf(eight, ['a', 'b', 'i']).i, 3, 'then one that no card beside it has');
});

test('no two projects on screen have one color while another is free, however many there were', () => {
  let hues = huesOf({}, [...'abcdefgh']);
  hues = huesOf(hues, ['i'], ['i']);
  hues = huesOf(hues, ['a', 'i'], ['a']);
  assert.notEqual(hues.a, hues.i);
  assert.equal(Object.keys(hues).length, 8, 'a color is given back');
  // The one whose card is longest ago gives its color, not the one that came back just now.
  assert.deepEqual(huesOf({ a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7, h: 8 }, ['a'], ['a']), { b: 2, c: 3, d: 4, e: 5, f: 6, g: 7, h: 8, a: 1 });
  assert.equal(huesOf(huesOf(huesOf({}, [...'abcdefgh']), ['a'], ['a']), ['i'], ['i']).i, 2);
  // More than eight at once: two have the same, until one of them comes anew.
  const nine = huesOf({}, [...'abcdefghi']);
  assert.equal(nine.i, nine.a);
  const apart = huesOf(nine, ['a', 'i'], ['i']);
  assert.notEqual(apart.a, apart.i);
  assert.equal(JSON.stringify(huesOf(nine, ['c', 'a'])), JSON.stringify(nine), 'a draw alone writes nothing, or two windows would do so in turns');
});

test('a card keeps its place, and a new one comes last', () => {
  assert.deepEqual(orderOf({ kept: ['a', 'b', 'c'], active: ['c', 'd', 'b', 'a'] }), { kept: ['a', 'b', 'c', 'd'], order: ['a', 'b', 'c', 'd'] });
  assert.deepEqual(orderOf({ kept: ['a', 'b', 'c'], active: ['c', 'a'] }), { kept: ['a', 'c'], order: ['a', 'c'] });
  assert.deepEqual(orderOf({ kept: ['a', 'c'], active: ['b', 'c', 'a'] }).order, ['a', 'c', 'b'], 'one that comes back is a new one');
});

// Of which project a session is, by its first letter.
const keyOf = (id) => id[0];

test('the projects stand in the order of their first session, each with its sessions in theirs', () => {
  assert.deepEqual(groupsOf(['b1', 'a1', 'b2', 'c1', 'a2'], keyOf), [{ key: 'b', ids: ['b1', 'b2'] }, { key: 'a', ids: ['a1', 'a2'] }, { key: 'c', ids: ['c1'] }]);
  assert.deepEqual(groupsOf([], keyOf), []);
});

test('a session that is moved stays in its project, and the project where it is', () => {
  const kept = ['a1', 'b1', 'a2', 'b2'];
  const order = { kept, keyOf };
  // The first one of a project goes down: without the projects written one after the other, "b" would be the first.
  assert.deepEqual(moveSession(order, 'a1', 'a2', true), ['a2', 'a1', 'b1', 'b2']);
  assert.deepEqual(moveSession(order, 'b2', 'b1', false), ['a1', 'a2', 'b2', 'b1']);
  for (const [id, over, after] of [['a1', 'a2', false], ['a1', 'b1', true], ['a1', 'a1', true], ['x', 'a1', true]]) assert.equal(moveSession(order, id, over, after), kept, `${id} at ${over}: nothing is written`);
});

test('a project is moved with all its sessions', () => {
  const kept = ['a1', 'b1', 'a2', 'c1'];
  const order = { kept, keyOf };
  assert.deepEqual(moveGroup(order, 'c', 'a', false), ['c1', 'a1', 'a2', 'b1']);
  assert.deepEqual(moveGroup(order, 'a', 'b', true), ['b1', 'a1', 'a2', 'c1']);
  for (const [key, over, after] of [['a', 'b', false], ['a', 'a', true], ['x', 'a', true], ['a', 'x', true]]) assert.equal(moveGroup(order, key, over, after), kept, `${key} at ${over}: nothing is written`);
});

test('one whose project this window does not know stays after the one it stands after, whatever is moved', () => {
  const order = { kept: ['x1', 'a1', 'x2', 'b1', 'a2', 'x3'], keyOf: (id) => (id[0] === 'x' ? '' : id[0]) };
  assert.deepEqual(moveGroup(order, 'b', 'a', false), ['x1', 'b1', 'a1', 'x2', 'a2', 'x3']);
  assert.deepEqual(moveSession(order, 'a2', 'a1', false), ['x1', 'a2', 'x3', 'a1', 'x2', 'b1']);
});

test('a project keeps its place when its first session ends', () => {
  const kept = ['a1', 'b1', 'a2'];
  const order = (more) => groupsOf(orderOf({ kept, active: ['b1', 'a2'], drawn: kept, ...more }).order, keyOf).map(({ key }) => key);
  assert.deepEqual(order({ keyOf }), ['a', 'b']);
  // One that comes joins the last one of its project, and nothing else moves.
  assert.deepEqual(groupsOf(orderOf({ kept, active: ['a3', ...kept], drawn: kept, keyOf }).order, keyOf), [{ key: 'a', ids: ['a1', 'a2', 'a3'] }, { key: 'b', ids: ['b1'] }]);
  assert.deepEqual(orderOf({ kept, active: ['c1', ...kept], drawn: kept, keyOf }).kept, [...kept, 'c1'], 'as long as none goes the order is not written anew');
});

test('a project stands where its first session does, also when only another window shows that one', () => {
  const kept = ['a1', 'b1', 'a2'];
  const without = orderOf({ kept, active: ['b1', 'a2'], drawn: [], keyOf });
  assert.deepEqual(without, { kept, order: ['a2', 'b1'] });
  // It comes back, and nothing else moves.
  assert.deepEqual(orderOf({ kept, active: ['b1', 'a2', 'a1'], drawn: without.order, keyOf }).order, ['a1', 'a2', 'b1']);
});

test('a start that finds the first session of a project gone leaves the project where it was', () => {
  assert.deepEqual(orderOf({ kept: ['a1', 'b1', 'a2'], active: ['b1', 'a2'], drawn: null, keyOf }), { kept: ['a2', 'b1'], order: ['a2', 'b1'] });
});

test('two windows with other cards: nothing but the one that goes changes its place in either', () => {
  // By a fixed row of numbers, so each run is the same.
  let seed = 7;
  const random = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n; };
  for (let run = 0; run < 150; run += 1) {
    let [kept, n] = [[], 0];
    const windows = [{ active: new Set(), drawn: [] }, { active: new Set(), drawn: [] }];
    const running = new Set();
    const log = [];
    for (let step = 0; step < 25; step += 1) {
      const before = windows.map(({ drawn }) => drawn);
      const [what, unreadIn] = [random(3), random(2)];
      if (what === 0 || running.size < 4) {
        const id = 'abcde'[random(5)] + n++;
        running.add(id);
        for (const { active } of windows) active.add(id);
        log.push(`${id} starts`);
      } else {
        // One ends, and stays unread in one of the windows; or it is read there.
        const { active } = windows[1 - unreadIn];
        const ids = what === 1 ? [...running] : [...active].filter((id) => !running.has(id));
        if (!ids.length) continue;
        const id = ids[random(ids.length)];
        active.delete(id);
        running.delete(id);
        log.push(`${id} goes in ${1 - unreadIn}`);
      }
      for (let i = 0; i < 4; i += 1) for (const one of windows) ({ kept, order: one.drawn } = orderOf({ kept, active: [...one.active], drawn: one.drawn, keyOf }));
      const both = (a, b) => a.filter((id) => b.includes(id)).join();
      windows.forEach(({ drawn }, i) => assert.equal(both(drawn, before[i]), both(before[i], drawn), `window ${i}: ${log.join(', ')}`));
      assert.equal(both(windows[0].drawn, windows[1].drawn), both(windows[1].drawn, windows[0].drawn), `one order in both: ${log.join(', ')}`);
    }
  }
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
  assert.deepEqual([5000, 25 * 60000, 3 * 3600000].map((ms) => words({ state: 'idle' }, { usedMs: NOW - ms })), ['Idle', 'Idle 25m', 'Idle 3h']);
  assert.deepEqual(stateParts('Idle 25m'), ['Idle', ' 25m', '']);
  assert.equal(words({ state: '' }), 'Ended');
  assert.equal(words({ state: 'running', behind: true, agents: 2 }), 'Agents at work');
  assert.equal(words({ state: 'idle', waiting: true, workflows: { count: 1, started: 3, finished: 1 } }), 'Workflow at work');
});

test('the state has parts, so that its number is what stays', () => {
  for (const [text, parts] of [['Finished 12m ago', ['Finished', ' 12m', ' ago']], ['Working 3h', ['Working', ' 3h', '']], ['Workflow at work', ['Workflow', '', ' at work']], ['Just finished', ['Just finished', '', '']], ['Needs you', ['Needs you', '', '']], ['', ['', '', '']]]) {
    assert.deepEqual(stateParts(text), parts);
  }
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

test('the text of a model stands there, but not over a question or an error', () => {
  const text = { where: 'The export is repaired.', now: 'Runs the tests', next: '', atMs: NOW };
  const now = { said: 'All done.', last: 'It has a test.', typed: 'Go on' };
  for (const state of ['running', 'long', 'ready', 'idle', '']) assert.equal(saysOf({ state }, { text, now }), 'The export is repaired.');
  assert.equal(saysOf({ state: 'attention' }, { text, now, question: 'Which one first?' }), 'Which one first?');
  assert.equal(saysOf({ state: 'attention' }, { text, now }), 'The export is repaired.', 'its question is not read yet');
  assert.equal(saysOf({ state: 'error', errorText: 'The service is overloaded' }, { text, now }), 'The service is overloaded');
});

test('what it does now is said only while it does something', () => {
  const text = { where: 'x', now: 'Runs the tests', next: '', atMs: NOW };
  assert.deepEqual(['running', 'long', 'ready', 'idle', 'aside', 'attention', 'error', ''].map((state) => nowOf({ state }, text)), ['Runs the tests', 'Runs the tests', '', '', '', '', '', '']);
  assert.equal(nowOf({ state: 'idle', limitText: 'limit until 16:00' }, text), '');
  assert.equal(nowOf({ state: 'ready', waiting: true }, text), 'Runs the tests', 'its workflow goes on');
  assert.deepEqual([nowOf({ state: 'running' }, text, NOW + 1), nowOf({ state: 'running' }, text, NOW - 1), nowOf({ state: 'running' }, null)], ['', 'Runs the tests', ''], 'it rested since');
  assert.deepEqual([{ state: 'error' }, { state: 'attention' }, { state: 'long' }, { state: 'idle', waiting: true }, { state: 'ready' }, { state: '' }].map(phaseOf), ['error', 'attention', 'works', 'works', 'over', 'over']);
});

test('it waits for the user only while it rests, with a next step that is for the user and not answered since', () => {
  const text = { where: 'x', now: '', next: 'Your choice of a name', isYours: true, atMs: NOW + 9000, wordsMs: NOW };
  const states = [{ state: 'ready' }, { state: 'idle' }, { state: 'running' }, { state: 'long' }, { state: 'attention' }, { state: 'error' }, { state: 'aside' }, { state: '' }, { state: 'idle', waiting: true }, { state: 'idle', behind: 2 }];
  assert.deepEqual(states.map((st) => isYours(st, text)), [true, true, false, false, false, false, false, false, false, false]);
  assert.deepEqual([null, { ...text, isYours: false }, { ...text, next: '' }].map((one) => isYours({ state: 'idle' }, one)), [false, false, false]);
  assert.deepEqual([NOW + 1, NOW, NOW - 1, 0].map((promptMs) => isYours({ state: 'idle' }, text, promptMs)), [false, true, true, true], 'by the words it is about: it can be written after the answer');
});

test('a text that is old while its session went on does not stand there', () => {
  const text = { where: 'The export is repaired.', now: '', next: '', atMs: NOW };
  assert.equal(textInTime(text, NOW + 12 * 60000), text);
  assert.equal(textInTime(text, NOW - 24 * 3600000), text, 'nothing happened since');
  assert.equal(textInTime(text, NOW + 31 * 60000), null);
  assert.deepEqual([textInTime(null, NOW), textInTime({ where: '', atMs: NOW }, NOW)], [null, null]);
});

test('what the user typed last has a line of its own, unless the card says just that', () => {
  assert.equal(askedOf({ asked: 'Keep the zone' }, 'It has a test.'), 'You: Keep the zone');
  assert.equal(askedOf({ typed: 'Keep the zone' }, 'You: Keep the zone'), '');
  assert.equal(askedOf({ typed: 'Keep the zone' }, 'Runs npm test'), 'You: Keep the zone');
  assert.equal(askedOf({ typed: '/review 12', asked: 'Keep the zone' }, 'You: /review 12'), '', 'the older message is not what was typed last');
  assert.deepEqual([askedOf({}, 'x'), askedOf(null, '')], ['', '']);
});

test('the workflows of a card with two lines are a few words', () => {
  assert.deepEqual(flowsText({ count: 2, started: 625, finished: 609, list: [] }), ['2 workflows', '609 done']);
  assert.deepEqual(flowsText({ count: 1, started: 1, finished: 0, list: [{ planned: 8 }] }), ['1 workflow', '0/8']);
  assert.deepEqual(flowsText({ count: 1, started: 1, finished: 0 }), ['1 workflow', '1 running']);
  assert.deepEqual(flowsText(null), []);
  assert.equal(agentsText({ agents: 1 }), '1 agent');
  assert.equal(agentsText({ agents: 0 }), '');
});

test('a workflow says how far it is, for how long it runs and what it used', () => {
  const at = (ms, tokens) => flowText({ started: 583, finished: 571, startedMs: NOW - ms, tokens }, NOW);
  assert.deepEqual(at(3.6 * 3600000, 55200000), { done: '571 done', running: '12 running', time: '3h36m', tokens: '\u2193 55.2m tokens' });
  assert.deepEqual([45000, 59999, 60000, 12.9 * 60000, 3600000, 27.2 * 3600000, -5000].map((ms) => at(ms).time), ['45s', '59s', '1m', '12m', '1h0m', '27h12m', '0s']);
  assert.deepEqual([950, 1000, 1240, 310000, 999400, 999950, 4100000, 99960000, 1.2e9].map((n) => at(0, n).tokens.split(' ')[1]), ['950', '1k', '1.2k', '310k', '999k', '1m', '4.1m', '100m', '1.2b']);
  assert.deepEqual(flowText({ started: 3, finished: 1 }, NOW), { done: '1 done', running: '2 running', time: '', tokens: '' }, 'what is not known is left out');
  assert.deepEqual(flowText({ started: 583, finished: 571, planned: 948 }, NOW), { done: '571/948', running: '', time: '', tokens: '' });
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

test('where the bars of all go, what a model wrote comes back into the room', () => {
  for (const count of [3, 4, 5, 6, 7]) {
    for (let px = 300; px < 1300; px += 3) {
      const it = plan(Array(count).fill({ lines: 2 }), px);
      if (it.size === 'large' && of(it, 'now').includes(false)) assert.ok(left(it, px) < 21, `${count} at ${px}: ${left(it, px)} free, and no Now`);
    }
  }
});

test('a text that gets a second line changes no other card, and no line is kept empty for it', () => {
  for (let px = 300; px < 1300; px += 3) {
    const [one, two] = [1, 2].map((lines) => plan([{ lines, held: 2 }, ...Array(4).fill({ lines: 2, held: 2 })], px));
    assert.deepEqual([one.size, one.cards.slice(1)], [two.size, two.cards.slice(1)], `at ${px}`);
    if (one.size === 'large') assert.equal(one.cards[0].lines, 1);
  }
});

test('two windows with nine projects between them do not take the colors from each other in turns', () => {
  const windows = [[...'abcdefgh'], [...'bcdefghi']];
  let hues = {}, writes = 0;
  const had = [new Set(), new Set()];
  for (let round = 0; round < 10; round++) {
    for (const [i, keys] of windows.entries()) {
      const next = huesOf(hues, keys, keys.filter((key) => !had[i].has(key)));
      had[i] = new Set(keys);
      if (JSON.stringify(next) !== JSON.stringify(hues)) writes += 1;
      hues = next;
      assert.ok(keys.every((key) => hues[key]), 'each has a color');
    }
  }
  assert.ok(writes <= 4, `${writes} writes`);
});
