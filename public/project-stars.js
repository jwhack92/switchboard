// project-stars.js: a star keeps a folder or a project at the top of the
// Sessions list and of the Projects tab, whatever was used last. It is set in
// the menu of either; a project has the star of its folder. Main keeps the stars
// (project-stars.js there), and every window follows.
//
// Depends on globals: samePathKey (worktree-groups.js), ICONS. When called:
// refreshSidebar, SidebarMotion, renderProjectList, projectsLoadedOnce (app.js)
(function () {
  'use strict';

  let starred = new Set();

  const has = (folder) => !!folder && starred.has(samePathKey(folder));

  function take(folders) {
    if (!Array.isArray(folders)) return;
    const next = new Set(folders.map(samePathKey));
    if (next.size === starred.size && [...next].every((key) => starred.has(key))) return;
    starred = next;
    // The answer can come before app.js has run; the first list is drawn with the stars anyway.
    if (typeof projectsLoadedOnce === 'undefined' || !projectsLoadedOnce) return;
    if (typeof refreshSidebar === 'function') refreshSidebar({ reason: 'sessions' });
    if (typeof renderProjectList === 'function') renderProjectList();
  }

  async function toggle(folder) {
    // Asked for here, so it does not wait for the pointer to leave the list. First: main tells all windows before it answers.
    if (typeof SidebarMotion !== 'undefined') SidebarMotion.letGo();
    take(await window.api.setProjectStar(folder, !has(folder)));
  }

  /** The row for a menu. */
  const item = (folder) => ({ label: has(folder) ? 'Remove star' : 'Star: keep at the top', icon: ICONS.star(14), onClick: () => toggle(folder) });

  /** The ones with a star first, each part in its order. */
  const first = (list, folderOf) => [...list.filter((one) => has(folderOf(one))), ...list.filter((one) => !has(folderOf(one)))];

  window.ProjectStars = { has, item, first };
  window.api.onProjectStars?.(take);
  window.api.getProjectStars?.().then(take, (err) => console.error('[stars] not read:', err));
})();
