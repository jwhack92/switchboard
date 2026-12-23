// change-undo.js: the line in the status bar, with Undo, after a name, a todo, the labels, the
// project or the place of something was changed: what stood there before is nowhere else.
//
// Depends on globals: showStatusNote (status-note.js), alertDialog (dialogs.js),
// archivedName (archive-undo.js), sessionMap, loadProjects, refreshSidebar, cachedProjectTreeAll (app.js), whereName (projects-view.js)

const CHANGED_UNDO_MS = 10000;

/**
 * Says what was changed. No key: a second change must not take Undo from the first.
 *   back    puts it back: a promise of nothing, or of { error }
 *   still   whether it is as it was changed to: after a later change this Undo would take that one away.
 *           Without it, back() has to refuse by itself
 *   then    says that it was put back, as a change of its own: an Undo can be a slip too
 */
function noteChanged(text, back, still, then) {
  const run = async () => {
    let result;
    try {
      if (still) {
        await loadProjects(); // another window can have changed it a moment ago
        if (!still()) { await alertDialog('It was changed again since then, or is not there any more. It stays as it is now.', { title: 'Not undone' }); return; }
      }
      result = await back();
    } catch (err) { result = { error: err.message }; }
    await loadProjects();
    if (!result?.error) { then?.(); return; }
    await alertDialog(result.error, { title: 'Not undone' });
    noteChanged(text, back, still, then);
  };
  showStatusNote({ text, ms: CHANGED_UNDO_MS, action: { label: 'Undo', run, still } });
}

/** The record as it is now: a session can have another id since, and a list that is read anew has new ones. */
const recordNow = (session) => sessionMap.get(session.sessionId) || session;
const isListed = (session) => sessionMap.has(session.sessionId);

/** had: the name the user had given it, or null for the automatic one. */
function noteRenamed(session, had) {
  const before = archivedName({ ...session, name: had });
  const given = session.name || null;
  noteChanged(`Renamed “${before}” to “${archivedName(session)}”`, async () => {
    const now = recordNow(session);
    const result = await window.api.renameSession(now.sessionId, had, given);
    if (result?.error) return result;
    now.name = had;
    globalThis.syncTerminalHeaderName?.();
    refreshSidebar();
    return result;
  }, () => isListed(session) && (recordNow(session).name || null) === given, () => noteRenamed(recordNow(session), given));
}

/** was: { projectId, trackId } before; to: the project and track in words, or '' for none. */
function noteSessionMoved(session, was, to) {
  const [projectId, trackId] = [session.projectId || null, session.trackId || null];
  const isThere = (now) => (now.projectId || null) === projectId && (now.trackId || null) === trackId;
  const name = archivedName(session);
  noteChanged(to ? `Moved “${name}” to ${to}` : `Removed “${name}” from its project`, async () => {
    const now = recordNow(session);
    const result = await window.api.setSessionAssignment(now.sessionId, was.projectId, was.trackId);
    if (!result?.error) Object.assign(now, was);
    return result;
  }, () => isListed(session) && isThere(recordNow(session)),
  () => noteSessionMoved(recordNow(session), { projectId, trackId }, whereName(was.projectId, was.trackId)));
}

/** Only when one was taken off: one too many is taken off where it was added. */
function noteLabels(session, before, after) {
  const gone = before.filter((label) => !after.includes(label));
  if (!gone.length) return;
  noteChanged(`Changed the labels of “${archivedName(session)}”`,
    // Main takes only the difference of the two, so a label that came since stays.
    async () => {
      const result = await window.api.setSessionLabels(recordNow(session).sessionId, before, after);
      return result?.ok === false ? { error: result.error } : result;
    }, () => isListed(session) && gone.some((label) => !(recordNow(session).labels || []).includes(label)), () => noteLabels(recordNow(session), after, before));
}

const projectsNow = () => cachedProjectTreeAll?.projects || [];

function noteProjectRenamed(id, was, name) {
  noteChanged(`Renamed the project “${was}” to “${name}”`, () => window.api.updateProject(id, { name: was }),
    () => projectsNow().some((project) => project.id === id && project.name === name), () => noteProjectRenamed(id, name, was));
}

function noteTrackRenamed(id, was, name) {
  noteChanged(`Renamed the track “${was}” to “${name}”`, () => window.api.updateTrack(id, { name: was }),
    () => projectsNow().some((project) => (project.tracks || []).some((track) => track.id === id && track.name === name)), () => noteTrackRenamed(id, name, was));
}

/** A line of the plan or the todos. { line, key }: where main has it. It refuses when the line is another one by then. */
function noteLineChanged(projectId, kind, was, text, { line, key }) {
  let back = null;
  noteChanged(`Changed the line “${was}”`, async () => (back = await window.api.editPlanItem(projectId, kind, line, was, key)), undefined,
    () => noteLineChanged(projectId, kind, text, was, back));
}
