'use strict';
// keys-first.js: what a key goes through comes before what sessions start.
//
// A typed key goes through the page of the window, the main process, the process
// that keeps the terminal and claude.exe, and back. Windows gives them all the same
// priority as the tests, builds and searches of the sessions, so with every core
// busy each step waits for its turn. Here they get the class one step higher.
//
// What they start does not get it: Windows hands on only the classes below the usual
// one. So the work of sessions and subagents comes second without being touched.
//
// Not here, on purpose:
//   - plain terminals, tasks, runs without a window and the hidden Stats run
//   - a shell between the terminal and Claude Code: only claude itself is meant, and
//     cli-status.js names it. So wsl.exe and ssh.exe never get it: what they would
//     put first is only a connection, and the program behind it runs elsewhere
//   - the console of a terminal: its pid is not known, and to ask costs a program
//   - the graphics process, which Chromium puts there itself
//
// Only on Windows. Elsewhere a program needs special rights to go first.

const os = require('os');

function createKeysFirst({ log, platform = process.platform, setPriority = os.setPriority, ownPid = process.pid }) {
  let told = false;

  function program(pid) {
    // 0 is the process that asks, and a terminal without its program yet has that.
    if (platform !== 'win32' || !Number.isInteger(pid) || pid <= 0) return;
    try { setPriority(pid, os.constants.priority.PRIORITY_ABOVE_NORMAL); } catch (error) {
      // It has ended, or Windows refuses. Everything works as before then.
      if (told) return;
      told = true;
      log.info(`[priority] pid ${pid} keeps the usual one: ${error.message}`);
    }
  }

  return {
    /** The main process of the app. */
    app: () => program(ownPid),
    /**
     * The process of a page that can be seen now (preload.js says when). Again each time: Chromium puts
     * a page that is out of sight last, and gives it only the usual class when it is back.
     */
    page(contents) {
      if (platform !== 'win32' || contents.isDestroyed()) return;
      program(contents.getOSProcessId());
    },
    /** Any other process: the one that keeps the terminals, and each claude.exe. */
    program,
  };
}

module.exports = { createKeysFirst };
