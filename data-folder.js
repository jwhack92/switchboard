'use strict';
// data-folder.js: how large the app's data folder is, by its parts, and what was done last to make
// it smaller. Asked when the global settings open (public/data-folder-settings.js); nothing is
// measured otherwise. The making smaller: db-pack.js and token-usage-tidy.js.

const fsp = require('fs/promises');
const path = require('path');
const { measure } = require('./session-delete');

/** What a file or folder in the data folder belongs to: the first that fits. */
const PARTS = [
  ['tokens', /^token-usage\.db(-wal|-shm)?$/],
  ['oldTokens', /^token-usage\.db\./],      // what Rebuild replaced, or a damaged one
  ['lists', /^switchboard\.db(-wal|-shm)?$/],
  ['search', /^search\.db/],
  ['copies', /^kept-sessions$/],
  ['backups', /^backups$/],
  ['other', /^/],
];
const WORTH_SAYING = 1e6;

/** db: db.js, whose setting dataTidied says what was done. */
function createDataFolder({ dir, db, log }) {
  /** { dir, bytes, parts: { name: bytes }, tidied: { lists, tokens } }; tidied: each { at, before, after }, only what made something smaller. */
  async function state() {
    const names = await fsp.readdir(dir);
    const sizes = await Promise.all(names.map((name) => measure(path.join(dir, name))));
    const parts = {};
    let bytes = 0;
    names.forEach((name, i) => {
      const [part] = PARTS.find(([, fits]) => fits.test(name));
      parts[part] = (parts[part] || 0) + sizes[i].bytes;
      bytes += sizes[i].bytes;
    });
    const tidied = Object.fromEntries(Object.entries(db.getSetting('dataTidied') || {}).filter(([, one]) => one?.before - one?.after >= WORTH_SAYING));
    return { dir, bytes, parts, tidied };
  }

  /** After token-usage-tidy.js has run. A month in which nothing came back does not hide the last one that helped. */
  function tokensTidied({ before, after }) {
    if (before - after < WORTH_SAYING) return;
    db.setSetting('dataTidied', { ...db.getSetting('dataTidied'), tokens: { at: Date.now(), before, after } });
  }

  /** The last thing before the database is closed: a promise that is always kept, or null when there is nothing to do. */
  function packLists() {
    const from = Date.now();
    const failed = (err) => log.warn(`[data] switchboard.db could not be made smaller: ${err.message}`);
    let packing;
    try { packing = db.packIfDue(); } catch (err) { failed(err); return null; }
    return packing && packing.then((done) => {
      const what = { index: 'the search index was made anew without the texts of sessions; the file is made smaller at the next quit', file: `${done?.before} -> ${done?.after} bytes` };
      if (done) log.info(`[data] switchboard.db: ${what[done.step]}, in ${Date.now() - from} ms`);
    }).catch(failed);
  }

  return { state, tokensTidied, packLists };
}

module.exports = { createDataFolder };
