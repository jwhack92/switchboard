'use strict';
// The worker half of exec-off-main.js: one program, one answer. execFile and not
// execFileSync, though nothing else happens here: the exit of the app waits for
// a worker that is inside a synchronous call, and so for the program.
const { parentPort, workerData } = require('worker_threads');
const { execFile } = require('child_process');

const { file, args, timeout, env } = workerData;
const child = execFile(file, args, { timeout, env, windowsHide: true, encoding: 'buffer' }, (error, stdout) => {
  if (!error) parentPort.postMessage({ stdout });
  else parentPort.postMessage({ error: (error.killed ? `ended after ${timeout} ms: ` : '') + error.message });
});
if (child.stdin) child.stdin.end();
