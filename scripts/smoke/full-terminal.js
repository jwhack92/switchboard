'use strict';

// A set of its own with `--all`: a terminal that is full keeps every line and their order.
// Alone: npm run smoke -- --full-terminal [--seed <n>]
//
// A session and a plain terminal are filled past the 10,000 lines that a terminal holds.
// Then, eight times, their page is loaded anew or crashes, one of them prints on, and the
// window gets lower, higher, wider and narrower meanwhile. After each half of a round all
// lines are read, as in text-kept.js. A page that has just taken a full terminal in has all of
// its lines packed and no spare one (public/scrollback-pack.js): what holds on to a line
// there finds it empty later, or with a later text in it.

const textKept = require('./text-kept');

module.exports = { ...textKept, runChecks: (run, out, results) => textKept.runChecks(run, out, results, { isFull: true }) };
