'use strict';

// With --profile: a processor profile of the main process and one of the page
// for each part of the run, to open in the developer tools of Chromium. The
// numbers of such a run are a little higher. Without it, nothing happens here.

const fs = require('fs');
const path = require('path');

function createProfiler(dir) {
  if (!dir) return { begin: async () => {}, end: async () => {} };
  fs.mkdirSync(dir, { recursive: true });
  const running = new Map(); // 'main' or 'page' → its connection
  return {
    async begin(name, connection) {
      await connection.send('Profiler.enable');
      await connection.send('Profiler.setSamplingInterval', { interval: 500 });
      await connection.send('Profiler.start');
      running.set(name, connection);
    },
    /** Writes what ran since begin(). */
    async end(part) {
      for (const [name, connection] of running) {
        const { profile } = await connection.send('Profiler.stop', {}, 60000);
        fs.writeFileSync(path.join(dir, `${part}-${name}.cpuprofile`), JSON.stringify(profile));
      }
      running.clear();
    },
  };
}

module.exports = { createProfiler };
