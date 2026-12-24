'use strict';
// A session goes from window to window while it is renamed, ends, is archived, is started again or goes on under
// another id: the code of main and of the pages, without Electron, with what they tell each other in a random order
// (test-support/orders-world.js). At the end every window says what main says, no text is lost or doubled, and each
// session that runs is in one window, or can be reached; each that ended is told of by its window, and by none once
// it runs again. The seeds are always the same.
// More of them: ORDERS_ROUNDS=20000 node --test test/orders-move.test.js

const test = require('node:test');
const { check } = require('../test-support/orders-plans');

const tests = check(require('../test-support/orders-move'), {
  count: 350,
  everywhere: {
    'it goes to another window: a crash or a load of that page, or its end, after each message': { steps: [{ move: [1, 1, 2] }], then: [[{ crash: 2 }], [{ reload: 2 }], [{ ends: [1, 1] }], [{ ends: [1, 1] }, { crash: 2 }]] },
    'its page crashes: its end, a click on it, or another crash, after each message': { steps: [{ crash: 1 }], then: [[{ ends: [1, 1] }], [{ ends: [1, 1] }, { open: [1, 1] }], [{ ends: [1, 1] }, { open: [2, 1] }], [{ crash: 1 }]] },
    'it ends as its page crashes: whatever comes after each message, it is told of': { steps: [{ ends: [1, 1] }, { crash: 1 }], then: [[{ crash: 1 }], [{ reload: 1 }], [{ open: [2, 1] }], [{ open: [1, 1] }]] },
    'it is clicked in another window as it ends: a crash or a load of either page after each message': { steps: [{ ends: [1, 1] }, { open: [2, 1] }], then: [[{ crash: 1 }], [{ crash: 2 }], [{ reload: 1 }], [{ reload: 2 }]] },
  },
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
    'it ends while another window opens it: that window does not say that it shows the end': [{ open: [2, 1] }, { ends: [1, 1] }],
    'it ends while its page is down, and runs again elsewhere: the next page does not say that it has ended': [{ move: [1, 1, 2] }, { first: 35 }, { ends: [1, 1] }, { crash: 2 }, { open: [1, 1] }, { first: 37 }, { ms: 1000 }],
    'it goes on to a third window before the second has it, and ends there: the second shows no empty terminal': { windows: 3, steps: [{ move: [3, 1, 0] }, { first: 4 }, { move: [1, 1, 3] }, { archive: [1, 1] }] },
    'it ends on its way: the window says so only when its text is there': { windows: 3, steps: [{ move: [3, 1, 2] }, { let: ['p3', 1] }, { ends: [1, 1] }] },
    'it is moved away and clicked again in the same moment, and ends before it has a terminal': { windows: 3, steps: [{ move: [3, 1, 0] }, { prints: 1 }, { let: ['p3', 1] }, { let: ['m3', 1] }, { ends: [1, 0] }, { let: ['p3', 1] }, { open: [3, 1] }] },
    'it is clicked again before the window has heard that it was moved away: its text is there once': [{ move: [1, 1, 0] }, { stop: [2, 1] }, { first: 32 }, { open: [2, 1] }, { ms: 3000 }, { let: ['p2', 2] }, { ms: 300 }, { open: [1, 1] }, { first: 30 }, { open: [1, 1] }],
    'the same with more output meanwhile': { windows: 3, steps: [{ move: [3, 1, 2] }, { let: ['p3', 1] }, { let: ['m3', 1] }, { open: [3, 1] }, { first: 29 }, { prints: 1 }, { open: [3, 1] }] },
    'it is clicked again while the window hears that it ended on its way there: the new one stays': { windows: 3, steps: [{ move: [3, 1, 2] }, { archive: [3, 1] }, { first: 22 }, { open: [2, 1] }] },
    'it ends on its way to a page that asks for the ends just then: it is told of once': [{ reload: 2 }, { first: 18 }, { move: [1, 1, 2] }, { first: 20 }, { ms: 300 }, { ends: [1, 1] }],
    'main starts it for a page that is loaded again, and the new page opens it as well: what it has printed is there once': { windows: 3, steps: [{ ends: [1, 1] }, { move: [1, 1, 3] }, { first: 33 }, { open: [1, 1] }, { reload: 1 }, { first: 27 }, { ms: 1000 }] },
    'main starts it for a page that is loaded again, before the new page knows its window': [{ stop: [1, 2] }, { rest: 1000 }, { move: [1, 1, 2] }, { open: [2, 2] }, { reload: 2 }, { ms: 300 }],
    'a /clear on its way to a new window, and another one goes to the conversation it left': [{ move: [1, 2, 2] }, { clear: 2 }, { first: 1 }, { close: 2 }, { first: 15 }, { resume: 1 }],
    'main starts it for a page that crashes, it is stopped, and the new page starts it anew: only what that one printed is there': { windows: 3, steps: [{ ends: [1, 1] }, { rest: 1000 }, { open: [2, 1] }, { crash: 3 }, { first: 34 }, { crash: 2 }, { first: 19 }, { stop: [1, 1] }, { ms: 1000 }, { first: 15 }, { open: [2, 1] }] },
    'two terminals go to one conversation and one of them forks it: the fork is of that one': [{ fork: 1 }, { rest: 1000 }, { resume: 2 }, { fork: 2 }, { resume: 1 }, { rest: 1000 }, { ends: [1, 1] }],
    'its terminal went to this conversation by /resume and ended as it was clicked: the new program is shown': [{ clear: 1 }, { rest: 1000 }, { resume: 1 }, { let: ['f1', 1] }, { ends: [1, 1] }, { let: ['o1', 1] }, { open: [1, 1] }],
  },
});
for (const [about, run] of Object.entries(tests)) test(about, run);
