'use strict';
// console-limit.js: Git Bash (the MSYS2 runtime) allows only so many consoles at a time on
// one computer: 32, and 64 since Cygwin 3.5. The next bash ends at once, with a line that
// helps nobody and perhaps a stack trace. Every session and terminal that is started through
// Git Bash has one, and so has every other Git Bash window.
//
// Nothing is counted before a start: the runtime does not tell how many are left, and a
// wrong count would hold back a start that works.

const { isMsysShell } = require('./launch-plan');

const FIRST = 4096;  // the line is the first thing that is printed
const SHORT = 16384; // with a stack trace and the list of modules behind it
const ESCAPES = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\))/g;
// "0 [main] bash 19312 C:\...\bash.exe: *** fatal error - console device ...", without its
// spaces: the console breaks the line at the width of the terminal. Only at the very start:
// a terminal that worked shows a prompt before anything else.
const NONE_LEFT = /^\d+\[[^\]]*\][^*]*\*\*\*fatalerror-consoledeviceallocationfailure-toomanyconsolesinuse(?:,maxconsolesis(32|64))?/;

/** Keeps how the output of a session begins. Its outputBuffer leaves out what comes during a resize. */
function keepFirstOutput(session, data) {
  const kept = session.firstOutput || '';
  if (kept.length < FIRST) session.firstOutput = kept + data.slice(0, FIRST - kept.length);
}

/** What helps besides closing one. `reason` is 'terminal', or why launch-plan.js took a shell. */
function otherWay({ file, reason } = {}) {
  if (!isMsysShell(file)) return '';
  if (reason === 'terminal') return ' Or choose PowerShell as the shell in the settings: it has no such limit.';
  if (reason === 'cmd-shim') return ' Claude Code is installed as claude.cmd here, and that is started through Git Bash. With claude.exe, sessions start without it.';
  return ' This session goes through Git Bash because of its pre-launch command. Or choose PowerShell 7 or Command Prompt as the shell in the settings: they have no such limit.';
}

/** What to tell the user when a session ended for that reason, or null. */
function consoleLimitReason({ firstOutput = '', outputBufferSize, startedBy }, exitCode) {
  if (!exitCode || outputBufferSize > SHORT) return null;
  const said = NONE_LEFT.exec(firstOutput.replace(ESCAPES, '').replace(/\s+/g, ''));
  if (!said) return null;
  const name = /[\\/]msys64[\\/]/i.test(startedBy?.file) ? 'MSYS2' : 'Git Bash';
  return `${name} has no console left. It allows only ${said[1] || 'a certain number'} at a time on the whole computer, for all programs together, and all of them are in use. `
    + `Close a session or terminal that runs in ${name}, or another ${name} window, then try again.${otherWay(startedBy)}`;
}

module.exports = { consoleLimitReason, keepFirstOutput };
