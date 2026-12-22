'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createRepeatHook } = require('../log-repeats');

test('an error that comes back is written three times, then once in ten minutes with the number left out', () => {
  let now = 0;
  const hook = createRepeatHook({ now: () => now });
  const say = (level = 'error', name = 'file', ...data) => hook({ level, data: data.length ? data : ['[x] failed', new Error('disk')] }, {}, name);
  assert.deepEqual([1, 2, 3, 4, 5].map(() => !!say()), [true, true, true, false, false]);
  assert.ok(say('error', 'console'), 'the other transport is counted by itself');
  assert.ok(say('error', 'file', '[x] failed', new Error('another')));
  for (let i = 0; i < 9; i++) assert.ok(say('info'), 'an info line is always written');
  now = 10 * 60 * 1000 + 1;
  assert.equal(say().data.at(-1), '(and 2 more times before)');
  assert.equal(say(), false);
});

test('what cannot be made a text is written', () => {
  const hook = createRepeatHook();
  for (let i = 0; i < 5; i++) assert.ok(hook({ level: 'error', data: [Object.create(null)] }, {}, 'file'));
});
