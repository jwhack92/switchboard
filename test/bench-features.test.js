'use strict';

// The pure parts of the comparison of two versions (scripts/bench/features.js).
// The comparison itself needs a screen and is started by hand.

const test = require('node:test');
const assert = require('node:assert/strict');
const { verdict, leftBehind, compareTable } = require('../scripts/bench/features-table');
const { VIEWS } = require('../scripts/bench/features-views');

test('bench features: worse is more than a tenth, and more than what counts as noise', () => {
  assert.equal(verdict(100, 111), 'WORSE');
  assert.equal(verdict(100, 110), '');
  assert.equal(verdict(100, 80), 'better');
  assert.equal(verdict(10, 14, 5), '', 'below the noise');
  assert.equal(verdict(0, 3), 'WORSE', 'from nothing to something');
  assert.equal(verdict(-10, 5), 'WORSE', 'it shrank, and now it grows');
  assert.equal(verdict(undefined, 5), 'new');
  assert.equal(verdict(5, undefined), 'gone');
});

test('bench features: a view leaves something behind when both halves of the openings add to it', () => {
  const least = { nodes: 0.5 };
  const counts = (...nodes) => nodes.map((n, i) => ({ times: i * 100, nodes: n }));
  assert.deepEqual(leftBehind(counts(1000, 1300, 1600), least).nodes, { each: 3, grows: true });
  assert.equal(leftBehind(counts(1000, 1600, 1600), least).nodes.grows, false, 'a cache that is full');
  assert.equal(leftBehind(counts(1000, 1000, 1600), least).nodes.grows, false, 'once, late');
  assert.equal(leftBehind(counts(1000, 1020, 1040), least).nodes.grows, false, 'less than the noise');
});

test('bench features: the table has both versions, and says what is worse, new and gone', () => {
  const n = (name, value) => ({ group: 'start', name, unit: 'ms', value, least: 0 });
  const lines = compareTable([{ label: 'old', numbers: [n('list', 100), n('left', 3)] }, { label: 'now', numbers: [n('list', 150), n('help', 7)] }]);
  assert.match(lines[0], /old +now$/);
  assert.ok(lines.includes('start'));
  assert.match(lines.find((l) => l.includes('list')), /list, ms +100 +150 +WORSE$/);
  assert.match(lines.find((l) => l.includes('help')), /help, ms +– +7 +new$/);
  assert.match(lines.find((l) => l.includes('left')), /left, ms +3 +– +gone$/);
  assert.match(compareTable([{ label: 'now', numbers: [n('list', 150)] }]).at(-1), /list, ms +150$/);
});

test('bench features: each view has a name of its own and parts that are code', () => {
  assert.equal(new Set(VIEWS.map((v) => v.name)).size, VIEWS.length);
  for (const { name, needs, open, shown, close, gone } of VIEWS) {
    for (const part of [`(${needs})`, `{ ${open} }`, `(${shown})`, `{ ${close} }`, `(${gone})`]) assert.doesNotThrow(() => new Function(part), `${name}: ${part}`);
  }
});
