'use strict';
// test-support/thread-host.js: one child process for a whole test file.
//
// What it is for. better-sqlite3 is built for Electron, so a test about the
// database runs its body in the Electron binary started as Node; a test about
// a time zone needs a process with that TZ. Starting a process per test is the
// slow part of those files, above all on a loaded Windows computer. Here the
// process is started once and every job gets a worker thread of its own in it.
//
//   const host = createThreadHost({ execPath: electronBin, cwd, env });
//   const r = await host.run({ file, env });     // or { code, env }, as "node -e"
//   r.status, r.stdout, r.stderr                 // as spawnSync gives them
//
// What a job still has to itself, as in a process of its own:
//  - its modules: nothing another job loaded, patched or left behind is seen;
//  - process.env, and process.exit(), which ends the thread only (on Windows
//    a thread's process.env tells "Path" from "PATH");
//  - its database handles: they are closed when the thread ends, so the caller
//    can delete the folder afterwards, on Windows too.
// What it shares: the process, so TZ belongs to the host (one host per zone),
// and so does file descriptor 1. A job prints with process.stdout.write.
// os.homedir() stays the real one whatever the job's process.env says: a job
// that needs another home folder gets a process of its own.
//
// Same rules as source-cut.js: no assertions in here, and it lives outside
// test/ so that "node --test" does not run it.

const { spawn } = require('child_process');

function createThreadHost({ execPath = process.execPath, cwd, env = process.env } = {}) {
  let child = null;
  let lastId = 0;
  const pending = new Map();

  function start() {
    const started = spawn(execPath, [__filename], { cwd, env, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    child = started;
    hold(started, false);
    // A host that dies takes its jobs with it. The next job gets a new host, so
    // one crash fails the test that caused it and not the rest of the file.
    const lost = (why) => {
      if (child === started) child = null;
      for (const [id, job] of pending) {
        if (job.child === started) settle(id, { status: null, stdout: '', stderr: `thread-host: ${why}` });
      }
    };
    started.on('error', (err) => lost(`the child process failed: ${err.message}`));
    started.on('exit', (code, signal) => lost(`the child process ended (code ${code}, signal ${signal})`));
    started.on('message', ({ id, result }) => settle(id, result));
  }

  // An idle host does not keep the test file alive; it ends when the file does.
  // One at work does, the process as well as its channel: if it dies, the file
  // must still be there to hear of it.
  function hold(target, on) {
    for (const handle of [target, target.channel]) if (handle) handle[on ? 'ref' : 'unref']();
  }

  function settle(id, result) {
    const job = pending.get(id);
    if (!job) return;
    pending.delete(id);
    clearTimeout(job.timer);
    if (pending.size === 0) hold(job.child, false);
    job.resolve(result);
  }

  /** Runs one job. `timeout` (ms, none by default) stops the process, as spawnSync's does. */
  function run({ file, code, env: jobEnv = env, timeout }) {
    if (!child || !child.connected) start();
    const on = child;
    return new Promise((resolve) => {
      const id = ++lastId;
      const timer = timeout ? setTimeout(() => {
        settle(id, { status: null, stdout: '', stderr: `thread-host: no result after ${timeout} ms` });
        if (child === on) child = null;
        on.kill('SIGKILL');
      }, timeout) : undefined;
      pending.set(id, { resolve, timer, child: on });
      hold(on, true);
      on.send({ id, file, code, env: { ...jobEnv } }, (err) => {
        if (err) settle(id, { status: null, stdout: '', stderr: `thread-host: ${err.message}` });
      });
    });
  }

  return { run };
}

module.exports = { createThreadHost };

// ------------------------------------------------------- the child process ----

function runJob({ id, file, code, env }) {
  const { Worker } = require('worker_threads');
  let stdout = '';
  let stderr = '';
  const thread = new Worker(file || code, { eval: !file, env, stdout: true, stderr: true });
  const read = (stream, add) => new Promise((resolve) => {
    stream.setEncoding('utf8');
    stream.on('data', add);
    stream.on('end', resolve);
  });
  const ends = [
    read(thread.stdout, (text) => { stdout += text; }),
    read(thread.stderr, (text) => { stderr += text; }),
    new Promise((resolve) => { thread.on('exit', resolve); }),
  ];
  // An error nobody caught: node prints it and ends with status 1.
  thread.on('error', (err) => { stderr += `${(err && err.stack) || err}\n`; });
  Promise.all(ends).then(([, , status]) => process.send({ id, result: { status, stdout, stderr } }));
}

// Threads load this file only through a test file, never as the main module.
if (require.main === module && process.send) {
  // As in the app, whose main thread has a database open. With no other user, Node unloads the file of
  // better-sqlite3 when a thread ends, and V8 then calls into it to clear away what it had made: a crash.
  try { new (require('better-sqlite3'))(':memory:').close(); } catch {} // plain node cannot load it
  process.on('message', runJob);
  process.on('disconnect', () => process.exit(0));
}
