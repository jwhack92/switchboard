'use strict';
// own-temp.js: folders of the app in the temporary folder of the system. Each goes when
// what it is for is over. One whose app was ended before that is taken away by the
// next start: the id of the process stands in its name, so nobody else's is touched.

const fsp = require('fs/promises');
const os = require('os');
const path = require('path');

const NAME = /^switchboard-(?:lfs|merge)-(?:(\d+)-)?[\w]{6}$/;
const OLD_MS = 24 * 60 * 60 * 1000; // those of older versions have no id in their name

/** kind: 'lfs' or 'merge'. Readable for this user only (mkdtemp). */
const makeOwnTemp = (kind) => fsp.mkdtemp(path.join(os.tmpdir(), `switchboard-${kind}-${process.pid}-`));

function isRunning(pid) {
  try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; }
}

async function tidyOwnTemp({ dir = os.tmpdir(), alive = isRunning, now = Date.now } = {}) {
  for (const name of await fsp.readdir(dir).catch(() => [])) {
    const found = NAME.exec(name);
    if (!found) continue;
    const place = path.join(dir, name);
    try {
      const stat = await fsp.lstat(place);
      if (!stat.isDirectory() || (found[1] ? alive(Number(found[1])) : now() - stat.mtimeMs < OLD_MS)) continue;
      await fsp.rm(place, { recursive: true, force: true, maxRetries: 3 });
    } catch {} // somebody else's, or held: the next start tries again
  }
}

module.exports = { makeOwnTemp, tidyOwnTemp };
