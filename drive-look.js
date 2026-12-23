'use strict';
const fs = require('fs');
const { fork } = require('./spawn-off-main');

/**
 * Asks what is behind a drive or share: D:\ for a local drive, \\server\share for a mapped one.
 *
 * In a process of its own. A look at a server that is not there cannot be stopped and takes 27 s,
 * and until then the app could not end: it stayed for that long after its last window was closed.
 * This file is both sides. The process is started at the first question and ends after a quiet minute.
 */

const QUIET_MS = 60000;
// Windows gives up after about 27 s. A look still out after this never ends, and with it nobody would hear that the share is back.
const LIMIT_MS = 90000;
// Each look that hangs holds a thread. With the usual 4, four silent shares held up every other drive.
// Not more than needed: Windows reserves 8 MB for each.
const THREADS = 12;

const startProcess = () => fork(__filename, [], {
  windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], env: { ...process.env, UV_THREADPOOL_SIZE: THREADS },
});

function createDriveLook({ start = startProcess, quietMs = QUIET_MS, limitMs = LIMIT_MS } = {}) {
  let child = null;
  let quiet = null;
  let ended = false;
  let begun = null;            // { at, promise, resolve }: when the process of now ran. To start it takes seconds on a busy computer
  const waiting = new Map();   // root -> { resolve, reject }, of the last question about it

  function stop() {
    clearTimeout(quiet);
    const old = child;
    child = null;
    if (old) old.kill();
  }

  function open() {
    const mine = child = start();
    begun = { at: null };
    begun.promise = new Promise((resolve) => { begun.resolve = resolve; });
    const own = begun;
    mine.on('message', ({ root, real, code, runs }) => {
      if (own.at === null) { own.at = performance.now(); own.resolve(); }
      if (runs) return;
      const asked = waiting.get(root);
      waiting.delete(root);
      if (code) asked?.reject(Object.assign(new Error(code), { code }));
      else asked?.resolve(real);
      if (!waiting.size && mine === child) { clearTimeout(quiet); quiet = setTimeout(stop, quietMs); quiet.unref(); }
    });
    // It could not start, or something ended it: nothing is known of what was asked.
    const lost = () => {
      if (mine !== child) return;
      child = null;
      for (const { reject } of waiting.values()) reject(Object.assign(new Error('no answer'), { code: 'EIO' }));
      waiting.clear();
    };
    mine.on('error', lost);
    mine.on('exit', lost);
    mine.unref();
    mine.channel?.unref();
  }

  function ask(root) {
    if (!child) open();
    const mine = child;
    mine.send(root, (err) => {
      if (!err || mine !== child) return;
      const asked = waiting.get(root);
      waiting.delete(root);
      asked?.reject(Object.assign(err, { code: 'EIO' }));
    });
  }

  /** Its thread is lost, so the process is too. What else is asked goes to a new one. */
  function giveUp(root) {
    if (ended) return;
    const asked = waiting.get(root);
    waiting.delete(root);
    stop();
    for (const other of waiting.keys()) ask(other);
    asked.reject(Object.assign(new Error('no answer'), { code: 'ETIMEDOUT' }));
  }

  return {
    behind: (root) => new Promise((resolve, reject) => {
      if (ended) { reject(Object.assign(new Error('the app is ending'), { code: 'EIO' })); return; }
      clearTimeout(quiet);
      const limit = setTimeout(giveUp, limitMs, root);
      limit.unref();
      const ends = (settle) => (value) => { clearTimeout(limit); settle(value); };
      waiting.set(root, { resolve: ends(resolve), reject: ends(reject) });
      ask(root);
    }),
    /** When the process that looks began to run, or null; and a promise of that. */
    begunAt: () => begun?.at ?? null,
    whenBegun: () => begun?.promise ?? new Promise(() => {}),
    /** For the end of the app. */
    end() { ended = true; stop(); },
  };
}

if (require.main === module) {
  process.on('message', (root) => fs.realpath.native(root, (err, real) => process.send({ root, real, code: err ? err.code : null }, () => {})));
  process.send({ runs: true }, () => {});
  // The app is gone. Not exit(): that waits for the look.
  process.on('disconnect', () => process.kill(process.pid));
}

module.exports = { createDriveLook };
