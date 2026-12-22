// --- The search box limited to one folder or project --------------------------------
//
// "Search in this folder" in the menu of a folder in the Sessions list, "Search in this
// project" in that of a project on the Projects tab. The name of it then stands in the search box as a
// word that a click takes away, as Backspace and Escape do in the empty box. It is a
// limit of the search over sessions alone: the other tabs do not show it, and without
// a text in the box the list is whole.
//
// Reads when called: searchInput, searchBar, activeTab, runSearch, cachedAllProjects, cachedProjectTreeAll
// SEARCH_SESSIONS (app.js), listedFolderName (sidebar.js), SidebarModel, projectForSession (projects-view.js),
// samePathKey, WORKTREE_PATH (worktree-groups.js)

(function () {
  'use strict';

  let scope = null; // { name, title, has(session), now() }, now: { name, title } as they are now, or null when it is gone
  let word = null;

  /** Whether a session ran in the folder or in a worktree of it. */
  function isUnder(projectPath, folder) {
    const wanted = samePathKey(folder);
    for (let at = projectPath; at; at = WORKTREE_PATH.exec(at)?.[1]) if (samePathKey(at) === wanted) return true;
    return false;
  }

  const makeWord = () => {
    word = document.createElement('button');
    word.type = 'button';
    word.id = 'search-in';
    const name = document.createElement('span');
    const cross = document.createElement('span');
    name.className = 'search-in-name';
    cross.textContent = '\u00d7';
    cross.setAttribute('aria-hidden', 'true');
    word.append(name, cross);
    word.addEventListener('click', () => { clear(); searchInput.focus(); });
    searchBar.prepend(word);
  };

  /** After a change, and after another tab was chosen. */
  function paint() {
    const on = !!scope && activeTab === 'sessions';
    if (on && !word) makeWord();
    if (!word) return;
    word.hidden = !on;
    searchBar.classList.toggle('has-scope', on);
    if (activeTab === 'sessions') searchInput.placeholder = on ? 'Search in it…' : SEARCH_SESSIONS;
    if (!on) { searchInput.style.paddingLeft = ''; return; }
    word.firstChild.textContent = scope.name;
    word.title = `Only sessions of ${scope.title} are searched. Click to search all.`;
    word.setAttribute('aria-label', `Search in ${scope.name} only. Remove`);
    searchInput.style.paddingLeft = `${word.offsetWidth + 8}px`;
  }

  function set(next) {
    scope = next;
    paint();
    if (activeTab === 'sessions' && searchInput.value.trim()) runSearch();
  }

  /** After the lists were read: it may have another name, or be gone, and then nothing would be found. */
  function refresh() {
    if (!scope || !cachedAllProjects.length) return; // empty while the index is built
    const now = scope.now();
    if (!now) set(null);
    else if (now.name !== scope.name) { Object.assign(scope, now); paint(); }
  }

  /** Answers whether there was a limit. */
  function clear() {
    if (!scope) return false;
    set(null);
    return true;
  }

  function start(next) {
    if (activeTab !== 'sessions') document.querySelector('.sidebar-tab[data-tab="sessions"]').click();
    document.getElementById('sidebar').classList.remove('collapsed');
    set(next);
    searchInput.focus();
    searchInput.select();
  }

  searchInput.addEventListener('keydown', (e) => {
    if (e.key !== 'Backspace' || e.repeat || searchInput.value || activeTab !== 'sessions') return;
    if (clear()) e.preventDefault();
  });
  // The sidebar has another width, and the word with it.
  new ResizeObserver(() => { if (word && !word.hidden) searchInput.style.paddingLeft = `${word.offsetWidth + 8}px`; }).observe(searchBar);

  window.SearchIn = {
    folder(path) {
      const now = () => (cachedAllProjects.some((one) => isUnder(one.projectPath, path)) ? { name: SidebarModel.splitFolderLabel(listedFolderName(path)).leaf, title: path } : null);
      start({ name: SidebarModel.splitFolderLabel(listedFolderName(path)).leaf, title: path, has: (session) => isUnder(session.projectPath, path), now });
    },
    project({ id, name }) {
      const now = () => { const project = cachedProjectTreeAll?.projects.find((one) => one.id === id); return project ? { name: project.name, title: project.name } : null; };
      start({ name, title: name, has: (session) => projectForSession(session)?.project.id === id, now });
    },
    paint,
    refresh,
    clear,
    /** The sessions that may be found, for main, or null without a limit. */
    sessionIds: () => (scope && activeTab === 'sessions'
      ? cachedAllProjects.flatMap((project) => project.sessions).filter(scope.has).map((session) => session.sessionId) : null),
  };
})();
