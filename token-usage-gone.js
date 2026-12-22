'use strict';
// Is a transcript path gone from the disk? Asked by the scan worker and, before
// anything is written, again by the store: both must give the same answer.

const path = require('path');

const slashes = (p) => p.replace(/\\/g, '/');

/**
 * True when no file has exactly this name. "Gone" is ENOENT and nothing else:
 * EACCES or EBUSY never count. One case has no ENOENT: on Windows and on most
 * macOS volumes a folder renamed only from C--myapp to C--MyApp still opens
 * under its old name. There the name the disk itself gives decides, and only if
 * it differs in case alone: a link that leads elsewhere is still there.
 */
function isGone(io, projectsDir, rel) {
  const abs = path.join(projectsDir, rel);
  try {
    io.statSync(abs);
  } catch (err) {
    return !!err && err.code === 'ENOENT';
  }
  try {
    // .native: the JS version hands back the case it was asked with. Both sides
    // are resolved, the projects folder may be reached through a link itself.
    const real = slashes(path.relative(io.realpathSync.native(projectsDir), io.realpathSync.native(abs)));
    return real !== rel && real.toLowerCase() === rel.toLowerCase();
  } catch {
    return false;
  }
}

module.exports = { isGone };
