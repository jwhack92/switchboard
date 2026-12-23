'use strict';
// Ends a program that has not written anything to its terminal yet.
//
// node-pty 1.1.0 on Windows holds every kill() back until the terminal's first
// output. A task that says nothing could therefore not be stopped: it ran on
// until it wrote a line or ended by itself. taskkill ends it and what it
// started. The terminal then reports its end as always, and kill() must not be
// called as well: held back, it would close a terminal that has ended.

const path = require('path');

/** pid may be a list. done(error) is called with null, or with the reason nothing was ended. */
function endTree(pid, done, { execFile = require('./spawn-off-main').execFile, env = process.env } = {}) {
  const taskkill = path.win32.join(env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
  execFile(taskkill, [...[].concat(pid).flatMap((each) => ['/pid', String(each)]), '/t', '/f'], { windowsHide: true }, (error) => done(error || null));
}

module.exports = { endTree };
