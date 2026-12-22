// new-session-key.js: Ctrl+Shift+T starts a session where the one in view belongs:
// in its project and track, else in its folder, with the usual settings and
// without a question. In the page of a project it starts one there.
//
// Depends on globals: viewOnScreen (view-history.js), sessionMap, openSessions (app.js),
// findTreeProject, projectForSession, launchTargetFor (projects-view.js), WORKTREE_PATH (worktree-groups.js),
// launchInView (switcher-actions.js), openFirstSession (dialogs.js), showQuickSwitchNote (quick-switcher.js)

/** What to start and with which CLI, or null: nothing in view belongs to a folder. */
function newSessionTarget() {
  const view = viewOnScreen();
  if (view?.kind === 'project') return { target: launchTargetFor(findTreeProject(view.id)), runtime: 'claude' };
  const session = view?.sessionId && (sessionMap.get(view.sessionId) || openSessions.get(view.sessionId)?.session);
  if (!session) return null;
  const project = projectForSession(session)?.project;
  if (project) {
    const track = (project.tracks || []).find((t) => t.id === session.trackId) || null;
    return { target: launchTargetFor(project, track), runtime: track?.cli || 'claude' };
  }
  // A worktree that Claude has made is that one session's. Its project is the folder it came from.
  let { projectPath } = session;
  for (let at; (at = WORKTREE_PATH.exec(projectPath));) projectPath = at[1];
  return projectPath ? { target: { projectPath }, runtime: null } : null;
}

function startSessionHere() {
  const found = newSessionTarget();
  if (!found) { showQuickSwitchNote('No session in view to start one next to'); return null; }
  return launchInView(() => openFirstSession(found.target, { runtime: found.runtime }));
}
