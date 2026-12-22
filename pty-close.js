'use strict';
// pty-close.js: closes a session's terminal without freezing the app.
//
// On Windows ConPTY (useConptyDll off, the default here) node-pty 1.1.0's
// kill() asks its agent for the console's process list, and that runs a
// synchronous child_process.fork() of conpty_console_list_agent: 1.0-1.6 s of
// a frozen main thread per terminal, 21 s at a 14-session quit on 2026-10-27
// (tools/docs switchboard-app-behaviour.md, "Relaunch versus quit in the log").
// The forked agent then always fails ("AttachConsole failed": kill() closes
// the console right after the fork), so node-pty already falls back, after its
// 5 s timeout, to force-ending the shell pid alone.
//
// closePty gives node-pty that same answer without the fork: the shell pid,
// after 5 s, or nothing when the shell has ended by then. Everything else is
// node-pty's own kill(). The replaced method and the call to it are node-pty's
// private names; test/pty-close.test.js checks them in the installed node-pty,
// which package.json pins to exactly 1.1.0.
//
// Pure: no Electron, no other module, no side effect on load.

/** How long after the close a shell that still runs is force-ended, as node-pty's own timeout does. */
const FORCE_END_MS = 5000;

/**
 * closePty(ptyProcess, { setTimer, platform })
 *   Kills the terminal through node-pty's kill(). On win32 ConPTY without the
 *   DLL, the agent's console-list fork is replaced first. A throw from kill()
 *   comes out unchanged.
 */
function closePty(ptyProcess, { setTimer = setTimeout, platform = process.platform } = {}) {
  const agent = ptyProcess && ptyProcess._agent;
  if (platform === 'win32' && agent && agent._useConpty === true && agent._useConptyDll !== true
      && typeof agent._getConsoleProcessList === 'function') {
    agent._getConsoleProcessList = () => new Promise((resolve) => {
      // The pid is 0 while the program is still being created (pty-spawn.js), and
      // process.kill(0) on Windows ends this app.
      // unref: a quit must not wait for it, as it never waited for the fork's timeout either.
      // A shell that has ended is left out: Windows may have given its pid to another program.
      // _closing (pty-spawn.js): Windows is still at it. It tells one program of the console after
      // the other, so the shell may have its notice only now, and Windows ends what does not react.
      const timer = setTimer(() => resolve(agent._exitCode === undefined && agent._innerPid > 0 && !agent._closing ? [agent._innerPid] : []), FORCE_END_MS);
      if (timer && typeof timer.unref === 'function') timer.unref();
    });
  }
  ptyProcess.kill();
}

/**
 * Lets go of a terminal whose program has ended. On Windows node-pty reads each
 * terminal in a worker thread and stops it only in kill(), so one that ended by
 * itself (/exit, a task that is done) kept its thread and about 17 MB until the
 * app quit. This stops the thread. Its last output has been read when onExit is
 * called.
 *
 * The console (conhost.exe, 1.6 MB) of a program that ended by itself stays until
 * the app quits: node-pty has forgotten it by now, and its kill() does nothing any
 * more (measured on Windows 10). To close it before the end would also end what
 * the program left running in it.
 *
 * node-pty never closes the pipe for the input. An open pipe keeps its listeners,
 * and with them the session and all its output: some 350 KB for each that ended.
 */
function releasePty(ptyProcess) {
  const reader = ptyProcess && ptyProcess._agent && ptyProcess._agent._conoutSocketWorker;
  if (reader && typeof reader.dispose === 'function') reader.dispose();
  if (reader) ptyProcess._agent._inSocket?.destroy();
}

module.exports = { closePty, releasePty, FORCE_END_MS };
