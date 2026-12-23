'use strict';

// Loaded into the main process by Electron's own switch --require, for slow-starts.js: slows the start of
// each program down (SLOW_START_MS), and notes when this thread did not come round and which programs it started.

const path = require('path');
const { ChildProcess } = require('child_process');

const starts = [];
if (Number(process.env.SLOW_START_MS)) require('../../test-support/slow-starts');
const start = ChildProcess.prototype.spawn;
ChildProcess.prototype.spawn = function (options) {
  const from = performance.now();
  try { return start.call(this, options); } finally {
    const script = (options.args || []).slice(1).find((arg) => /\.js$/.test(arg));
    starts.push({ what: path.basename(script || options.file), ms: performance.now() - from });
  }
};

const TICK_MS = 5;
let holds = [];
let last = performance.now();
setInterval(() => {
  const now = performance.now();
  if (now - last > 4 * TICK_MS) holds.push({ at: last, ms: now - last - TICK_MS });
  last = now;
}, TICK_MS);

globalThis.slowStarts = {
  /** What there was since the last question. */
  taken() {
    const all = { holds, starts: starts.splice(0) };
    holds = [];
    return all;
  },
};
