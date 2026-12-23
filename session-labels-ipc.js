'use strict';
// session-labels-ipc.js: keeps the labels of a session (public/session-labels.js
// says what one is, and has the page's part).

const { cleanLabels, readLabels, mergeLabels } = require('./public/session-labels');

const keyOf = (label) => label.toLowerCase();

/**
 * changed()         the lists of all windows show something else now
 * partsBehind(id)   the earlier parts of the work whose row this is, when that is one row (session-links.js)
 */
function registerSessionLabels({ ipcMain, db, log, changed, partsBehind = () => [] }) {
  /** The label was the whole work's, and an earlier part had it first: a search would find the row by it still. */
  function takeOffParts(sessionId, gone) {
    if (!gone.length) return;
    for (const part of partsBehind(sessionId)) {
      const has = readLabels(db.getMeta(part)?.labels);
      const left = has.filter((label) => !gone.includes(keyOf(label)));
      if (left.length < has.length) db.setLabels(part, left);
    }
  }

  ipcMain.handle('set-session-labels', (_event, sessionId, labels, before) => {
    if (typeof sessionId !== 'string' || !sessionId) return { ok: false, error: 'This is no session.' };
    try {
      // The box can have been open while another window changed them.
      const now = readLabels(db.getMeta?.(sessionId)?.labels);
      const next = Array.isArray(before) ? mergeLabels(before, now, labels) : cleanLabels(labels);
      db.setLabels(sessionId, next);
      takeOffParts(sessionId, now.map(keyOf).filter((key) => !next.some((label) => keyOf(label) === key)));
    } catch (err) {
      log.error('[labels] not saved:', err);
      return { ok: false, error: err.message };
    }
    changed();
    return { ok: true };
  });
}

module.exports = { registerSessionLabels };
