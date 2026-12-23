// change-undo.js: the line in the status bar, with Undo, after a name, a todo, the labels, the
// project or the place of something was changed: what stood there before is nowhere else.
//
// Depends on globals: showStatusNote (status-note.js), sayFailure (failure-note.js), alertDialog (dialogs.js),
// archivedName (archive-undo.js), sessionMap, loadProjects, refreshSidebar (app.js),
// saveSessionName (sidebar.js), cachedProjectTreeAll

const CHANGED_UNDO_MS = 10000;

/**
 * Says what was changed. No key: a second change must not take Undo from the first.
 *   back    puts it back: a promise of nothing, or of { error }
 *   still   whether it is as it was changed to: after a later change this Undo would take that one away
 */
function noteChanged(text, back, still) {
  const run = async () => {
    let result;
    try { result = await back(); } catch (err) { result = { error: err.message }; }
    await loadProjects();
    if (!result?.error) return;
    await alertDialog(result.error, { title: 'Not undone' });
    noteChanged(text, back, still);
  };
  showStatusNote({ text, ms: CHANGED_UNDO_MS, action: { label: 'Undo', run, still } });
}

/** The record as it is now: a session can have another id since, and a list that is read anew has new ones. */
const recordNow = (session) => sessionMap.get(session.sessionId) || session;

/** had: the name the user had given it, or null for the automatic one. */
function noteRenamed(session, had) {
  const before = archivedName({ ...session, name: had });
  const given = session.name || null;
  noteChanged(`Renamed “${before}” to “${archivedName(session)}”`, async () => {
    const now = recordNow(session);
    await window.api.renameSession(now.sessionId, had);
    now.name = had;
    globalThis.syncTerminalHeaderName?.();
    refreshSidebar();
  }, () => (recordNow(session).name || null) === given);
}

/** was: { projectId, trackId } before; to: the project and track in words, or '' for none. */
function noteSessionMoved(session, was, to) {
  const { projectId, trackId } = session;
  const isThere = (now) => (now.projectId || null) === projectId && (now.trackId || null) === trackId;
  const name = archivedName(session);
  noteChanged(to ? `Moved “${name}” to ${to}` : `Removed “${name}” from its project`, async () => {
    const now = recordNow(session);
    const result = await window.api.setSessionAssignment(now.sessionId, was.projectId, was.trackId);
    if (!result?.error) Object.assign(now, was);
    return result;
  }, () => isThere(recordNow(session)));
}

/** Only when one was taken off: one too many is taken off where it was added. */
function noteLabels(session, before, after) {
  if (before.every((label) => after.includes(label))) return;
  const same = (labels) => JSON.stringify(labels || []) === JSON.stringify(after);
  noteChanged(`Changed the labels of “${archivedName(session)}”`,
    () => window.api.setSessionLabels(recordNow(session).sessionId, before, after), () => same(recordNow(session).labels));
}
