'use strict';
// kept-screens.js: before the app ends and leaves its sessions running, the pages
// hand over what their terminals show. The next start begins with that, and with
// what was printed after it (kept-return.js).
//
// A terminal without one is drawn from the end of its output, which can lack
// what a program drew long ago. So this is worth a moment, but not a long one:
// the text of a full terminal takes a good part of a second.

const LIMIT_MS = 3000;

/**
 * goesOn(session)      whether it outlives the app
 * handover             session-handover.js
 * activeIn(windowId)   the session a window shows: its screen comes first
 */
function createKeptScreens({ ipcMain, registry, sessions, goesOn, handover, activeIn, log, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let round = 0;
  let waiting = null; // window id -> done(), while the pages are asked

  /** Resolves when every page has answered, or after LIMIT_MS. */
  async function take() {
    const token = ++round;
    const began = Date.now();
    waiting = new Map();
    const pages = registry.allWindows().map((win) => {
      const ids = registry.sessionsOwnedBy(win.id).filter((id) => {
        const session = sessions.get(id);
        if (!session || session.exited || !goesOn(session)) return false;
        handover.hold(session); // what is printed meanwhile must not push out where the screen ends
        return true;
      });
      const active = activeIn(win.id);
      ids.sort((a, b) => (b === active) - (a === active));
      if (!ids.length || !registry.sendTo(win.id, 'keep-screens', token, ids)) return null;
      return new Promise((resolve) => { waiting.set(win.id, resolve); });
    }).filter(Boolean);
    if (!pages.length) return;
    let limit;
    const late = new Promise((resolve) => { limit = setTimer(() => resolve('late'), LIMIT_MS); });
    const answer = await Promise.race([Promise.all(pages), late]);
    clearTimer(limit);
    waiting = null;
    log.info(`[terminals] screens kept in ${Date.now() - began} ms${answer === 'late' ? ', not all of them' : ''}`);
  }

  ipcMain.on('keep-screen', (event, token, id, snapshot) => {
    const session = sessions.get(id);
    if (!waiting || token !== round || !session || !goesOn(session) || !registry.isOwner(id, registry.windowIdOf(event))) return;
    const screen = handover.screenOf(session, snapshot);
    if (screen) session.pty.setScreen(screen.text, screen.at);
  });
  ipcMain.on('screens-kept', (event, token) => {
    if (token === round) waiting?.get(registry.windowIdOf(event))?.();
  });

  return { take };
}

module.exports = { createKeptScreens, LIMIT_MS };
