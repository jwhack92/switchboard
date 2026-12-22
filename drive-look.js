'use strict';
const { fork } = require('child_process');
const fs = require('fs');

/**
 * Asks what is behind a drive or share: D:\ for a local drive, \\server\share for a mapped one.
 *
 * In a process of its own. A look at a server that is not there cannot be stopped and takes 27 s,
 * and until then the app could not end: it stayed for that long after its last window was closed.
 * This file is both sides. The process is started at the first question and ends after a quiet minute.
 */

const QUIET_MS = 60000;
// Each look that hangs holds a thread. With the usual 4, four silent shares held up every other drive.
// Not more than needed: Windows reserves 8 MB for each.
const THREADS = 12;

const startProcess = () => fork(__filename, [], {
  windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], env: { ...process.env, UV_THREADPOOL_SIZE: THREADS },
});

function createDriveLook({ start = startProcess, quietMs = QUIET_MS } = {}) {
  let child = null;
  let quiet = null;
  let ended = false;
  const waiting = new Map();   // root -> { resolve, reject }

  function stop() {
    clearTimeout(quiet);
    const old = child;
    child = null;
    if (old) old.kill();
  }

  function open() {
    const mine = child = start();
    mine.on('message', ({ root, real, code }) => {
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

  return {
    behind: (root) => new Promise((resolve, reject) => {
      if (ended) { reject(Object.assign(new Error('the app is ending'), { code: 'EIO' })); return; }
      clearTimeout(quiet);
      waiting.set(root, { resolve, reject });
      if (!child) open();
      child.send(root, (err) => { if (err) { waiting.delete(root); reject(Object.assign(err, { code: 'EIO' })); } });
    }),
    /** For the end of the app. */
    end() { ended = true; stop(); },
  };
}

if (require.main === module) {
  process.on('message', (root) => fs.realpath.native(root, (err, real) => process.send({ root, real, code: err ? err.code : null }, () => {})));
  // The app is gone. Not exit(): that waits for the look.
  process.on('disconnect', () => process.kill(process.pid));
}

module.exports = { createDriveLook };
