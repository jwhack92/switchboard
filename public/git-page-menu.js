// git-page-menu.js: what the three views of the Git tab have in common behind their "⋯",
// and F5, which reads the view on screen again.
//
//   GitPageMenu.button(label, title, items)   the "⋯" of a view; items() is asked at each click
//   GitPageMenu.refresh(run)                  the entry "Refresh"
//   GitPageMenu.fetch(state)                  the entry "Fetch", or null where there is nothing to fetch
//        state: { canFetch, isUnknown, since, isBusy, run, later }, as BranchBehind says it (branch-behind.js)
//   GitPageMenu.actions()                     the same for the quick switcher (switcher-actions.js)
//
// Depends on globals, at a click or a key: makeEl (utils.js), showContextMenu, selectedProject,
// projectTab (projects-view.js), projectGitView, readGitChangesAgain (project-git-view.js),
// refreshProjectHistory (git-graph-panel.js), GitWorktrees (git-worktrees-view.js),
// BranchBehind (branch-behind.js), rememberFocus (press-keys.js), isDialogOpen (dialogs.js).

(function (root) {
  const refresh = (run) => ({ label: 'Refresh', hint: 'F5', onClick: run });

  const canFetch = (state) => !!state && (state.canFetch || state.isUnknown);
  // Also before Git has said whether there is an origin: fetching says so itself when there is none.
  const fetch = (state) => (canFetch(state) ? {
    label: state.isBusy ? 'Stop fetching' : 'Fetch',
    hint: state.isBusy ? '' : state.since,
    title: state.isBusy ? '' : 'Ask origin what is new. No file and no branch of yours changes',
    onClick: state.run,
    ...(state.later && { onRow: (write) => state.later.then((now) => {
      if (now) write(now.canFetch ? { hint: now.isBusy ? '' : now.since } : { disabled: true, title: 'This repository has no remote “origin”' });
    }) }),
  } : null);

  function button(label, title, items) {
    const dots = makeEl('button', 'gp-more', '⋯');
    dots.type = 'button';
    dots.title = title;
    dots.setAttribute('aria-label', label);
    dots.setAttribute('aria-haspopup', 'menu');
    dots.onclick = () => showContextMenu(items().filter(Boolean), { anchor: dots });
    return dots;
  }

  /** The view of the Git tab that can be seen, or null: { name, project }. */
  function onScreen() {
    const project = gitPageView()?.getClientRects().length ? gitPageProject() : null;
    return project ? { name: projectGitView(project), project } : null;
  }

  function readAgain({ name, project }) {
    if (root.ChangesPage?.isOpen()) root.ChangesPage.refresh(); // that folder, and the list
    else if (name === 'history') refreshProjectHistory();
    else if (name === 'worktrees') GitWorktrees.changed();
    else readGitChangesAgain(project, rememberFocus(gitPageView()));
  }

  function actions() {
    const view = onScreen();
    if (!view) return [];
    const state = view.name === 'worktrees' ? GitWorktrees.fetchState() : view.name === 'changes' ? root.BranchBehind?.fetchState() : null;
    const list = [{ id: 'git-refresh', name: root.ChangesPage?.isOpen() ? 'Refresh the changes' : 'Refresh the Git tab', also: 'read again reload changes history worktrees', shortcut: 'F5', run: () => readAgain(view) }];
    if (canFetch(state)) list.push({ id: 'git-fetch', name: state.isBusy ? 'Stop fetching' : 'Fetch from origin', also: 'git update remote pull', run: state.run });
    if (view.name === 'worktrees' && GitWorktrees.canCleanUp()) list.push({ id: 'git-clean-up', name: 'Clean up worktrees…', also: 'remove merged old', run: GitWorktrees.cleanUp });
    return list;
  }

  const api = { button, refresh, fetch, actions };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GitPageMenu = api;
  if (typeof document === 'undefined') return;

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'F5' || e.defaultPrevented || e.repeat || e.ctrlKey || e.shiftKey || e.altKey || e.metaKey) return;
    const at = document.activeElement;
    // An editor over the page, a dialog and the list of sessions are not this page.
    if (isDialogOpen() || (at && at !== document.body && !at.closest('#project-viewer, #changes-viewer, #changes-content')) || at?.closest('.cm-editor')) return;
    const view = onScreen();
    if (!view) return;
    e.preventDefault();
    readAgain(view);
  });
})(typeof window !== 'undefined' ? window : globalThis);
