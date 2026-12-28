// folder-told.js: another window has changed something in a folder (folder-told.js in
// the root says which). What this window shows of that folder is read again: the Git tab
// of a project, the tree of its Files tab, and the page "Work of this session".
//
// Several in a row are one reading. A hidden window reads once it is seen. What is not
// on screen is read when it is opened, as always.
//
// Reads when called: projectViewer, selectedProject, projectTab, isPathInside,
// filesState, renderFileTree, activeTab (projects-view.js, app.js), projectGitView,
// gitTabState, readGitChangesAgain (project-git-view.js), rememberFocus (press-keys.js),
// GitWorktrees (git-worktrees-view.js), sessionWorkOpen (work-page.js), ChangesPage (changes-page.js).

(function () {
  'use strict';

  const SOON_MS = 150;

  /** Whether a change at `place` can be seen in this folder: it is in it, or around it. */
  function concerns(place, folder, inside) {
    const plain = (name) => String(name || '').replace(/\\/g, '/').replace(/(.)\/+$/, '$1');
    const spell = /^[a-z]:|^[\\/]{2}/i.test(folder || '') ? (name) => plain(name).toLowerCase() : plain;
    const [a, b] = [spell(place), spell(folder)];
    return inside(a, b) || inside(b, a);
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { concerns };
  if (typeof window === 'undefined' || !window.api?.onFolderChangedElsewhere) return;

  let due = []; // [{ path, wide }]
  let timer = null;

  function read() {
    timer = null;
    if (document.hidden) return;
    const places = due;
    due = [];
    const isWide = places.some(({ wide }) => wide);
    const isIn = (folder) => places.some(({ path }) => concerns(path, folder, isPathInside));

    if (typeof sessionWorkOpen !== 'undefined') sessionWorkOpen?.load();

    globalThis.ChangesPage?.elsewhere((folder) => isWide || isIn(folder));
    if (globalThis.ChangesPage?.isOpen()) return;
    const project = activeTab === 'projects' && projectViewer?.style.display !== 'none' ? selectedProject() : null;
    if (!project) return;
    const tab = projectTab(project);
    if (tab === 'files' && isIn(project.root)) {
      const list = projectViewer.querySelector('#ws-files-list');
      const state = filesState(project);
      state.cache.clear();
      state.cacheGeneration = (state.cacheGeneration || 0) + 1;
      if (list) renderFileTree(project, list, state);
    }
    if (tab !== 'git') return;
    // The top folder of the repository, when it is known: only a part of it can be attached.
    const roots = [...(project.folders || []).map(({ path }) => path), ...(gitTabState(project.id).repositories || []).map(({ root }) => root).filter(Boolean)];
    if (!isWide && !roots.some(isIn)) return;
    const view = projectGitView(project);
    if (view === 'changes') readGitChangesAgain(project, rememberFocus(document.getElementById('git-workspace-view')));
    else if (view === 'worktrees') GitWorktrees.changed();
    // The history looks at its repository by itself (git-graph-watch.js).
  }

  function soon() {
    if (due.length && !document.hidden) timer ??= setTimeout(read, SOON_MS);
  }

  window.api.onFolderChangedElsewhere((place) => { due.push(place); soon(); });
  document.addEventListener('visibilitychange', soon);
})();
