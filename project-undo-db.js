'use strict';
// Undo of what is deleted in the Projects tab, and of a scheduled task: the rows as they were before, and
// the way back for them. db.js opens the database and hands it over; projects.js
// keeps the rows, in memory only, as long as Undo can be pressed.

function projectUndoStore(db, { writing, onDisk }) {
  const rowsOf = (table, column) => db.prepare(`SELECT * FROM ${table} WHERE ${column} = ?`);
  const read = {
    project: rowsOf('projects', 'id'), folders: rowsOf('project_folders', 'projectId'), tracks: rowsOf('tracks', 'projectId'),
    schedules: rowsOf('schedules', 'projectId'), links: rowsOf('plan_links', 'projectId'), track: rowsOf('tracks', 'id'),
    projectSessions: db.prepare('SELECT sessionId, trackId FROM session_meta WHERE projectId = ?'),
    trackSessions: db.prepare('SELECT sessionId, formerTrackName, archived FROM session_meta WHERE trackId = ?'),
    schedule: rowsOf('schedules', 'id'), scheduleSessions: db.prepare('SELECT sessionId, scheduledAt FROM session_meta WHERE scheduleId = ?'),
    trackSchedules: db.prepare('SELECT id FROM schedules WHERE trackId = ?').pluck(),
  };
  // Only one that is filed nowhere else by now.
  const fileInProject = db.prepare('UPDATE session_meta SET projectId = ?, trackId = ? WHERE sessionId = ? AND projectId IS NULL');
  const fileInTrack = db.prepare('UPDATE session_meta SET trackId = @trackId, formerTrackName = @formerTrackName WHERE sessionId = @sessionId AND projectId = @projectId AND trackId IS NULL');
  const setArchived = db.prepare('UPDATE session_meta SET archived = ? WHERE sessionId = ?');
  const scheduleInTrack = db.prepare('UPDATE schedules SET trackId = ? WHERE id = ? AND projectId = ? AND trackId IS NULL');

  // Not a session that another task has started again since.
  const linkToSchedule = db.prepare('UPDATE session_meta SET scheduleId = ?, scheduledAt = ? WHERE sessionId = ? AND scheduleId IS NULL');

  const insert = (table, row) => {
    const columns = Object.keys(row);
    db.prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map((name) => `@${name}`).join(', ')})`).run(row);
  };

  return {
    projectRows: (id) => ({
      project: read.project.get(id), folders: read.folders.all(id), tracks: read.tracks.all(id),
      schedules: read.schedules.all(id), links: read.links.all(id), sessions: read.projectSessions.all(id),
    }),

    /** Throws when another project has the name or the folder of it by now. */
    putBackProject: onDisk(writing((rows) => {
      insert('projects', rows.project);
      for (const row of rows.folders) insert('project_folders', row);
      for (const row of rows.tracks) insert('tracks', row);
      for (const row of rows.schedules) insert('schedules', row);
      for (const row of rows.links) insert('plan_links', row);
      for (const { sessionId, trackId } of rows.sessions) fileInProject.run(rows.project.id, trackId, sessionId);
    })),

    trackRows: (id) => ({ track: read.track.get(id), sessions: read.trackSessions.all(id), schedules: read.trackSchedules.all(id) }),

    /** archived: whether deleting it archived its sessions as well. Answers the ids of those that are in it again. */
    putBackTrack: onDisk(writing(({ track, sessions, schedules }, { archived }) => {
      insert('tracks', track);
      const back = sessions.filter(({ sessionId, formerTrackName }) => fileInTrack.run({ trackId: track.id, projectId: track.projectId, sessionId, formerTrackName }).changes);
      if (archived) for (const row of back) setArchived.run(row.archived, row.sessionId);
      for (const id of schedules) scheduleInTrack.run(track.id, id, track.projectId);
      return back.map(({ sessionId }) => sessionId);
    })),

    /** Its last runs are not here: they are deleted when the app starts (schedule-runs.js). */
    scheduleRows: (id) => ({ schedule: read.schedule.get(id), sessions: read.scheduleSessions.all(id) }),

    /** In General when its track is gone by now. */
    putBackSchedule: onDisk(writing(({ schedule, sessions }) => {
      insert('schedules', { ...schedule, trackId: schedule.trackId && read.track.get(schedule.trackId) ? schedule.trackId : null });
      for (const { sessionId, scheduledAt } of sessions) linkToSchedule.run(schedule.id, scheduledAt, sessionId);
    })),
  };
}

module.exports = { projectUndoStore };
