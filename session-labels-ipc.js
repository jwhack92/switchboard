'use strict';
// session-labels-ipc.js: keeps the labels of a session (public/session-labels.js
// says what one is, and has the page's part).

const { cleanLabels } = require('./public/session-labels');

/** changed(): the lists of all windows show something else now. */
function registerSessionLabels({ ipcMain, db, log, changed }) {
  ipcMain.handle('set-session-labels', (_event, sessionId, labels) => {
    if (typeof sessionId !== 'string' || !sessionId) return { ok: false, error: 'This is no session.' };
    try {
      db.setLabels(sessionId, cleanLabels(labels));
    } catch (err) {
      log.error('[labels] not saved:', err);
      return { ok: false, error: err.message };
    }
    changed();
    return { ok: true };
  });
}

module.exports = { registerSessionLabels };
