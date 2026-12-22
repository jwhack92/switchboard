// archive-undo.js: the question before an archive stops one running session, and
// the "Archived ..., Undo" line after any archive (sidebar.js, projects-view.js).
//
// Depends on globals: sessionBusyState, sessionMap, openSession, loadProjects
// (app.js), cleanDisplayName (utils.js), showStatusNote (status-note.js)

const ARCHIVE_UNDO_MS = 6000;

/** After a session that was to be archived did not stop. */
const ARCHIVE_NEXT = 'Look at its terminal, press Stop, and archive it when it has ended. If it does not end, stop its program under Processes in the status bar.';

function archivedName(session) {
  const title = typeof SessionChains === 'undefined' ? session.name || session.aiTitle || session.summary : SessionChains.titleOf(session);
  return cleanDisplayName(title) || 'New session';
}

function archiveRunningQuestion(session) {
  const working = sessionBusyState.get(session.sessionId) === true;
  return `Archive “${archivedName(session)}”?\n\nIt is running and will be stopped first.`
    + (working ? ' It is working right now, and what it is doing ends unfinished.' : '');
}

/**
 * Says what was archived, with Undo.
 *   stopped   the ones of them that were stopped for it
 *   shown     the one that was on screen when it was stopped, or null: Undo
 *             opens it again. The turn it was in is not brought back.
 */
function noteArchived(sessions, { stopped = [], shown = null } = {}) {
  if (!sessions.length) return;
  const one = sessions.length === 1;
  const what = one ? `Archived “${archivedName(sessions[0])}”` : `Archived ${sessions.length} sessions`;
  const how = !stopped.length ? '' : one ? ' and stopped it' : `, ${stopped.length} of them stopped`;
  showStatusNote({
    key: 'archived',
    text: what + how,
    ms: ARCHIVE_UNDO_MS,
    action: { label: 'Undo', run: () => undoArchive(sessions, shown) },
  });
}

async function undoArchive(sessions, shown) {
  for (const { sessionId } of sessions) {
    try {
      await window.api.archiveSession(sessionId, 0);
      const row = sessionMap.get(sessionId);
      if (row) row.archived = 0;
    } catch (err) {
      console.error('[archive] not unarchived:', sessionId, err);
    }
  }
  loadProjects();
  // Not one whose row is gone: a session with no transcript leaves the lists when it is stopped.
  const row = shown && sessionMap.get(shown.sessionId);
  if (row) await openSession(row);
}
