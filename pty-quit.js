'use strict';
// pty-quit.js: no terminal outlives a quit, and none keeps the app from exiting.
//
// node-pty 1.1.0 has a thread per terminal that waits for its program, and the
// exit of the app waits for that thread, on every platform. So one program that
// nobody ends keeps electron.exe in the background, without a window, for as
// long as it runs. Two ways into that, both measured on Windows:
//   - the hidden "claude /stats" run, which the quit did not know;
//   - a session whose start was still under way (its MCP server is awaited
//     first) when the quit had already gone through the list of sessions.
//
// So every terminal the app starts is started here. createPtyKeeper returns
//   spawn      pty.spawn; throws once a quit has begun
//   closeAll   for before-quit: closes what nothing else has closed
//   endLeft    for quit, the last event: gives the programs QUIT_WAIT_MS from
//              there to end by themselves, then ends them. It blocks, which the
//              exit would do in the same place. The windows are gone by then.
//   launches   for quit-wait.js where pty-spawn.js starts no program itself, on Linux and a
//              Mac: a quit waits until node-pty has told the end of each program. One that
//              was told while the app was taken down aborted it (SIGABRT, in 15 of 24 tries
//              with a program that ignores its end, in 6 of 10 without).
//   letGo      for the exit of the process itself, whichever way it goes. On
//              Windows node-pty reads each terminal in a worker, which hands the
//              text over through a pipe of its own. When the app ended with a
//              little of it still in there, the worker waited for somebody to read
//              that (FlushFileBuffers), and the main thread, which would have,
//              waited for the worker: electron.exe stayed for ever, without a
//              window. A pipe with this end closed has nothing to wait for.

/**
 * What Windows gives a program that ignores the close of its console, too. On
 * Windows the wait of quit-wait.js is over by then, so nothing is left here
 * unless SWITCHBOARD_PTY_CONNECT=main has turned that wait off.
 */
const QUIT_WAIT_MS = 5000;
const STEP_MS = 25;

const { pauseThread } = require('./write-whole');

function createPtyKeeper({
  pty, closePty, releasePty = () => {}, log,
  processKill = (pid, signal) => process.kill(pid, signal),
  now = Date.now, pause = pauseThread,
}) {
  const live = new Map(); // terminal -> when its close was asked for, or null
  const pipes = new Set(); // what the workers hand their text over through; some outlive the program by a second
  let quitting = false;
  let waiters = [];

  function spawn(file, args, options) {
    if (quitting) throw new Error('Switchboard is quitting.');
    const terminal = pty.spawn(file, args, options);
    live.set(terminal, null);
    const pipe = terminal._agent?._outSocket;
    if (pipe) {
      pipes.add(pipe);
      pipe.once('close', () => pipes.delete(pipe));
    }
    terminal.onExit(() => {
      live.delete(terminal);
      releasePty(terminal);
      if (!live.size) for (const done of waiters.splice(0)) done(true);
    });
    // Closed twice, node-pty closes the same console handle twice for as long as
    // the program lives, and that ends the whole app (heap corruption, measured).
    // A Stop followed by a quit did it, and a second Stop. So a second close never
    // reaches node-pty: the program gets its time to end, after that it is ended.
    const kill = terminal.kill;
    terminal.kill = function (...rest) {
      const closedAt = live.get(terminal);
      if (closedAt === undefined) return; // the program has ended
      if (closedAt !== null) {
        if (now() - closedAt >= QUIT_WAIT_MS) end(terminal);
        return;
      }
      live.set(terminal, now());
      // closePty for every caller: node-pty's own kill freezes the app for about
      // a second on Windows (pty-close.js), and tasks and Stats call kill directly.
      try { closePty({ _agent: terminal._agent, kill: () => kill.apply(terminal, rest) }); } catch (err) {
        live.set(terminal, null);
        throw err;
      }
    };
    return terminal;
  }

  function closeAll() {
    quitting = true;
    for (const [terminal, closedAt] of live) {
      if (closedAt !== null) continue;
      try { closePty(terminal); } catch (err) {
        log.warn(`[quit] could not close the terminal of pid ${terminal.pid}: ${err.message}`);
      }
    }
  }

  function isAlive(pid) {
    try { processKill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; }
  }

  function end(terminal) {
    if (!(terminal.pid > 0)) return; // pid 0 is this app
    try { processKill(terminal.pid, 'SIGKILL'); } catch {}
  }

  function endNow(terminal) {
    end(terminal);
    log.warn(`[quit] pid ${terminal.pid} did not end when its terminal was closed, so it was ended.`);
  }

  /** true as soon as the end of every program was told, false after ms. */
  function whenAllEnded(ms) {
    if (!live.size) return Promise.resolve(true);
    return new Promise((resolve) => {
      const timer = setTimeout(() => { waiters = waiters.filter((one) => one !== done); resolve(false); }, ms);
      const done = (answer) => { clearTimeout(timer); resolve(answer); };
      waiters.push(done);
    });
  }

  const launches = {
    liveCount: () => live.size, creatingCount: () => 0, closingCount: () => 0, endStarting() {}, whenAllEnded,
    endLeft() { for (const terminal of live.keys()) if (terminal.pid > 0 && isAlive(terminal.pid)) endNow(terminal); },
  };

  function endLeft() {
    if (!quitting) return;
    let left = [...live.keys()].filter((terminal) => terminal.pid > 0 && isAlive(terminal.pid));
    // node-pty puts a close off until the first output, which nobody reads any
    // more now. Such a program has only just started.
    for (const terminal of left) if (terminal._isReady === false) end(terminal);
    const until = now() + QUIT_WAIT_MS;
    while ((left = left.filter((terminal) => isAlive(terminal.pid))).length && now() < until) pause(STEP_MS);
    for (const terminal of left) endNow(terminal);
  }

  function letGo() {
    for (const pipe of pipes) try { pipe.destroy(); } catch {}
  }

  return { spawn, closeAll, endLeft, letGo, launches };
}

module.exports = { createPtyKeeper, QUIT_WAIT_MS };
