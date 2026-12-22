'use strict';
// Ties the runs of the scheduled tasks (schedule-runs.js) to the app: the sessions,
// the windows, the transcripts and the calls of the pages.

const path = require('path');
const { createScheduleRuns } = require('./schedule-runs');
const { readRunEnd } = require('./schedule-run-end');
const { encodeProjectPath } = require('./encode-project-path');

const UUID = /^[\da-f-]{36}$/i;

/**
 * guarded(fn): an ipcMain handler that answers { error } when fn throws.
 * mustAnswer(path): throws when the share of a folder does not answer (folder-access.js).
 */
function wireScheduleRuns({ ipcMain, registry, db, projects, sessions, idOf, projectsDir, guarded, mustAnswer, report, log, ...timers }) {
  const core = createScheduleRuns({
    db, sessions, idOf, log, ...timers,
    pausedReason: (schedule) => projects.schedulePausedReason(schedule),
    cliRests: (session) => session._cli?.status === 'idle',
    readEnd: (id, projectPath) => {
      if (!UUID.test(id || '')) return { state: 'none', reply: '' };
      const folder = db.getCachedFolder(id) || (projectPath && encodeProjectPath(projectPath));
      return folder ? readRunEnd(path.join(projectsDir, folder, `${id}.jsonl`)) : { state: 'none', reply: '' };
    },
    // The page decides, as for the first notification: muted, on screen, switched off (public/session-alerts.js).
    remind: (id) => {
      const win = registry.ownerWindow(id) || registry.allWindows()[0];
      const asked = [...(sessions.get(id)?._asked || [])].at(-1);
      if (win) registry.sendTo(win.id, 'unshown-session-asks', id, asked || '');
    },
    onNoAnswer: (scheduleId, reason) => report?.(`${db.getSchedule(scheduleId)?.name || scheduleId}: ${reason}`),
    onChange: () => registry.broadcast('schedule-runs-changed'),
  });

  // A page shows what became of the runs. The runs do not stop for a fault in it.
  const runs = Object.fromEntries(Object.entries(core).map(([name, fn]) => [name, (...args) => {
    try {
      const result = fn(...args);
      if (typeof result?.catch === 'function') result.catch((err) => log.error(`[schedule] ${name}`, err));
      return result;
    } catch (err) {
      log.error(`[schedule] ${name}`, err);
      return name === 'begin' ? { id: null } : name === 'claim' ? null : undefined;
    }
  }]));

  /** What a window needs to start the session of a schedule, and the run it belongs to; or { error }. */
  runs.launch = (scheduleId, how) => {
    const run = runs.begin(scheduleId, how);
    if (run.error) return run;
    const launch = projects.resolveScheduleLaunch(scheduleId);
    if (launch.error) runs.notStarted(run.id, launch.error);
    return { ...launch, runId: run.id };
  };

  ipcMain.handle('list-schedule-runs', guarded(() => core.list()));
  ipcMain.handle('start-schedule-run', guarded(async (scheduleId, makesUp) => {
    if (!db.getSchedule(scheduleId)) return { error: 'This scheduled task is not there any more. It may have been deleted in another window.' };
    await mustAnswer(projects.scheduleFolder(scheduleId));
    return runs.launch(scheduleId, { makesUp: typeof makesUp === 'string' ? makesUp : null });
  }));
  return runs;
}

module.exports = { wireScheduleRuns };
