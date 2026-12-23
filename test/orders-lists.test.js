'use strict';
// Settings and lists that two or three windows change at the same time, with Undo in each, in a random order
// (test-support/orders-lists.js). At the end all windows show what main has, and no Undo has taken away what
// another window changed since. The seeds are always the same.
// More of them: ORDERS_ROUNDS=20000 node --test test/orders-lists.test.js

const test = require('node:test');
const { check } = require('../test-support/orders-plans');

const tests = check(require('../test-support/orders-lists'), {
  count: 200,
  orders: { // each of these was wrong
    'two windows move the same folder: Undo in the second leaves the move of the first': [{ drop: [1, 3, 1, 'after'] }, { drop: [2, 3, 1, 'after'] }, { rest: 1000 }, { undo: [2, 2] }],
    'two windows make the same group: Undo in the second leaves it': [{ drop: [2, 0, 4, 'into'] }, { drop: [1, 0, 4, 'into'] }, { rest: 1000 }, { undo: [2, 1] }],
    'Undo of a setting that another window changes in the same moment': [{ setting: [2, 'restoreOnStartup', 'off'] }, { rest: 1000 }, { setting: [1, 'restoreOnStartup', 'auto'] }, { settingBack: 2 }],
  },
});
for (const [about, run] of Object.entries(tests)) test(about, run);
