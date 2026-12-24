'use strict';
// Messages that wait, in a random order with questions, ends of a turn, stops, keys of the user, /clear, moves and
// reloads (test-support/orders-messages.js). None is sent twice, none is gone without a word, what is said of one is
// true, and all windows say the same. The seeds are always the same.
// More of them: ORDERS_ROUNDS=20000 node --test test/orders-messages.test.js

const test = require('node:test');
const { check } = require('../test-support/orders-plans');

const enter = [{ next: [1, 1] }, { rest: 1000 }, { ms: 9000 }, { enter: [1, 1] }];
const tests = check(require('../test-support/orders-messages'), {
  count: 250,
  orders: { // each of these was wrong
    'the user presses Enter where the app did not: the list says that it may have been sent': enter,
    'the same after Go on: it does not go a second time': [{ next: [1, 1] }, { rest: 1000 }, { ms: 9000 }, { let: ['p1', 1] }, { goOn: [2, 1] }, { enter: [1, 1] }],
    'the same as Go on is pressed: that was for another reason': [{ next: [2, 1] }, { rest: 1000 }, { ms: 9000 }, { enter: [1, 1] }, { goOn: [1, 1] }, { answers: [1, 1] }],
    'the same, and then Pause: the reason stays': [...enter, { rest: 1000 }, { rest: 1000 }, { pause: [1, 1] }],
    'the same after it was deleted and brought back': [{ next: [1, 1] }, { rest: 1000 }, { ms: 20 }, { types: [1, 1] }, { rest: 1000 }, { remove: [1, 1, 1] }, { rest: 1000 }, { enter: [1, 1] }],
    'Claude asks while the text is on its way: it is not typed into the question': [{ next: [1, 1] }, { rest: 1000 }, { begins: 1 }, { asks: 1 }],
    'a fork after a message to all: every window names the session by the same id': [{ all: 2 }, { ms: 9000 }, { rest: 1000 }, { rest: 1000 }, { rest: 1000 }, { endsTurn: [1, 'done'] }, { fork: 1 }],
    'a fork between the text and its Enter, which comes too late: it is not said to be sent': { windows: 3, steps: [{ next: [1, 1] }, { crash: 3 }, { first: 28 }, { first: 14 }, { ms: 300 }, { fork: 1 }, { first: 15 }, { ms: 9000 }] },
    'Send now while the text of before is still on its way to the prompt: it does not stand there twice': { windows: 3, steps: [{ first: 15 }, { answers: [2, 2] }, { let: ['p2', 2] }, { let: ['m2', 1] }, { next: [3, 1] }, { first: 16 }, { ms: 9000 }, { sendNow: [2, 1] }, { first: 27 }, { ms: 1000 }] },
    'the user presses Enter by hand as another window presses Send now: it does not go a second time': { windows: 3, steps: [{ next: [3, 1] }, { rest: 1000 }, { ms: 9000 }, { rest: 1000 }, { clears: [1, 1] }, { let: ['p1', 2] }, { let: ['i1', 2] }, { sendNow: [3, 1] }, { endsTurn: [1, 'error'] }] },
    'the list is paused as its message is typed, and goes on after a /clear: it does not wait for a text that never came': [{ next: [1, 1] }, { rest: 1000 }, { pause: [2, 1] }, { rest: 1000 }, { clears: [1, 1] }, { first: 38 }, { goOn: [2, 1] }],
    'its session was in another window for a moment, where the user typed: the first window does not send that along': [{ next: [2, 1] }, { rest: 1000 }, { first: 8 }, { open: [2, 1] }, { answers: [2, 1] }, { ms: 300 }, { close: 2 }],
    'a prompt whose session is moved between the text and its Enter: it is not said to be sent': { windows: 3, steps: [{ prompt: [1, 1] }, { first: 10 }, { move: [1, 1, 3] }] },
  },
});
for (const [about, run] of Object.entries(tests)) test(about, run);
