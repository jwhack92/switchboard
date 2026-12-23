'use strict';
// The console of Windows as a model (test-support/windows-console.js), programs on it in a random order, and the
// terminal of the page: once things come to rest every line is there once, and the cursor stands where the console
// has it. The seeds are always the same.
// More of them: CONSOLE_ROUNDS=20000 node --test test/windows-console-random.test.js

const test = require('node:test');
const assert = require('node:assert/strict');

const { planOf, faultOf, smallest } = require('../test-support/windows-console');

const rounds = (usual) => Math.ceil(usual * (Number(process.env.CONSOLE_ROUNDS) || 1000) / 1000);

async function rightFor(count, options) {
  for (let seed = 1; seed <= count; seed++) {
    const plan = planOf(seed, options);
    if (!await faultOf(plan)) continue;
    const small = await smallest(plan);
    assert.fail(`${JSON.stringify(await faultOf(small))}\nwith ${JSON.stringify(small)}`);
  }
}

test('without a new size the page is the console', () => rightFor(rounds(60), { without: ['size', 'move', 'reload'] }));
test('with new sizes, moves and reloads, as they come on a usual day', () => rightFor(rounds(110), { isUsual: true }));
