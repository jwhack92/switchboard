'use strict';
// note-reads.js: what earlier runs of the app read out of the notes, for knowledge-index.js.
// It counts only as long as the code that read them is the same: a version that finds other
// links, or cuts the search rows in another way, reads every note once more.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const codeNow = () => {
  const hash = crypto.createHash('sha1');
  hash.update(fs.readFileSync(path.join(__dirname, 'public', 'note-markup.js')));
  hash.update(fs.readFileSync(path.join(__dirname, 'knowledge-index.js')));
  hash.update(fs.readFileSync(path.join(__dirname, 'text-file.js')));
  return hash.digest('hex');
};

/** db: listNoteReads, putNoteRead, keepNoteReads (note-reads-db.js). */
function noteReads(db, { code = codeNow } = {}) {
  let readAs = null;
  const mine = () => (readAs ||= code());
  return {
    all: () => db.listNoteReads(mine()),
    put: (read) => db.putNoteRead(read, mine()),
    keep: (isKept) => db.keepNoteReads(isKept),
  };
}

module.exports = { noteReads };
