'use strict';
// git-off-main.js: runs git (git-child.js) on a worker thread.
//
// To start a process is a synchronous call. From this one, with all it has in
// memory, it takes 15 to 30 ms, and on Windows a security product that looks at
// each new process makes that some hundred. A look at the Git tab starts more
// than ten, and every terminal waits for each.
//
// One worker for all, not one for each as in exec-off-main.js: gits come in
// groups. It is made with the first and goes some time after the last.

const path = require('path');
const { Worker, SHARE_ENV } = require('worker_threads');

const WORKER_FILE = path.join(__dirname, 'workers', 'run-git.js');
const KEEP_MS = 60_000;

let host = null; // { worker, waiting: id → done, idle }
let lastId = 0;

function startHost(keepMs) {
  const made = { worker: new Worker(WORKER_FILE, { env: SHARE_ENV }), waiting: new Map(), idle: null };
  const gone = (why) => {
    if (host === made) host = null;
    clearTimeout(made.idle);
    const left = [...made.waiting.values()];
    made.waiting.clear();
    // Not started again: nobody knows how far a "worktree add" got.
    for (const done of left) done(Object.assign(new Error(`the thread that runs git ended: ${why}`), { code: null }), '', '');
  };
  made.worker.on('message', ({ id, err, stdout, stderr }) => {
    const done = made.waiting.get(id);
    made.waiting.delete(id);
    if (!made.waiting.size) {
      made.worker.unref(); // it keeps no process alive
      made.idle = setTimeout(() => {
        if (host === made) host = null;
        made.worker.terminate();
      }, keepMs);
      made.idle.unref();
    }
    done?.(err && Object.assign(new Error(err.message), err), stdout, stderr);
  });
  made.worker.on('error', (err) => gone(err.message));
  made.worker.on('exit', (code) => gone(`exit code ${code}`));
  return made;
}

/** As runGit in git-child.js, also in what it answers. */
function runGit(file, args, options, done, { keepMs = KEEP_MS } = {}) {
  host ||= startHost(keepMs);
  clearTimeout(host.idle);
  host.worker.ref();
  const { worker } = host;
  const id = ++lastId;
  host.waiting.set(id, done);
  worker.postMessage({ id, file, args, options });
  return () => worker.postMessage({ id, stop: true });
}

module.exports = { runGit };
