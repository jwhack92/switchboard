'use strict';
// pin-colors.js: keeps the color of a pinned session and of a folder
// (public/pin-colors.js says which there are, and has the page's part). That of a
// session is in its row of session_meta; those of the folders are one row of the
// settings, [{ folder, color }], so that they go into a backup and an export.

const { cleanColor } = require('./public/pin-colors');

const FOLDER_COLORS_KEY = 'folderColors';

/** What is stored, without what is none. */
const cleanFolderColors = (stored) => (Array.isArray(stored) ? stored : [])
  .filter((one) => one && typeof one.folder === 'string' && one.folder && cleanColor(one.color))
  .map(({ folder, color }) => ({ folder, color }));

function createFolderColors({ getSetting, setSetting, broadcast, platform = process.platform }) {
  // One folder, however it is written.
  const key = (folder) => {
    const plain = platform === 'win32' ? folder.replace(/\\/g, '/').toLowerCase() : folder;
    return plain.length > 1 ? plain.replace(/\/+$/, '') : plain;
  };

  const get = () => cleanFolderColors(getSetting(FOLDER_COLORS_KEY));

  /** color: null for none. */
  function set(folder, color) {
    if (typeof folder !== 'string' || !folder) return get();
    const before = get();
    const next = before.filter((one) => key(one.folder) !== key(folder));
    if (cleanColor(color)) next.push({ folder, color });
    if (JSON.stringify(next) === JSON.stringify(before)) return before;
    setSetting(FOLDER_COLORS_KEY, next);
    broadcast('folder-colors', next);
    return next;
  }

  return { get, set };
}

/** changed(): the lists of all windows show something else now. Answers the colors of the folders. */
function registerPinColors({ ipcMain, db, log, broadcast, changed }) {
  const folders = createFolderColors({ getSetting: db.getSetting, setSetting: db.setSetting, broadcast });
  const saved = (write) => {
    try { write(); } catch (err) {
      log.error('[colors] not saved:', err);
      return { ok: false, error: err.message };
    }
    return { ok: true };
  };
  ipcMain.handle('set-session-color', (_event, sessionId, color) => {
    if (typeof sessionId !== 'string' || !sessionId) return { ok: false, error: 'This is no session.' };
    const answer = saved(() => db.setColor(sessionId, cleanColor(color)));
    if (answer.ok) changed();
    return answer;
  });
  ipcMain.handle('get-folder-colors', () => folders.get());
  ipcMain.handle('set-folder-color', (_event, folder, color) => saved(() => folders.set(folder, color)));
  return folders;
}

module.exports = { FOLDER_COLORS_KEY, cleanFolderColors, createFolderColors, registerPinColors };
