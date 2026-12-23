'use strict';
// session-keep.js: keeps a copy of the sessions that matter, before Claude Code
// deletes them (claude-retention.js): the pinned ones, and those the user chose
// "Keep a copy" for. When the original is gone the row stays, opens from the copy,
// and can be put back.
//
// When a copy is made: at the start, when a session is pinned or chosen, and after
// a change once the session has been quiet for a while, or once in some hours when
// it never is. Nothing polls: without a change there is no timer. The files are
// a worker's to read and write (session-copies.js); one works at a time.
//
// The copy of a session that is no longer wanted goes, but never the last one of
// it: only "Delete copy…" does that.
//
// All copies together have a limit. Over it the ones of the sessions used longest ago go, but
// never of one that is pinned or open, or that is the last one. What is said of that, and
// when it is tried again: kept-copies-limit.js. How much one uses stands in its row; the start of the
// app looks whether that is so.

const fsp = require('fs/promises');
const path = require('path');
const { Worker } = require('worker_threads');
const { readRetention, deletesAt, DAY_MS } = require('./claude-retention');
const { isId } = require('./session-copies');
const { withoutFolders } = require('./log-detail');
const { timeOf } = require('./newest-first');
const { createLimitNews, createRetry } = require('./kept-copies-limit');

const QUIET_MS = 10 * 60 * 1000;
const LONGEST_MS = 6 * 60 * 60 * 1000;
const GB = 1e9; // as the page writes sizes

/** What the list needs of a session whose transcript is gone: the fields of its cached row. */
const ROW = ['sessionId', 'folder', 'projectPath', 'summary', 'firstPrompt', 'created', 'modified', 'messageCount', 'slug', 'aiTitle', 'scripted'];

/** The table, and the choice of the user, in the database of db.js. */
function createKeepTable(db, { ensureColumns }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS kept_sessions (
      sessionId TEXT PRIMARY KEY,
      folder TEXT NOT NULL,
      row TEXT NOT NULL,
      stamp TEXT NOT NULL,
      bytes INTEGER NOT NULL,
      copiedAt INTEGER NOT NULL
    )
  `);
  ensureColumns('session_meta', ['keepCopy INTEGER DEFAULT 0']);
  const list = db.prepare('SELECT * FROM kept_sessions');
  const put = db.prepare('INSERT OR REPLACE INTO kept_sessions (sessionId, folder, row, stamp, bytes, copiedAt) VALUES (?, ?, ?, ?, ?, ?)');
  const remove = db.prepare('DELETE FROM kept_sessions WHERE sessionId = ?');
  const choose = db.prepare(`
    INSERT INTO session_meta (sessionId, keepCopy) VALUES (?, ?)
    ON CONFLICT(sessionId) DO UPDATE SET keepCopy = excluded.keepCopy
  `);
  // Pinned by a row that a repaired database has lost, or gone from the list: not known to be safe.
  const unpinned = db.prepare(`
    SELECT k.sessionId, c.folder, c.modified FROM kept_sessions k
    JOIN session_cache c ON c.sessionId = k.sessionId
    JOIN session_meta m ON m.sessionId = k.sessionId AND COALESCE(m.starred, 0) = 0
  `);
  const wanted = db.prepare('SELECT sessionId FROM session_meta WHERE starred = 1 OR keepCopy = 1').pluck();
  const chosen = db.prepare('SELECT keepCopy FROM session_meta WHERE sessionId = ?').pluck();
  return {
    listKept: () => list.all(),
    putKept: (one) => { put.run(one.sessionId, one.folder, one.row, one.stamp, one.bytes, one.copiedAt); },
    deleteKept: (id) => { remove.run(id); },
    setKeepCopy: (id, on) => { choose.run(id, on ? 1 : 0); },
    keepIds: () => wanted.all(),
    /** Those with a copy that are in the list and not pinned. */
    unpinnedKept: () => unpinned.all(),
    /** The work goes on under another id. Answers whether there was anything to take along. */
    copyKeepCopy: (fromId, toId) => { const has = !!chosen.get(fromId); if (has) choose.run(toId, 1); return has; },
  };
}

/** Runs jobs in the worker; told(answer) for each. Resolves when it has ended. */
function inWorker(workerData, told) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, 'workers', 'session-copies.js'), { workerData });
    worker.on('message', told);
    worker.on('error', reject);
    worker.on('exit', resolve);
  });
}

/** How the time of a transcript reads, or '' while it is not near. */
function whenText(leftMs, days) {
  if (leftMs <= 0) return 'the next time it starts';
  if (leftMs > Math.min(7, Math.ceil(days / 3)) * DAY_MS) return '';
  const left = Math.floor(leftMs / DAY_MS);
  return left < 1 ? 'in less than a day' : `in ${left} ${left === 1 ? 'day' : 'days'}`;
}

/**
 * db              the calls of createKeepTable, getCachedSession, getCachedFolder, getMeta
 * claudeDir       Claude Code's own folder; dir: where the copies are
 * limitGb()       how much they may use
 * changed()       the lists look different now
 * indexed(folder, id)  a transcript is there again, and is to be read
 * isOpen(id)      it runs here
 * openAnywhere()  a promise of the set of those that any program has open
 * tell()          a window is to ask for the line about the limit
 * isTold(), setTold()  whether a window has said that copies are deleted for the limit. An older version deleted
 *                 none, so after it none goes before the start that follows that word
 */
function createSessionKeep({
  db, log, claudeDir, dir, limitGb, changed, indexed, isOpen = () => false, openAnywhere = async () => new Set(), tell = () => {}, isTold = () => true, setTold = () => {},
  projectsDir = path.join(claudeDir, 'projects'), run = inWorker, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, retention = readRetention,
}) {
  const kept = new Map(db.listKept().map((one) => [one.sessionId, one]));
  let wanted = new Set(db.keepIds());
  const without = new Map(); // id -> why there is no copy of now: 'full' or an error
  const changes = new Map(); // id -> { firstMs, lastMs } since the last copy
  const strays = new Map(); // id -> bytes of what is in the folder and nobody can name
  const evicted = new Set(); // those that went for the limit: not copied again before something about them changes
  let stuck = false; // there is no room, and none may go
  let mayDelete = isTold();
  let isAnnounced = false; // in this run
  let timer = null;
  let working = null; // the run of the worker that goes on
  let again = null;   // ids to look at after it, or 'all'
  let sweeping = false; // the next run clears away what the last one could not
  let closed = false;

  const news = createLimitNews({ now, tell });
  const retry = createRetry({ again: () => look([], { sweep: true }), setTimer, clearTimer });
  const usedBytes = () => [...[...kept.values()].map((one) => one.bytes), ...strays.values()].reduce((sum, bytes) => sum + bytes, 0);
  const isOver = () => limitGb() > 0 && usedBytes() > limitGb() * GB;
  const isGone = (id) => kept.has(id) && !db.getCachedFolder(id); // not its row: that has all the text for the search, and every list asks

  const send = (jobs, told, more = {}) => run({
    projectsDir, copiesDir: dir, jobs, limits: { usedBytes: usedBytes(), limitBytes: limitGb() * GB, ...more },
  }, told);

  /** The copies that may go when there is no room, those of the sessions used longest ago first. */
  const spare = (openIds) => (limitGb() > 0 ? db.unpinnedKept() : []).filter(({ sessionId: id }) => kept.get(id)?.bytes > 0 && !isOpen(id) && !openIds.has(id))
    .map((row) => ({ id: row.sessionId, folder: row.folder, bytes: kept.get(row.sessionId).bytes, usedMs: timeOf(row) }))
    .sort((a, b) => a.usedMs - b.usedMs);

  /** After a run without the right to delete: a window says that it comes, or there was no need, and it is had from now on. */
  function announce(openIds) {
    const may = spare(openIds);
    // As copyWithRoom() in session-copies.js: a copy takes the place of older ones only, a pinned one of any.
    const takesOne = (id) => !!db.getMeta(id)?.starred || timeOf(db.getCachedSession(id) || {}) > (may.find((one) => one.id !== id)?.usedMs ?? Infinity);
    if (!may.length || !(isOver() || [...without].some(([id, why]) => why === 'full' && wanted.has(id) && takesOne(id)))) { mayDelete = true; setTold(); return; }
    if (!isAnnounced) news.ended({ count: 0, bytes: 0, isComing: true, limitGb: limitGb() });
    isAnnounced = true;
  }
  function takeNote() {
    const note = news.take();
    if (note?.isComing) setTold();
    return note;
  }

  const rowOf = (row) => Object.fromEntries(ROW.map((key) => [key, row[key] ?? null]));

  /** One use of the worker after the other. */
  function inTurn(work) {
    const mine = (working || Promise.resolve()).then(work);
    const ended = mine.catch(() => {}).then(() => { if (working === ended) working = null; });
    working = ended;
    return mine;
  }

  function jobsFor(ids) {
    const copies = [], drops = [];
    for (const id of ids === 'all' ? new Set([...wanted, ...kept.keys()]) : ids) {
      const row = isId(id) && db.getCachedSession(id), has = kept.get(id);
      if (!row) continue; // gone, or never written: what there is stays
      // Only where the user took the pin or the choice away: a database that was repaired can have lost it.
      if (!wanted.has(id)) { if (has && db.getMeta(id)) drops.push({ does: 'drop', id, folder: row.folder, bytes: has.bytes }); }
      else if (limitGb() > 0) copies.push({ does: 'copy', id, folder: row.folder, stamp: has?.folder === row.folder ? has.stamp : null, bytes: has?.bytes || 0, about: rowOf(row), at: row.fileMtime || '', pinned: !!db.getMeta(id)?.starred, usedMs: timeOf(row) });
    }
    // The pinned ones first, the oldest of them before the others: Claude Code deletes it first. Of the rest the
    // newest first: where there is no room for all, none is copied that would have to go for the next.
    const byAge = (a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0);
    return [...drops, ...copies.filter((one) => one.pinned).sort(byAge), ...copies.filter((one) => !one.pinned).sort((a, b) => b.usedMs - a.usedMs || byAge(a, b))];
  }

  function took(answer) {
    if (closed) return;
    // The database can be closed by now: then the next start does it again.
    try { note(answer); } catch (err) { log.warn(`[keep] session=${answer.id} not noted: ${err.message}`); }
  }

  function note(answer) {
    const { id, state } = answer;
    if (state === 'stray') { strays.set(id, answer.bytes); return; }
    if (state === 'held') { log.warn(`[keep] session=${id} not deleted for the limit: ${withoutFolders(answer.error)}`); return; }
    if ((state === 'missing' || state === 'size') && kept.has(id)) {
      // Without its stamp it is made again while the session is there.
      const one = { ...kept.get(id), stamp: '', bytes: answer.bytes || 0 };
      db.putKept(one);
      kept.set(id, one);
      if (state === 'size') return;
    }
    if (state === 'found') {
      const one = { sessionId: id, folder: answer.about.folder, stamp: '', bytes: answer.bytes, copiedAt: answer.copiedAt, row: JSON.stringify({ ...rowOf(answer.about), sessionId: id }) };
      db.putKept(one);
      kept.set(id, one);
      log.info(`[keep] session=${id} a copy the database did not know`);
      return;
    }
    if (state === 'dropped' || state === 'evicted') { kept.delete(id); db.deleteKept(id); }
    if (state === 'evicted') { evicted.add(id); without.set(id, 'full'); return; }
    if (state === 'copied') {
      const row = db.getCachedSession(id) || JSON.parse(kept.get(id)?.row || 'null');
      if (!row) return; // left the list meanwhile: the next start copies it again if it is wanted
      const one = {
        sessionId: id, folder: row.folder, stamp: answer.stamp, bytes: answer.bytes, copiedAt: now(),
        row: JSON.stringify(rowOf(row)),
      };
      db.putKept(one);
      kept.set(id, one);
      strays.delete(id);
      evicted.delete(id);
    }
    if (state === 'full' || state === 'missing') without.set(id, state);
    else if (state === 'other') without.set(id, 'Claude Code has another or a shorter conversation under this id now, and the copy of the earlier one stays');
    else if (state === 'failed') { without.set(id, answer.error); log.warn(`[keep] session=${id} ${withoutFolders(answer.error)}`); }
    else without.delete(id);
  }

  /** ids: those to look at, or 'all'. sweep: also when there is nothing to copy. */
  function look(ids, { sweep = false } = {}) {
    if (closed) return Promise.resolve();
    sweeping ||= sweep;
    if (again) { again = again === 'all' || ids === 'all' ? 'all' : new Set([...again, ...ids]); return working; }
    again = ids === 'all' ? 'all' : new Set(ids);
    return inTurn(async () => {
      // With those that went without a copy: there can be room now, or the disk is there again.
      const jobs = jobsFor(again === 'all' ? again : new Set([...again, ...[...without.keys()].filter((id) => !evicted.has(id))]));
      const swept = sweeping;
      again = null;
      sweeping = false;
      if (closed) return;
      if (!jobs.length && !isOver() && !swept) { if (!mayDelete) announce(new Set()); return; }
      const from = now(), states = {}, open = new Set(jobs.map(({ id }) => id));
      const gone = { count: 0, bytes: 0 };
      let failed = false; // something could not be deleted, now or in a while
      let error = 'the copying ended early';
      let openIds = new Set();
      try {
        openIds = await openAnywhere();
        await send(jobs, (answer) => {
          if (answer.state === 'evicted') { gone.count++; gone.bytes += answer.bytes; }
          else if (answer.state !== 'held') open.delete(answer.id);
          if (answer.state === 'held' || answer.state === 'failed' || answer.left) failed = true;
          took(answer);
          states[answer.state] = (states[answer.state] || 0) + 1;
        }, { spare: mayDelete ? spare(openIds) : [] });
      } catch (err) {
        error = err.message;
        failed = true;
        throw err;
      } finally {
        for (const id of open) took({ id, state: 'failed', error });
        if (!closed) {
          retry.ended(failed);
          if (!mayDelete && !failed) announce(openIds);
          stuck = mayDelete && !failed && limitGb() > 0 && (isOver() || [...without].some(([id, why]) => why === 'full' && wanted.has(id) && db.getMeta(id)?.starred));
          news.ended({ ...gone, stuck, limitGb: limitGb() });
        }
      }
      const said = Object.entries(states).filter(([state]) => state !== 'same').map(([state, n]) => `${state}=${n}`);
      if (said.length) log.info(`[keep] ${said.join(' ')} after ${now() - from} ms`);
      if (states.copied || states.dropped) changed();
    }).catch((err) => { log.error('[keep] the copies could not be made:', err); });
  }

  /** The start of the app, or the list is there for the first time. */
  async function start() {
    if (closed) return;
    // Copies that only the disk knows: the app ended before one was noted, or the database is one from before.
    if (kept.size || await fsp.stat(dir).catch(() => null)) {
      const size = kept.size;
      strays.clear();
      await inTurn(() => (closed ? null : send([], took, { known: Object.fromEntries([...kept].map(([id, one]) => [id, one.bytes])) }))).catch((err) => log.error('[keep] the copies could not be looked at:', err));
      if (kept.size !== size) changed();
    }
    await look('all');
  }

  // --- After a change ---

  /** When a changed one is copied. A clock that was set back must not put that off: what is ahead of it was now. */
  function dueAt(change) {
    change.firstMs = Math.min(change.firstMs, now());
    change.lastMs = Math.min(change.lastMs, now());
    return Math.min(change.lastMs + QUIET_MS, change.firstMs + LONGEST_MS);
  }

  function arm() {
    if (timer || closed || !changes.size) return;
    const dueMs = Math.min(...[...changes.values()].map(dueAt));
    timer = setTimer(() => {
      timer = null;
      const due = [...changes].filter(([, change]) => now() >= dueAt(change)).map(([id]) => id);
      for (const id of due) changes.delete(id);
      if (due.length) look(due);
      arm();
    }, Math.max(1000, dueMs - now()));
    timer.unref?.();
  }

  /** filename: of a change in the projects folder, "<folder>/<id>.jsonl" or something under "<folder>/<id>/". */
  function noteTranscript(filename) {
    const id = String(filename || '').split(/[\\/]/)[1]?.replace(/\.jsonl$/, '');
    if (!wanted.has(id)) return;
    changes.set(id, { firstMs: changes.get(id)?.firstMs ?? now(), lastMs: now() });
    arm();
  }

  /** A pin or a choice was changed. */
  function choiceChanged(id) {
    wanted = new Set(db.keepIds());
    return look([id]);
  }

  // --- What the page asks ---

  async function info(id) {
    if (!isId(id)) return null;
    const row = db.getCachedSession(id), has = kept.get(id);
    // Its row can outlive the copy: one that is not there and had no room since is none.
    const isNone = without.get(id) === 'full' && has?.bytes === 0;
    const answer = { deletes: '', copiedAt: (!isNone && has?.copiedAt) || null, onlyCopy: !row && !!has, why: wanted.has(id) || without.get(id) === 'missing' ? without.get(id) || (limitGb() > 0 ? '' : 'off') : '' };
    if (!row) return answer;
    try {
      const { mtimeMs } = await fsp.stat(path.join(projectsDir, row.folder, `${id}.jsonl`));
      const { days, paused } = await retention({ claudeDir, projectPath: row.projectPath });
      if (!paused) answer.deletes = whenText(deletesAt(mtimeMs, days) - now(), days);
    } catch (err) {
      if (err.code !== 'ENOENT') log.info(`[keep] ${withoutFolders(err.message)}`);
    }
    return answer;
  }

  async function overview() {
    const { days, from, file, paused } = await retention({ claudeDir });
    const whys = [...without].filter(([id, why]) => wanted.has(id) || why === 'missing').map(([, why]) => why);
    return { days, from, file, paused, count: kept.size, bytes: usedBytes(), stuck, full: whys.filter((why) => why === 'full').length, failed: whys.filter((why) => why !== 'full').length };
  }

  function choose(id, on) {
    if (!isId(id)) return { ok: false, error: 'This is no session.' };
    db.setKeepCopy(id, !!on);
    changed();
    choiceChanged(id);
    return { ok: true };
  }

  /** One job for one session whose original is gone. */
  async function forGone(id, does, more = {}) {
    if (!isGone(id)) return { state: 'there' };
    const { folder, bytes } = kept.get(id);
    let answer = { state: 'failed', error: 'The reading stopped by itself. Try it again.' };
    await inTurn(() => send([{ does, id, folder, bytes, ...more }], (one) => { answer = one; }));
    if (answer.state === 'failed') throw new Error(answer.error);
    return answer;
  }

  async function putBack(id) {
    const { state } = await forGone(id, 'putBack');
    if (state === 'there') return { ok: false, error: 'Claude Code has a session with this id again, and nothing is written over it.' };
    log.info(`[keep] session=${id} put back`);
    indexed(kept.get(id).folder, id);
    changed();
    return { ok: true };
  }

  async function deleteCopy(id) {
    // Its session can have been deleted while the first copy of it was made: nobody has noted that one.
    const isUnknown = () => isId(id) && !kept.has(id) && !db.getCachedFolder(id);
    if (working && isUnknown()) {
      await working;
      if (isUnknown()) {
        await inTurn(() => send([{ does: 'drop', id, sure: true }], () => {}));
        return { ok: true };
      }
    }
    const { state } = await forGone(id, 'drop', { sure: true });
    if (state !== 'dropped') return { ok: false, error: 'Claude Code has this session again.' };
    kept.delete(id);
    db.deleteKept(id);
    db.setKeepCopy(id, false);
    wanted = new Set(db.keepIds());
    changed();
    return { ok: true };
  }

  /** Its transcript is in the bin, so whatever is here of it goes, also while the list does not know that yet. */
  async function sessionDeleted(id) {
    if (!isId(id)) return;
    if (!working && !kept.has(id) && !await fsp.stat(path.join(dir, id)).catch(() => null)) return;
    let answer = { state: 'failed', error: 'The deleting stopped by itself.' };
    await inTurn(() => send([{ does: 'drop', id, sure: true }], (one) => { answer = one; }));
    if (answer.state === 'failed') throw new Error(answer.error);
    if (answer.left && !closed) retry.ended(true);
    kept.delete(id);
    strays.delete(id);
    without.delete(id);
    db.deleteKept(id);
    if (db.getMeta(id)) db.setKeepCopy(id, false);
    wanted = new Set(db.keepIds());
    changed();
  }

  function registerIpc(ipcMain) {
    const safely = (fn) => async (_event, ...args) => {
      try { return await fn(...args); } catch (err) {
        log.error('[keep]', err);
        return { ok: false, error: err.message };
      }
    };
    ipcMain.handle('session-keep-info', safely(info));
    ipcMain.handle('session-keep-overview', safely(overview));
    ipcMain.handle('take-kept-copies-note', () => takeNote());
    ipcMain.handle('set-keep-copy', safely(choose));
    ipcMain.handle('put-session-back', safely(putBack));
    ipcMain.handle('delete-session-copy', safely(deleteCopy));
  }

  return {
    registerIpc, noteTranscript, choiceChanged, info, overview, choose, putBack, deleteCopy, sessionDeleted,
    start, takeNote,
    /** When what goes on now has ended. */
    settled: () => Promise.resolve(working),
    settingsSaved(patch) {
      if (!('keepCopiesGb' in patch)) return;
      mayDelete = true; // the settings ask before a limit deletes any
      setTold();
      look('all');
    },
    /** The rows of the sessions of which only the copy is left. */
    goneRows: () => [...kept.keys()].filter(isGone).map((id) => ({ ...JSON.parse(kept.get(id).row), onlyCopy: true })),
    /** Where its transcript is, without ".jsonl", or null: beside it is the folder of its agents. */
    placeOf: (id) => (kept.has(id) ? path.join(dir, id, id) : null),
    /** Nothing is written after this. A copy that is being made is made again. */
    close() { closed = true; clearTimer(timer); retry.stop(); },
  };
}

module.exports = { createKeepTable, createSessionKeep, whenText, QUIET_MS, LONGEST_MS };
