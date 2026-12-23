// --- Fold and unfold everything at once --------------------------------------------
//
// The groups of the Sessions list, from the View menu, and the folders of the tree on
// the Files tab of a project, with a button over it. (The Files panel beside a terminal
// shows one folder at a time, so there is nothing to fold.)
//
// Reads when called: sidebarContent, refreshSidebar (app.js), isOlderFoldOpen,
// OLDER_FOLD_KEY, OPEN_HERE_KEY (sidebar.js), FolderGroupsView, SidebarMotion, ActiveTop (active-top.js), listProjectDir, renderFileTree
// (projects-view.js), FileBrowser, showCopyNote (copy-text.js)

(function () {
  'use strict';

  const MOST_FOLDERS = 100; // of a tree, each one a look at the disk

  // A closed project has no rows of its own, but those opened in place. Around several there can be a group of folders.
  const headers = () => [...sidebarContent.querySelectorAll('.folder-group-header, .project-group:not(.closed) > .project-header, .worktree-group:not(.closed) > .worktree-header')];

  /** Whether there is a group to fold, and one to unfold. */
  function groups() {
    const folded = headers().map((header) => header.classList.contains('collapsed'));
    if (sidebarContent.querySelector('.older-fold-head')) folded.push(!isOlderFoldOpen());
    if (sidebarContent.querySelector('.closed.in-place')) folded.push(false);
    if (sidebarContent.querySelector('.others-head:not(.is-found)')) folded.push(!window.ActiveTop.isOthersOpen());
    return { open: folded.includes(false), folded: folded.includes(true) };
  }

  function setGroups(fold) {
    for (const header of headers()) header.classList.toggle('collapsed', fold);
    FolderGroupsView.foldAll(fold);
    sessionStorage.setItem(OLDER_FOLD_KEY, fold ? '0' : '1');
    if (fold) sessionStorage.removeItem(OPEN_HERE_KEY);
    if (window.ActiveTop?.isOn()) window.ActiveTop.setOthers(!fold);
    SidebarMotion.letGo();    // the pointer is over the sidebar
    refreshSidebar({ reason: 'sessions' });
  }

  /**
   * The folders of a tree, the upper ones first, as a set of their paths. Without .git and
   * node_modules, and not more than `most`: then whole is false.
   * list(path)   the entries of a folder
   */
  async function foldersOf(list, most = MOST_FOLDERS) {
    const found = new Set();
    let level = [''];
    while (level.length) {
      const next = (await Promise.all(level.map(list))).flatMap((entries) => FileBrowser.visibleEntries(entries, false).rows)
        .filter((entry) => entry.type === 'directory').map((entry) => entry.relativePath);
      for (const path of next) {
        if (found.size >= most) return { folders: found, whole: false };
        found.add(path);
      }
      level = next;
    }
    return { folders: found, whole: true };
  }

  /** Whether a folder is seen open. One inside a closed folder is not, and is remembered all the same. */
  const isOpen = (state) => [...state.expanded].some((rel) => !/[\\/]/.test(rel));

  /** The button over the tree says what it does next. */
  function paintTree(button, state) {
    if (!button) return;
    const label = isOpen(state) ? 'Fold all folders' : 'Unfold all folders';
    button.title = label;
    button.setAttribute('aria-label', label);
    button.classList.toggle('is-folded', !isOpen(state));
  }

  function bindTree(button, project, list, state) {
    paintTree(button, state);
    let working = false;
    button.onclick = async () => {
      if (working) return;
      working = true;
      try {
        if (isOpen(state)) state.expanded.clear();
        else {
          const { folders, whole } = await foldersOf((rel) => listProjectDir(project, state, rel));
          // Somebody has opened one meanwhile, or left the tab.
          if (isOpen(state) || !list.isConnected) return;
          state.expanded = folders;
          if (!whole) showCopyNote(`Only the first ${MOST_FOLDERS} folders were unfolded.`);
        }
        await renderFileTree(project, list, state);
      } finally { working = false; }
    };
  }

  const api = { groups, setGroups, foldersOf, paintTree, bindTree, MOST_FOLDERS };
  if (typeof window !== 'undefined') window.FoldAll = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
