'use strict';
// A transcript folder that was renamed on disk (the user moved a project and
// renamed its folder to match) leaves two rows per file in the token store: the
// old path, marked missing, with all the history, and the new path with only
// what came later. The takeover rule cannot join them, because a renamed file
// keeps its birth time. This moves the rows of the old path to the new one.
//
// Only the SQL is here. When it runs, and that it runs one step per timer turn,
// is token-usage.js's business: it holds the handle and the timers.

// Rows per step, and one step is one transaction on the main thread: the size
// of a scanner chunk.
const MOVE_BATCH = 500;

// The same file, not a file of the same name: same session, agent and workflow
// (the file name and the folders below the project), same birth time, and same
// head hash, which has the device and inode numbers in it. A copy differs in the
// last two. A row without a head hash (never read to its end, or reset for a
// rescan) proves nothing and is left alone.
const PAIRS_SQL =
  'SELECT o.id AS oldId, o.rel_path AS oldRel, n.id AS newId, n.rel_path AS newRel, n.slug AS slug, n.session_id AS sessionId\n' +
  'FROM files o JOIN files n ON n.session_id = o.session_id AND n.kind = o.kind\n' +
  '  AND n.agent_id IS o.agent_id AND n.wf_id IS o.wf_id\n' +
  '  AND n.birthtime_ms = o.birthtime_ms AND n.head_hash = o.head_hash AND n.rel_path <> o.rel_path\n' +
  'WHERE o.missing_since IS NOT NULL AND n.missing_since IS NULL';

function prepareMoved(db) {
  const pairs = db.prepare(PAIRS_SQL + '\nORDER BY o.id, n.id');
  const still = db.prepare(PAIRS_SQL + ' AND o.id = ? AND n.id = ?');
  const batch = db.prepare('SELECT message_id FROM sightings WHERE file_id = ? LIMIT ' + MOVE_BATCH);
  const see = db.prepare('INSERT OR IGNORE INTO sightings (message_id, file_id) VALUES (?, ?)');
  const own = db.prepare('UPDATE responses SET file_id = ?, slug = ? WHERE message_id = ? AND file_id = ?');
  const unsee = db.prepare('DELETE FROM sightings WHERE message_id = ? AND file_id = ?');
  const compactions = db.prepare('UPDATE compactions SET file_id = ?, slug = ? WHERE file_id = ?');
  const dropFile = db.prepare('DELETE FROM files WHERE id = ?');

  return {
    // Every pair there is now. Costs nothing while no file is missing.
    pairs: () => pairs.all(),
    // One step of a pair. True when the pair needs no other step. Each step
    // leaves a store that is right as it is (a response and the sighting of its
    // owner move together, the files row goes last), so a quit between two steps
    // loses nothing: the pair is found again at the end of the next walk.
    step: db.transaction((pair) => {
      const p = still.get(pair.oldId, pair.newId);
      if (!p) return true;        // the old file is back, or the new one was reset or is gone
      const ids = batch.all(p.oldId);
      for (const { message_id: id } of ids) {
        see.run(id, p.newId);
        own.run(p.newId, p.slug, id, p.oldId);   // only what the old path owned
        unsee.run(id, p.oldId);
      }
      if (ids.length === MOVE_BATCH) return false;
      compactions.run(p.newId, p.slug, p.oldId);
      dropFile.run(p.oldId);
      return true;
    }),
  };
}

module.exports = { prepareMoved, MOVE_BATCH };
