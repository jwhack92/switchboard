'use strict';
// What the bench reads from a profile and a trace about the longest stop (scripts/bench/longest-stretch.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { longestStretch, longestTask } = require('../scripts/bench/longest-stretch');

test('the longest stretch without a pause, and who was at work in it', () => {
  const node = (id, functionName, children = []) => ({ id, children, callFrame: { functionName, url: functionName.startsWith('(') ? '' : 'file:///app/a.js', lineNumber: 9 } });
  const profile = {
    nodes: [node(1, '(root)', [2, 3, 5]), node(2, '(idle)'), node(3, 'click', [4]), node(4, 'measure'), node(5, 'tick')],
    samples: [5, 2, 3, 4, 4, 2, 5],
    timeDeltas: [0, 4000, 50000, 10000, 30000, 30000, 50000, 1000], // each the time since the one before
  };
  const { ms, top, own } = longestStretch(profile);
  assert.equal(ms, 70);
  assert.deepEqual(top.map((one) => [one.name, one.ms]), [['click a.js:10', 70], ['measure a.js:10', 60]]);
  assert.deepEqual(own[0], { name: 'measure a.js:10', ms: 60, own: 60 });
});

test('the longest task of the page, and not one of another process', () => {
  const event = (name, ts, dur, tid = 1) => ({ ph: 'X', pid: 7, tid, name, ts: ts * 1000, dur: dur * 1000 });
  const found = longestTask([
    event('RunTask', 0, 500, 2), event('RunTask', 0, 20), event('Layout', 1, 5),
    event('RunTask', 100, 80), event('Layout', 101, 30), event('Layout', 140, 30), event('Paint', 175, 2),
  ]);
  assert.deepEqual(found, { ms: 80, parts: [{ name: 'Layout', ms: 60, count: 2 }, { name: 'Paint', ms: 2, count: 1 }] });
  assert.deepEqual(longestTask([]), { ms: 0, parts: [] });
});
