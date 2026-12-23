'use strict';
// launch-gate.js: one launch at a time per session id.
//
// Starting a Claude session waits for its MCP server before the process exists,
// and until then nothing says the session is on its way. Two windows opening the
// same stopped session in that gap each started a Claude process on it. With the
// gate the second call waits, then runs, finds the session the first one started
// and attaches to it. When the first one failed, the second makes its own try.
//
// isRunning(id): one is on its way. A program that goes to that conversation itself (/resume) does
// not get the id meanwhile: the one that starts would take its place, and nobody would know of it.

function createLaunchGate() {
  const running = new Map();

  async function run(id, fn) {
    while (running.has(id)) {
      await running.get(id).catch(() => {});
      // One turn later: the answer to the first window goes out before what the
      // second call sends it (release-session), so its view is there to release.
      await new Promise((resolve) => setImmediate(resolve));
    }
    const launch = (async () => fn())();
    running.set(id, launch);
    try {
      return await launch;
    } finally {
      running.delete(id);
    }
  }
  return Object.assign(run, { isRunning: (id) => running.has(id) });
}

module.exports = { createLaunchGate };
