'use strict';
// exec-off-main.js: runs a small program and gives its output, with every wait
// on a worker thread.
//
// child_process.execFile is not enough on Windows: starting the process is
// itself a synchronous call, and where a security product inspects each new
// process it took 0.1-0.3 s for a 100 KB program, and over 8 s right after a
// cold boot (a 1.5 s limit on the same call did not help: it starts after it).

const path = require('path');
const { Worker } = require('worker_threads');

const WORKER_FILE = path.join(__dirname, 'workers', 'exec-file.js');

/** execOffMain(file, args, { timeout, env }) => Promise of stdout as a Buffer. It rejects when the program cannot start, fails or runs out of time. */
function execOffMain(file, args = [], { timeout = 30000, env } = {}) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(WORKER_FILE, { workerData: { file, args, timeout, env } });
    worker.once('message', (answer) => {
      if (answer.error !== undefined) reject(new Error(answer.error));
      else resolve(Buffer.from(answer.stdout));
    });
    worker.once('error', reject);
    worker.once('exit', (code) => reject(new Error('the worker ended without an answer, code ' + code)));
  });
}

module.exports = { execOffMain };
