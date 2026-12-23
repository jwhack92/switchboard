'use strict';
// test-support/orders-move.js: a session goes from window to window, while it is renamed, ends, is archived, is
// started again or goes on under another id, in every order. See test/orders-move.test.js.

const { planOf, run, sessionFault, STEPS } = require('./orders-plans');

const win = (pick, windows) => 1 + pick(windows);
const no = (pick) => 1 + (pick(4) ? 0 : 1);
const KINDS = {
  move: { often: 6, always: true, make: (pick, windows) => [win(pick, windows), no(pick), pick(6) ? win(pick, windows) : 0] },
  open: { often: 4, make: (pick, windows) => [win(pick, windows), no(pick)] },
  stop: { often: 1, make: (pick, windows) => [win(pick, windows), no(pick)] },
  rename: { often: 2, make: (pick, windows) => [win(pick, windows), no(pick), `name ${pick(100)}`] },
  archive: { often: 2, make: (pick, windows) => [win(pick, windows), no(pick)] },
  undo: { often: 2, make: win },
  reload: { often: 1, make: win },
  crash: { often: 1, make: win },
  close: { often: 1, make: win },
  prints: { often: 4, make: no },
  ends: { often: 1, make: (pick) => [no(pick), pick(2)] },
  clear: { often: 1, make: no },
  fork: { often: 1, make: no },
  resume: { often: 1, make: no },
};

module.exports = { planOf: (seed, options) => planOf(seed, KINDS, options), faultOf: (plan, options) => run(plan, STEPS, sessionFault, options) };
