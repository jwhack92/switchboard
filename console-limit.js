'use strict';
// console-limit.js: Git Bash (MSYS2) allows only so many consoles on one computer,
// 32 when this was written. The next bash ends at once, with a line that helps nobody. Every
// session and terminal that is started through Git Bash has one.

const SHORT = 4096; // it is the first and nearly the only thing that is printed
const ESCAPES = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\))/g;

/** What to tell the user when a session ended for that reason, or null. */
function consoleLimitReason({ outputBuffer, outputBufferSize }, exitCode) {
  if (!exitCode || outputBufferSize > SHORT) return null;
  // Without its spaces: the console breaks the line at the width of the terminal.
  const text = outputBuffer.join('').replace(ESCAPES, '').replace(/\s+/g, '');
  if (!text.includes('consoledeviceallocationfailure-toomanyconsolesinuse')) return null;
  return 'Git Bash allows only a certain number of terminals at a time on one computer, and all of them are in use. '
    + 'Close a few sessions or terminals that run in Git Bash, then try again. '
    + 'A session needs Git Bash when it has a pre-launch command, or when Claude Code is installed as claude.cmd. One that starts claude.exe directly does not.';
}

module.exports = { consoleLimitReason };
