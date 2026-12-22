'use strict';
// Rows and icons that are the same are not looked into (public/morph-same.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { withoutTheSame } = require('../public/morph-same');

/** An element as far as it is asked about. text stands for all that is in it. */
const el = (localName, className = '', text = '') => ({
  localName, text, className,
  matches: (selector) => className.split(' ').includes(selector.slice(1)),
  isEqualNode(other) { return other.localName === localName && other.className === this.className && other.text === this.text; },
});
/** What the callback that morphdom gets answers for these two. */
function ask(options, from, to) {
  let given;
  withoutTheSame((a, b, o) => { given = o; return a; })('from', 'to', options);
  return given.onBeforeElUpdated(from, to);
}

test('a row or an icon that is the same is skipped, a changed one is not', () => {
  assert.equal(ask({}, el('div', 'session-item', 'a'), el('div', 'session-item', 'a')), false);
  assert.equal(ask({}, el('div', 'session-item', 'a'), el('div', 'session-item', 'b')), true);
  assert.equal(ask({}, el('div', 'session-item active'), el('div', 'session-item')), true);
  assert.equal(ask({}, el('svg', '', 'pin'), el('svg', '', 'pin')), false);
  assert.equal(ask({}, el('svg', '', 'pin'), el('svg', '', 'pinned')), true);
});

test('what is around the rows is always looked into', () => {
  assert.equal(ask({}, el('div', 'project-group', 'a'), el('div', 'project-group', 'a')), true);
});

test('the list has its say first, and what it carries over into the new row counts', () => {
  const says = (answer) => ({ onBeforeElUpdated: () => answer });
  assert.equal(ask(says(false), el('div'), el('div')), false);
  const replacement = el('div');
  assert.equal(ask(says(replacement), el('div'), el('div')), replacement);
  const carriesOver = { onBeforeElUpdated(from, to) { to.className = from.className; return true; } };
  assert.equal(ask(carriesOver, el('div', 'session-item dragging'), el('div', 'session-item')), false);
});

test('everything else reaches morphdom as it was given', () => {
  const getNodeKey = () => 'key';
  const seen = [];
  const morph = withoutTheSame((...args) => { seen.push(args); return 'result'; });
  assert.equal(morph('a', 'b', { childrenOnly: true, getNodeKey }), 'result');
  assert.equal(morph('a', 'b'), 'result');
  assert.deepEqual([seen[0][0], seen[0][1], seen[0][2].childrenOnly, seen[0][2].getNodeKey], ['a', 'b', true, getNodeKey]);
});
