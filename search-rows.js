'use strict';

/**
 * What a search asks the database for each time, all sessions and all titles, kept until something
 * is written: while somebody types, every letter would read thousands of rows on the main thread.
 *
 * getWriteCount()  db.js: the same number means that nothing was written since
 * read()           only what is needed of the rows, for it stays in memory
 */
function asWritten(getWriteCount, read) {
  let held = null; // { at, rows }
  return () => {
    const at = getWriteCount();
    if (held?.at !== at) held = { at, rows: read() };
    return held.rows;
  };
}

module.exports = { asWritten };
