'use strict';
// Loaded with --require: the start of a program takes SLOW_START_MS more, inside the call, as on Windows
// with a program that looks at each new process. In every thread: a worker loads what its process was
// started with, but not in the app itself, so there they are told.

const { ChildProcess } = require('child_process');
const threads = require('worker_threads');

const MS = Number(process.env.SLOW_START_MS) || 700;
const start = ChildProcess.prototype.spawn;
ChildProcess.prototype.spawn = function (options) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, MS);
  return start.call(this, options);
};

if (process.type === 'browser') {
  const { Worker } = threads;
  threads.Worker = class extends Worker {
    constructor(file, options = {}) { super(file, { ...options, execArgv: ['--require', __filename, ...(options.execArgv || [])] }); }
  };
}
