'use strict';
// A session goes from window to window while it is renamed, ends, is archived, is started again or goes on under
// another id: the code of main and of the pages, without Electron, with what they tell each other in a random order
// (test-support/orders-world.js). At the end every window says what main says, no text is lost or doubled, and each
// session that runs is in one window, or can be reached. The seeds are always the same.
// More of them: ORDERS_ROUNDS=20000 node --test test/orders-move.test.js

const test = require('node:test');
const { check } = require('../test-support/orders-plans');

const tests = check(require('../test-support/orders-move'), {
  count: 450,
  orders: { // each of these was wrong
    'a session is clicked in another window as it ends: the end closes the one before, not the new one': [{ ends: [1, 0] }, { open: [2, 1] }],
    'it is opened again while it is being archived: it does not run in the archive': [{ archive: [2, 1] }, { open: [2, 1] }, { let: ['p2', 3] }, { let: ['m1', 1] }, { open: [1, 1] }],
    'a /clear while the page comes back after a crash': [{ crash: 2 }, { let: ['m2', 4] }, { clear: 2 }, { ms: 20 }, { let: ['m2', 3] }, { let: ['o2', 2] }, { let: ['p2', 3] }],
    'a page that is loaded again while main starts a session for it': [{ open: [1, 2] }, { archive: [2, 1] }, { rest: 1000 }, { open: [1, 1] }, { reload: 1 }],
    'moved there and back before the first window has opened it': [{ move: [1, 1, 2] }, { let: ['p1', 1] }, { move: [2, 1, 1] }, { ms: 3000 }, { let: ['m1', 1] }, { ms: 60 }],
    'a fork while its row is opened': [{ move: [1, 1, 2] }, { rest: 1000 }, { move: [2, 1, 1] }, { let: ['p2', 1] }, { open: [1, 2] }, { let: ['m2', 1] }, { fork: 1 }, { ms: 1000 }, { open: [1, 1] }],
    'a /resume of the conversation that is opened with a click': [{ clear: 1 }, { rest: 1000 }, { resume: 1 }, { open: [1, 1] }],
    'a /resume of one that has just ended in that window': [{ move: [1, 1, 2] }, { rest: 1000 }, { ends: [1, 0] }, { let: ['o1', 1] }, { resume: 2 }, { let: ['f2', 1] }],
    'a /resume while main starts that conversation: no program is forgotten': [{ ends: [1, 1] }, { let: ['o1', 1] }, { resume: 2 }, { open: [2, 1] }, { let: ['p2', 2] }, { ms: 60 }],
    'a session comes to a window that gets its lists in the same moment': [{ rename: [1, 1, 'name 78'] }, { move: [2, 1, 1] }, { move: [2, 2, 1] }, { fork: 1 }, { let: ['f1', 3] }, { resume: 2 }, { move: [1, 1, 2] }],
    'one that comes, goes on and comes back at once: its text is there once': { windows: 3, steps: [{ move: [1, 1, 0] }, { rest: 1000 }, { move: [3, 1, 1] }, { move: [1, 1, 3] }, { move: [2, 2, 3] }, { move: [2, 1, 3] }] },
    'a /clear while it comes to a window, and its row is clicked in another': { windows: 3, steps: [{ move: [1, 1, 2] }, { move: [2, 1, 3] }, { rest: 1000 }, { ms: 9000 }, { clear: 1 }, { open: [1, 1] }] },
  },
});
for (const [about, run] of Object.entries(tests)) test(about, run);
