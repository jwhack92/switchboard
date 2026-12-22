'use strict';
// app-keys-ipc.js: the keys the user changed (public/app-keys.js), in main. One row of the
// settings, which is changed here only: two windows can do it at the same moment, and every
// window is told at once.

const { ACTIONS, resolveKeys, isKey, chordOf } = require('./public/app-keys');

const ROW = 'appKeys';

function registerAppKeys({ ipcMain, getSetting, setSetting, broadcast, log, mac = process.platform === 'darwin' }) {
  /** Only what this version knows: the row can be of another one, or damaged. */
  function read() {
    const row = getSetting(ROW);
    if (!row || typeof row !== 'object') return {};
    return Object.fromEntries(ACTIONS.filter(({ id }) => Object.hasOwn(row, id) && (row[id] === '' || isKey(row[id]))).map(({ id }) => [id, row[id]]));
  }

  /** What a newer version wrote and this one cannot read stays in the row, until every action gets its default. */
  function unread() {
    const row = getSetting(ROW);
    if (!row || typeof row !== 'object' || Array.isArray(row)) return {};
    const known = read();
    return Object.fromEntries(Object.entries(row).filter(([id]) => !Object.hasOwn(known, id)));
  }

  function save(changes, others = {}) {
    setSetting(ROW, { ...others, ...changes });
    broadcast('app-keys-changed', changes);
    return { ok: true };
  }

  ipcMain.handle('app-keys-get', () => read());

  /** key: the new one, '' for none, null for the default. id null: every action gets its default. */
  ipcMain.handle('app-keys-set', (_event, id, key) => {
    try {
      if (id === null) return save({});
      const action = ACTIONS.find((one) => one.id === id);
      if (!action || !(key === null || key === '' || isKey(key))) return { error: 'This is not a key that can be set.' };
      const before = read();
      const changes = { ...before };
      const normal = resolveKeys({}, mac).get(id);
      const now = key === null ? normal : key;
      if (now === normal) delete changes[id]; else changes[id] = now;
      const other = now && [...resolveKeys(before, mac)].find(([one, its]) => one !== id && its === now);
      if (other) return { error: `“${ACTIONS.find((one) => one.id === other[0]).name}” has this key.` };
      const others = unread();
      delete others[id];
      return save(changes, others);
    } catch (err) {
      log.error('[app-keys] not saved:', err);
      return { error: `The key was not saved, the old one still counts. ${err.message}` };
    }
  });

  /** The action that has the key of this event, or null: for keys that no page of the app gets (frame-keys.js). */
  function actionOf(event) {
    const key = chordOf(event);
    return (key && [...resolveKeys(read(), mac)].find(([, its]) => its === key)?.[0]) || null;
  }

  return { actionOf };
}

module.exports = { registerAppKeys };
