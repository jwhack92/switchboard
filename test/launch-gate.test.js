'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createLaunchGate } = require('../launch-gate');

const deferred = () => {
  const d = {};
  d.promise = new Promise((resolve, reject) => { d.resolve = resolve; d.reject = reject; });
  return d;
};

test('launch-gate: calls for one id run one after the other, another id does not wait', async () => {
  const run = createLaunchGate();
  const events = [];
  const first = deferred();
  const a = run('s1', async () => { events.push('a starts'); await first.promise; events.push('a ends'); return 'a'; });
  assert.deepEqual(events, ['a starts'], 'a free id starts at once');
  const b = run('s1', () => { events.push('b'); return 'b'; });
  const c = run('s1', () => { events.push('c'); return 'c'; });
  assert.equal(await run('s2', () => 'other'), 'other');
  assert.deepEqual(events, ['a starts']);
  first.resolve();
  assert.deepEqual(await Promise.all([a, b, c]), ['a', 'b', 'c']);
  assert.deepEqual(events, ['a starts', 'a ends', 'b', 'c']);
});

test('launch-gate: a launch that throws reaches its own caller only, and the next one runs', async () => {
  const run = createLaunchGate();
  const a = run('s1', async () => { throw new Error('no server'); });
  const b = run('s1', () => 'b');
  await assert.rejects(a, /no server/);
  assert.equal(await b, 'b');
  await assert.rejects(run('s1', () => { throw new Error('at once'); }), /at once/);
  assert.equal(await run('s1', () => 'free again'), 'free again');
});
