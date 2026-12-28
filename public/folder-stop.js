// folder-stop.js: "Stop all sessions…" in the menu of a folder in the Sessions list. The
// question is the one of a project (projects-view.js): it names what runs, and which of it works.
//
//   FolderStop.item(folder)   the entry of the menu, or null where nothing runs
//
// Like "Archive all sessions…" beside it, it is for the folder itself: a worktree has a menu of
// its own. The question says how many go on there, for they stand under the folder in the list.
//
// Reads when called: cachedAllProjects, sessionBusyState, loadProjects (app.js), stateForId
// (signals-client.js), isSessionRunning (sidebar.js), confirmStopWork, stopRunningWork
// (projects-view.js), shortProjectPath (utils.js), repositoryOf, samePathKey, WORKTREE_PATH
// (worktree-groups.js), SidebarMenu (sidebar-menu.js).
(function () {
  'use strict';

  /** sessionBusyState knows only the sessions of this window, the state of the row those of every one, and agents that go on after a turn. */
  const isWorking = ({ sessionId }) => sessionBusyState.get(sessionId) === true || ['running', 'long'].includes(stateForId(sessionId).state);

  const ownOf = (folder) => cachedAllProjects.find((project) => project.projectPath === folder);
  const treesOf = (folder) => {
    const key = samePathKey(folder);
    return cachedAllProjects.filter(({ projectPath }) => WORKTREE_PATH.test(projectPath) && samePathKey(projectPath) !== key && samePathKey(repositoryOf(projectPath)) === key);
  };

  /** Also those that a filter of the list leaves out. Of a repository that has a header on top only for its worktrees, those in them. */
  function runningIn(folder) {
    const own = ownOf(folder);
    const all = own ? own.sessions : treesOf(folder).flatMap((project) => project.sessions);
    const sessions = all.filter((session) => isSessionRunning(session.sessionId));
    return { sessions, tasks: [], busy: sessions.filter(isWorking) };
  }

  /** What the question says of the sessions in the worktrees of the folder, or ''. */
  function inWorktrees(folder) {
    if (!ownOf(folder)) return '';
    const count = treesOf(folder).reduce((sum, { projectPath }) => sum + runningIn(projectPath).sessions.length, 0);
    return count ? `${count} more ${count === 1 ? 'runs' : 'run'} in its worktrees and ${count === 1 ? 'goes' : 'go'} on.` : '';
  }

  async function stopAll(folder) {
    const running = runningIn(folder);
    if (!running.sessions.length || !await confirmStopWork({ name: shortProjectPath(folder) }, running, { goesOn: inWorktrees(folder) })) return;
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
