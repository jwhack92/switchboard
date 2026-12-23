'use strict';
// file-identity.js: whether two paths, as two sessions wrote them, are one file.
//
// The key is where the file really is: links followed, and without upper and
// lower case where the disk ignores it. Two worktrees have a file of the same
// name each, and so two keys.
//
// The paths come from transcripts, which are text from anywhere. A network path
// (\\server\share) is compared as it is written and never looked up: asking for
// it would sign in to whatever server the text names, and can hang for long.

const fs = require('fs');
const os = require('os');
const path = require('path');

const PATH_MAX = 4096;

/** The path in full, as the system spells it, or null when it is none. */
function fullPath(raw, cwd, { platform = process.platform, home = os.homedir() } = {}) {
  if (typeof raw !== 'string' || !raw || raw.length > PATH_MAX || raw.includes('\0')) return null;
  const p = platform === 'win32' ? path.win32 : path.posix;
  let name = raw;
  if (/^~[\\/]/.test(name)) name = p.join(home, name.slice(2));
  // Git Bash writes C:\work as /c/work.
  if (platform === 'win32') name = name.replace(/^\/([a-z])(?=\/|$)/i, '$1:/');
  if (!p.isAbsolute(name)) {
    if (typeof cwd !== 'string' || !p.isAbsolute(cwd)) return null;
    name = p.join(cwd, name);
  }
  return p.normalize(name);
}

/** full: from fullPath(). A file that is not there (any more) is found by its nearest folder that is. */
function fileKey(full, { platform = process.platform, realpath = fs.realpathSync.native } = {}) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const spell = (name) => (platform === 'win32' ? name.toLowerCase() : platform === 'darwin' ? name.normalize('NFC').toLowerCase() : name);
  if (platform === 'win32' && /^[\\/]{2}/.test(full)) return spell(full);
  let there = full;
  let rest = '';
  for (;;) {
    try { return spell(p.join(realpath(there), rest)); } catch {}
    const up = p.dirname(there);
    if (up === there) return spell(full);
    rest = p.join(p.basename(there), rest);
    there = up;
  }
}

module.exports = { fullPath, fileKey };
