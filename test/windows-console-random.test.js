'use strict';
// The console of Windows as a model (test-support/windows-console.js), programs on it in a random order, and the
// terminal of the page: once things come to rest every line is there once, and the cursor stands where the console
// has it. The seeds are always the same.
// More of them: CONSOLE_ROUNDS=20000 node --test test/windows-console-random.test.js

const test = require('node:test');
require('../test-support/quick-timers').quickTurns({ resting: [1000] }); // before xterm; what packs the lines later need not come
const assert = require('node:assert/strict');

const { planOf, faultOf, smallest } = require('../test-support/windows-console');

const rounds = (usual) => Math.ceil(usual * (Number(process.env.CONSOLE_ROUNDS) || 1000) / 1000);
const lines = (count, length = 30) => Array.from({ length: count }, (_, i) => (i % 5 === 2 ? 4 * length : length));
const print = (count, length) => ({ print: { lengths: lines(count, length) } });
const [told, read] = [{ told: true }, { read: 0 }];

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

// --- Each of these was wrong ---

for (const [what, { builds = [10, 11], ...plan }] of Object.entries({
  'a program clears the screen and prints on before the console has the new size': { cols: 120, rows: 30, steps: [print(40), read, { size: [120, 40] }, { box: {} }, print(60, 50), told, read] },
  // On Windows 10 only: what comes back on Windows 11 is a guess of the model.
  'less is closed before the console has the new size': { builds: [10], cols: 120, rows: 30, steps: [print(12), read, { aside: {} }, read, { size: [100, 24] }, { back: {} }, told, read] },
  'a screen is cleared, and the terminal goes to a narrower window': { cols: 120, rows: 30, steps: [print(60), { key: { length: 20 } }, read, { cls: {} }, { key: { length: 9 } }, read, { move: [90, 30] }, told, read] },
  'the same with a taller window': { cols: 120, rows: 30, steps: [print(60), read, { cls: {} }, { key: { length: 9 } }, read, { move: [90, 45] }, told, read] },
  'a clear, and one row less, where the row on top was the rest of a line above it': { cols: 120, rows: 24, steps: [print(13, 40), read, { size: [72, 16] }, told, read, { cls: {} }, read, { size: [72, 15] }, told, read, print(20, 20), read] },
  'a clear at the old size in a terminal that is much lower by then': { cols: 51, rows: 6, steps: [{ size: [44, 20] }, told, read, { box: {} }, { size: [47, 6] }, { cls: {} }] },
})) {
  test(what, async () => { for (const build of builds) assert.equal(await faultOf({ build, ...plan }), null, `Windows ${build}`); });
}
