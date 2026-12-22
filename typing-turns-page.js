'use strict';
// typing-turns-page.js: the turns (typing-turns.js) of what a window types because
// the user pressed something there: a saved prompt, a command, the hand-off, a
// pasted file, the first message of a new session. The window asks for the turn,
// looks at the screen, types, and gives it back (public/typing-turn.js).
//
// Every request is one by itself, also two of the same window. A window that
// closes, loads again or stands still does not keep a session for itself.

const LOST_MS = 90000; // the timers of a hidden window can be slow, not this slow

/**
 * findSession(id)   { id, session } under the id it has now; session is null when it has ended
 * alsoGone(windowId)   for a part in main that has the turn itself, and waits for a page to type
 */
function createPageTurns({ ipcMain, registry, findSession, turns, alsoGone = () => {}, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let last = 0;
  const all = new Map(); // token -> { windowId, session, timer }, from the asking on

  function end(token, typed) {
    const one = all.get(token);
    if (!one) return;
    all.delete(token);
    clearTimer(one.timer);
    turns.give(one.session, one, { sent: typed }); // says nothing for one that still waits
  }

  ipcMain.handle('typing-turn-take', async (event, sessionId) => {
    const { session } = findSession(sessionId);
    // Nothing reaches it. The window finds that out by its own look, and has the words for it.
    if (!session || session.exited) return { ok: true, token: null };
    const token = ++last;
    const one = { windowId: registry.windowIdOf(event), session, timer: null };
    all.set(token, one);
    const isMine = await turns.takeByHand(session, one);
    if (!isMine) { all.delete(token); return { ok: false, token: null }; }
    if (!all.has(token)) { turns.give(session, one); return { ok: false, token: null }; } // the page went while it waited
    one.timer = setTimer(() => end(token, true), LOST_MS);
    return { ok: true, token };
  });

  ipcMain.on('typing-turn-give', (event, token, typed) => {
    if (all.get(token)?.windowId === registry.windowIdOf(event)) end(token, typed === true);
  });

  return {
    /** Whether it had typed something is not known. */
    pageGone(windowId) {
      for (const [token, one] of [...all]) if (one.windowId === windowId) end(token, true);
      alsoGone(windowId);
    },
  };
}

module.exports = { createPageTurns, LOST_MS };
