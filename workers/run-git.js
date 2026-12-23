'use strict';
// The worker half of git-off-main.js. The time limit and the end of a git that
// hangs are here as well (git-child.js).
const { parentPort } = require('worker_threads');
const { runGit } = require('../git-child');

const running = new Map(); // id → what ends it

parentPort.on('message', ({ id, stop, file, args, options }) => {
  if (stop) { running.get(id)?.(); return; }
  const answer = (err, stdout, stderr) => {
    running.delete(id);
    // Only the message of an Error gets across by itself.
    const { message, code, signal, killed } = err || {};
    parentPort.postMessage({ id, err: err && { message, code, signal, killed }, stdout, stderr });
  };
  // A bad argument, a folder name with a zero in it for one, throws.
  try { running.set(id, runGit(file, args, options, answer)); } catch (err) { answer(err, '', ''); }
});
