'use strict';
// A transcript folder that was renamed on disk (the user moved a project and
// renamed its folder to match) leaves two rows per file in the token store: the
// old path, marked missing, with all the history, and the new path with only
// what came later. The takeover rule cannot join them, because a renamed file
// keeps its birth time. This moves the rows of the old path to the new one.
//
// Only the SQL and the look at a short file are here. When they run, and that it
// is one step per timer turn, is token-usage.js's business: it holds the handle
// and the timers.

const fs = require('fs');
const { HEAD_BYTES, hashHead } = require('./token-usage-head');

// Rows per step, and one step is one transaction on the main thread: the size
// of a scanner chunk.
const MOVE_BATCH = 500;

// The same file, not a file of the same name: same session, agent and workflow
// (the file name and the folders below the project), same birth time, and same
// head hash, which has the device and inode numbers in it. A copy differs in the
// last two. A row without a head hash (never read to its end, or reset for a
// rescan) proves nothing and is left alone.
// A file shorter than the window of the hash gets another head hash with every
// append, so such a pair is only a candidate (sameHead 0): sameFile() decides.
const PAIRS_SQL =
  'SELECT o.id AS oldId, o.rel_path AS oldRel, n.id AS newId, n.rel_path AS newRel, n.slug AS slug, n.session_id AS sessionId,\n' +
  '  o.size AS oldSize, o.head_hash AS oldHead, n.head_hash = o.head_hash AS sameHead\n' +
  'FROM files o JOIN files n ON n.session_id = o.session_id AND n.kind = o.kind\n' +
  '  AND n.agent_id IS o.agent_id AND n.wf_id IS o.wf_id\n' +
  '  AND n.birthtime_ms = o.birthtime_ms AND n.rel_path <> o.rel_path\n' +
  '  AND (n.head_hash = o.head_hash OR (o.size < ' + HEAD_BYTES + ' AND n.size > o.size\n' +
  '    AND o.head_hash IS NOT NULL AND n.head_hash IS NOT NULL))\n' +
  'WHERE o.missing_since IS NOT NULL AND n.missing_since IS NULL';

// True when the file at newPath is the one the old row was made from. For a file
// that has grown, the head hash of as many bytes as it had then must be the old one.
function sameFile(pair, newPath) {
  if (pair.sameHead) return true;
  let fd = null;
  try {
    fd = fs.openSync(newPath, 'r');
    const { dev, ino } = fs.fstatSync(fd);
    return hashHead(fs, fd, { dev, ino, size: pair.oldSize }) === pair.oldHead;
  } catch {
    return false;       // not readable now: the next walk finds the pair again
  } finally {
    if (fd !== null) try { fs.closeSync(fd); } catch { /* nothing to do about it */ }
  }
}

function prepareMoved(db) {
  const pairs = db.prepare(PAIRS_SQL + '\nORDER BY o.id, n.id');
  const still = db.prepare(PAIRS_SQL + ' AND o.id = ? AND n.id = ?');
  const owned = db.prepare('SELECT message_id FROM responses WHERE file_id = ? LIMIT ' + MOVE_BATCH).pluck();
  const seen = db.prepare('SELECT message_id FROM sightings WHERE file_id = ? LIMIT ' + MOVE_BATCH).pluck();
  const ownerOf = db.prepare('SELECT file_id FROM responses WHERE message_id = ?').pluck();
  const see = db.prepare('INSERT OR IGNORE INTO sightings (message_id, file_id) VALUES (?, ?)');
  const own = db.prepare('UPDATE responses SET file_id = ?, slug = ? WHERE message_id = ? AND file_id = ?');
  const unsee = db.prepare('DELETE FROM sightings WHERE message_id = ? AND file_id = ?');
  const compactions = db.prepare('UPDATE compactions SET file_id = ?, slug = ? WHERE file_id = ?');
  const dropFile = db.prepare('DELETE FROM files WHERE id = ?');

  return {
    // Every pair there is now. Costs nothing while no file is missing.
    pairs: () => pairs.all(),
    // One step of a pair: what the old path owned, then what it only had too. True
    // when the pair needs no other step. Each step leaves a store that is right as it
    // is (the files row goes last), so a quit between two steps loses nothing: the
    // pair is found again at the end of the next walk.
    step: db.transaction((pair) => {
      const p = still.get(pair.oldId, pair.newId);
      if (!p) return true;        // the old file is back, or the new one was reset or is gone
      const ids = owned.all(p.oldId);
      for (const id of ids) {
        own.run(p.newId, p.slug, id, p.oldId);
        unsee.run(id, p.newId);     // the owner is not remembered as one that has it too
      }
      if (ids.length === MOVE_BATCH) return false;
      const others = seen.all(p.oldId);
      for (const id of others) {
        if (ownerOf.get(id) !== p.newId) see.run(id, p.newId);
        unsee.run(id, p.oldId);
      }
      if (others.length === MOVE_BATCH) return false;
      compactions.run(p.newId, p.slug, p.oldId);
      dropFile.run(p.oldId);
      return true;
    }),
  };
}

module.exports = { prepareMoved, sameFile };
