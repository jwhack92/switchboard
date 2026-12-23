'use strict';
// A terminal that gets other sizes at any moment, while a console prints and the page still has
// some of it to read: afterwards it is, cell for cell, one that never let anything wait
// (test-support/waiting-text.js). On the settings of Windows, and on those where no console draws again.

const test = require('node:test');
require('../test-support/quick-timers').quickTurns({ resting: [1000] }); // before xterm; what packs the lines later need not come
const assert = require('node:assert/strict');
const { planOf, differenceOf } = require('../test-support/waiting-text');

for (const isWindows of [true, false]) {
  test(`sizes at any moment, ${isWindows ? 'with the console of Windows' : 'on macOS and Linux'}: nothing is read at another size than it was printed for`, async () => {
    for (let seed = 0; seed < 120; seed++) {
      const found = await differenceOf(planOf(seed, { isWindows }));
      assert.equal(found, null, `seed ${seed}: ${JSON.stringify(found)}`);
    }
  });
}

test('without the reading before a new size most of them are another one: the plans are about that', async () => {
  let others = 0;
  for (let seed = 0; seed < 20; seed++) if (await differenceOf(planOf(seed), { isUnread: true })) others++;
  assert.ok(others > 10, `${others} of 20`);
});
