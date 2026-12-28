'use strict';
// plan-list.js: the plans in ~/.claude/plans for the Notes page, newest first, with their search rows.
//
// It is asked when the page is opened, at a search, and when something happened in the folder
// (knowledge-index.js). A plan is read only when its file is not the one of the last look, and its
// search row is written only then. A plan that cannot be read, for instance because another program
// holds it, keeps the title and the row it had, and is tried again at the next look.
// main.js loads knowledge-index.js, and so this, after its reloader line: a change here needs an app restart.

const fs = require('fs');
const path = require('path');

/** The first line with something in it when it is a heading, else the name of the file. */
function titleOf(text, file) {
  const first = text.split('\n').find((line) => line.trim());
  return first?.startsWith('# ') ? first.slice(2).trim() : file.replace(/\.md$/, '');
}

/**
 * entryIds()            the plans that have a search row, by the name of the file
 * deleteRows(ids), writeRow(row)   change them; both may take their time
 */
function createPlanList({ dir, entryIds, deleteRows, writeRow, log = console }) {
  let known = new Map();      // name of the file → { mtimeMs, ctimeMs, size, title, modified }, as it was last read
  const toWrite = new Map();  // name of the file → its search row, which is not written yet
  let toDelete = false;       // some plan may have gone since the rows were last looked at
  let looking = Promise.resolve();
  let writing = Promise.resolve();

  async function look() {
    let names = [];
    try { names = (await fs.promises.readdir(dir)).filter((name) => name.endsWith('.md')); } catch (err) {
      if (err.code !== 'ENOENT') { log.error('[plans] could not be listed:', err.message); throw err; }
    }
    const now = new Map();
    for (const filename of names) {
      const file = path.join(dir, filename);
      const was = known.get(filename);
      let stat;
      try { stat = await fs.promises.stat(file); } catch (err) {
        if (err.code !== 'ENOENT' && was) now.set(filename, was);
        continue;
      }
      if (!stat.isFile()) continue;
      const { mtimeMs, ctimeMs, size } = stat;
      if (was && was.mtimeMs === mtimeMs && was.ctimeMs === ctimeMs && was.size === size) { now.set(filename, was); continue; }
      const modified = stat.mtime.toISOString();
      try {
        const body = await fs.promises.readFile(file, 'utf8');
        const title = titleOf(body, filename);
        now.set(filename, { mtimeMs, ctimeMs, size, title, modified });
        toWrite.set(filename, { id: filename, type: 'plan', folder: null, title, body });
      } catch (err) {
        // Without the times of the file, so that the next look tries again.
        if (err.code !== 'ENOENT') now.set(filename, { title: was?.title || titleOf('', filename), modified });
      }
    }
    if (!known.size || [...known.keys()].some((name) => !now.has(name))) toDelete = true;
    for (const name of toWrite.keys()) if (!now.has(name)) toWrite.delete(name);
    known = now;
    return [...now].map(([filename, { title, modified }]) => ({ filename, path: path.join(dir, filename), title, modified }))
      .sort((a, b) => (a.modified < b.modified ? 1 : a.modified > b.modified ? -1 : 0));
  }

  async function write() {
    let isAll = true;
    if (toDelete) {
      toDelete = false; // first: another plan can go while these are deleted
      try {
        const gone = entryIds().filter((id) => !known.has(id));
        if (gone.length) await deleteRows(gone);
      } catch (err) {
        toDelete = true;
        log.warn('[plans] the search still has some that are gone: ' + err.message);
      }
    }
    for (const [name, row] of [...toWrite]) {
      if (toWrite.get(name) !== row) continue; // read again meanwhile, or gone
      try {
        await writeRow(row);
        if (toWrite.get(name) === row) toWrite.delete(name);
      } catch (err) {
        isAll = false;
        log.warn('[plans] the search does not have one of them yet: ' + err.message);
      }
    }
    return isAll;
  }

  return {
    /** [{ filename, path, title, modified }]. Rejects when the folder is there and cannot be read. */
    list: () => (looking = looking.then(look, look)),
    /** Brings the search rows to what list() found last. Never rejects. False: one could not be written, which is tried at the next call. */
    write: () => (writing = writing.then(write)),
  };
}

module.exports = { createPlanList, titleOf };
