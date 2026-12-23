'use strict';
// message-pass.js: a message for the prompt of a session that another window shows
// (public/take-back.js). Only that window types into it, and says how that went: a turn is
// stopped after the message has arrived, never before.

const ANSWER_MS = 20000;   // a window that hangs. What it types later is no harm: it is not sent

/** liveId(id)   the id the session has now */
function createMessagePass({ ipcMain, registry, liveId, setTimer = setTimeout, clearTimer = clearTimeout }) {
  const open = new Map();   // number -> { windowId, end(answer) }
  let last = 0;

  /** { ok, said } of the window, { ok: false, isLate: true } when it does not answer, or null when no window shows the session. */
  function pass(id, text) {
    const windowId = registry.ownerId(id);
    const number = ++last;
    if (windowId == null || !registry.sendToOwner(id, 'message-passed', number, id, text)) return null;
    return new Promise((resolve) => {
      const end = (answer) => { clearTimer(timer); open.delete(number); resolve(answer); };
      const timer = setTimer(() => end({ ok: false, isLate: true }), ANSWER_MS);
      open.set(number, { windowId, end });
    });
  }

  ipcMain.handle('pass-message', (_event, sessionId, text) => (typeof sessionId === 'string' && typeof text === 'string' ? pass(liveId(sessionId), text) : null));
  ipcMain.on('message-arrived', (event, number, answer) => {
    const one = open.get(number);
    if (one && one.windowId === registry.windowIdOf(event)) one.end({ ok: answer?.ok === true, said: String(answer?.said || '') });
  });
  // What is said of it stands where the user looks now.
  ipcMain.handle('pass-note', (_event, sessionId, text) => typeof sessionId === 'string' && typeof text === 'string'
    && !!registry.sendToOwner(liveId(sessionId), 'note-passed', text));
}

module.exports = { createMessagePass, ANSWER_MS };
