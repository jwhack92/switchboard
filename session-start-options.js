'use strict';
// session-start-options.js: main's half of public/start-options.js: keeps what was
// chosen for a session in its row of session_meta.

const { clean, read } = require('./public/start-options');

const textOf = (chosen) => {
  const options = clean(chosen);
  return Object.keys(options).length ? JSON.stringify(options) : null;
};

/** db: { getMeta, setStartOptions }. changed(): the lists show it. */
function registerStartOptions({ ipcMain, db, changed }) {
  const known = (id) => (typeof id === 'string' && id ? db.getMeta(id)?.startOptions ?? null : null);
  ipcMain.handle('keep-start-options', (_event, id, chosen) => {
    if (typeof id !== 'string' || !id) return;
    const text = textOf(chosen);
    if (text === known(id)) return;
    db.setStartOptions(id, text);
    changed();
  });
  ipcMain.handle('get-start-options', (_event, id) => read(known(id)));
}

module.exports = { registerStartOptions };
