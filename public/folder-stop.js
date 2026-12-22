// folder-stop.js: "Stop all sessions…" in the menu of a folder in the Sessions list. The
// question is the one of a project (projects-view.js): it names what runs, and which of it works.
//
//   FolderStop.item(folder)   the entry of the menu, or null where nothing runs
//
// Like "Archive all sessions…" beside it, it is for the folder itself: a worktree has a menu of
// its own.
//
// Reads when called: cachedAllProjects, sessionBusyState, loadProjects (app.js), isSessionRunning
// (sidebar.js), confirmStopWork, stopRunningWork (projects-view.js), shortProjectPath (utils.js),
// SidebarMenu (sidebar-menu.js).
(function () {
  'use strict';

  /** Also those that a filter of the list leaves out. */
  function runningIn(folder) {
    const all = cachedAllProjects.find((project) => project.projectPath === folder)?.sessions || [];
    const sessions = all.filter((session) => isSessionRunning(session.sessionId));
    return { sessions, tasks: [], busy: sessions.filter((session) => sessionBusyState.get(session.sessionId) === true) };
  }

  async function stopAll(folder) {
    const running = runningIn(folder);
    if (!running.sessions.length || !await confirmStopWork({ name: shortProjectPath(folder) }, running)) return;
    // Those that were named. One that has ended meanwhile is no fault.
    await stopRunningWork(running);
    loadProjects();
  }

  function item(folder) {
    const { sessions, busy } = runningIn(folder);
    if (!sessions.length) return null;
    return { label: 'Stop all sessions…', icon: SidebarMenu.STOP_ICON, hint: `${sessions.length} running${busy.length ? `, ${busy.length} working` : ''}`, onClick: () => stopAll(folder) };
  }

  window.FolderStop = { item };
})();
