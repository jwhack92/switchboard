'use strict';
// The runs of the scheduled tasks: one row for each start, and one for each time
// the app or the computer was off. db.js opens the database and hands it over.
//
//   state     'starting', 'working', 'waiting', 'finished', 'stopped', 'failed'
//             (did not start) or 'missed'
//   at        when it started, or when it should have; the last time, with times > 1
//   times     how many starts one row stands for: missed ones of one absence, or
//             the same reason not to start again and again
//   skipped   starts that were left out because this run still worked
//   madeUpBy  the run that made up for this missed one
//
// They are not in the backups: they say what happened, and nothing depends on them.

const KEEP_RUNS = 20;
const OPEN = "('working', 'waiting')";

function scheduleRunsStore(db, { ensureColumns, requireShape }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schedule_runs (
      id TEXT PRIMARY KEY,
      scheduleId TEXT NOT NULL,
      at INTEGER NOT NULL,
      state TEXT NOT NULL,
      sessionId TEXT,
      projectPath TEXT,
      reason TEXT,
      reply TEXT,
      endedAt INTEGER,
      times INTEGER NOT NULL DEFAULT 1,
      firstAt INTEGER,
      skipped INTEGER NOT NULL DEFAULT 0,
      madeUpBy TEXT
    );
    CREATE TABLE IF NOT EXISTS schedule_watch (id INTEGER PRIMARY KEY, until INTEGER NOT NULL);
  `);
  ensureColumns('schedule_runs', [
    'sessionId TEXT', 'projectPath TEXT', 'reason TEXT', 'reply TEXT', 'endedAt INTEGER',
    'times INTEGER NOT NULL DEFAULT 1', 'firstAt INTEGER', 'skipped INTEGER NOT NULL DEFAULT 0', 'madeUpBy TEXT',
  ]);
  requireShape('schedule_runs', { columns: ['id', 'scheduleId', 'at', 'state'], primaryKey: ['id'] });
  requireShape('schedule_watch', { columns: ['id', 'until'], primaryKey: ['id'] });
  db.exec('CREATE INDEX IF NOT EXISTS idx_schedule_runs ON schedule_runs(scheduleId, at)');

  const COLUMNS = ['id', 'scheduleId', 'at', 'state', 'sessionId', 'projectPath', 'reason', 'reply', 'endedAt', 'times', 'firstAt', 'skipped', 'madeUpBy'];
  const NEWEST = 'ORDER BY at DESC, rowid DESC';
  const stmts = {
    put: db.prepare(`
      INSERT INTO schedule_runs (${COLUMNS.join(', ')}) VALUES (${COLUMNS.map((c) => `@${c}`).join(', ')})
      ON CONFLICT(id) DO UPDATE SET ${COLUMNS.slice(1).map((c) => `${c} = excluded.${c}`).join(', ')}
    `),
    get: db.prepare('SELECT * FROM schedule_runs WHERE id = ?'),
    of: db.prepare(`SELECT * FROM schedule_runs WHERE scheduleId = ? ${NEWEST} LIMIT ${KEEP_RUNS}`),
    all: db.prepare(`SELECT * FROM schedule_runs ${NEWEST}`),
    unended: db.prepare("SELECT * FROM schedule_runs WHERE state IN ('starting', 'working', 'waiting')"),
    remove: db.prepare('DELETE FROM schedule_runs WHERE id = ?'),
    // A run that goes on is kept however many came after it.
    prune: db.prepare(`
      DELETE FROM schedule_runs WHERE scheduleId = @id AND state NOT IN ('starting', 'working', 'waiting')
        AND id NOT IN (SELECT id FROM schedule_runs WHERE scheduleId = @id ${NEWEST} LIMIT ${KEEP_RUNS})
    `),
    removeOrphans: db.prepare('DELETE FROM schedule_runs WHERE scheduleId NOT IN (SELECT id FROM schedules)'),
    rekey: db.prepare(`UPDATE schedule_runs SET sessionId = ? WHERE sessionId = ? AND state IN ${OPEN}`),
    until: db.prepare('SELECT until FROM schedule_watch WHERE id = 1').pluck(),
    setUntil: db.prepare('INSERT INTO schedule_watch (id, until) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET until = excluded.until'),
  };
  const EMPTY = Object.fromEntries(COLUMNS.map((c) => [c, null]));

  return {
    /** Writes a run, new or not. Only the newest KEEP_RUNS of its schedule stay. */
    putScheduleRun: db.transaction((run) => {
      stmts.put.run({ ...EMPTY, times: 1, skipped: 0, ...run });
      stmts.prune.run({ id: run.scheduleId });
    }),
    getScheduleRun: (id) => stmts.get.get(id) || null,
    /** Newest first. */
    listRunsOfSchedule: (scheduleId) => stmts.of.all(scheduleId),
    listScheduleRuns: () => stmts.all.all(),
    unendedScheduleRuns: () => stmts.unended.all(),
    removeScheduleRun: (id) => { stmts.remove.run(id); },
    /** Those of schedules that were deleted, alone or with their project. */
    removeOrphanScheduleRuns: () => { stmts.removeOrphans.run(); },
    /** Only a run that goes on follows its session: one that has ended keeps the conversation it was. */
    rekeyScheduleRuns: (fromId, toId) => { stmts.rekey.run(toId, fromId); },
    /** Until when the times of the schedules were looked at, in ms, or null. */
    schedulesWatchedUntil: () => stmts.until.get() ?? null,
    setSchedulesWatchedUntil: (ms) => { stmts.setUntil.run(ms); },
  };
}

module.exports = { scheduleRunsStore, KEEP_RUNS };
