// Moving a project in the Sessions list: its header is dragged to another place,
// into a group of folders or onto another project to make a group, and Alt+Up and
// Alt+Down move it past its neighbour. A group moves by its header in the same ways.
// It stays inside this window, so the browser's own drag and drop does it
// (session-drag.js says why a session needs more). Main keeps the order
// (project-order.js) and the groups (folder-groups.js), and every window follows them.
// Depends on: SidebarModel, SidebarMotion, projectOrder, takeProjectOrder and
// syncProjects (signals-client.js), cachedAllProjects and refreshSidebar (app.js),
// FolderGroups, FolderGroupsView
(function () {
  'use strict';

  const list = document.getElementById('sidebar-content');
  const MARKS = { before: 'drop-before', after: 'drop-after', into: 'drop-into' };
  let dragged = null;    // the project-group or folder-group of the header that is dragged

  const isGroup = (el) => el.matches('.folder-group');
  const isClosed = (el) => el.matches('.closed, .quiet');
  const groupOf = (el) => el.dataset.groupId || FolderGroups.groupOf(el.dataset.projectPath)?.id || null;

  function markDrop(drop) {
    for (const el of list.querySelectorAll('.project-group, .folder-group')) {
      for (const [mark, name] of Object.entries(MARKS)) el.classList.toggle(name, el === drop?.el && mark === drop.mark);
    }
  }

  /** Where it would go: { el, mark }, or null. Open projects stand above closed ones whatever the order, so each stays among its own. */
  function dropAt(e) {
    if (!dragged) return null;
    const group = e.target.closest('.folder-group');
    const folder = e.target.closest('.project-group');
    const el = isGroup(dragged) ? group || folder : folder || group;
    if (!el || el === dragged) return null;
    const box = el.getBoundingClientRect();
    const mark = FolderGroups.dropMark({
      y: e.clientY - box.top, height: box.height, headHeight: el.firstElementChild.getBoundingClientRect().height,
      over: isGroup(el) ? 'group' : 'folder', moves: isGroup(dragged) ? 'group' : 'folder',
      together: !!groupOf(el) && groupOf(el) === groupOf(dragged),
      folded: el.firstElementChild.classList.contains('collapsed'), sameKind: isClosed(el) === isClosed(dragged),
    });
    return mark && { el, mark };
  }

  function stop() {
    if (!dragged) return;
    dragged.classList.remove('dragging');
    dragged = null;
    markDrop(null);
    SidebarMotion.setDragging(false);
  }

  /** Beside another project or group, or into it. */
  async function move(what, { el, mark }) {
    const path = what.dataset.projectPath;
    const over = el.dataset.projectPath;
    // A folder whose first session was just started is not in main's order yet,
    // and main moves only what it knows.
    await syncProjects(cachedAllProjects);
    const group = groupOf(el) && { id: groupOf(el) };
    const next = { ...(isGroup(el) ? { group: group.id } : { path: over }), after: mark === 'after' };
    if (isGroup(what)) await FolderGroups.move(groupOf(what), next);
    else if (mark === 'into') await (group ? FolderGroups.put([path], group) : FolderGroupsView.pair(over, path));
    else if (isGroup(el)) await FolderGroups.put([path], null, next);
    else if (groupOf(what) !== groupOf(el)) await FolderGroups.put([path], group, next);
    else {
      takeProjectOrder(await window.api.moveProject(path, SidebarModel.dropBefore(projectOrder, path, over, next.after)));
      // Asked for here, so it does not wait for the pointer to leave.
      SidebarMotion.letGo();
      refreshSidebar({ reason: 'sessions' });
    }
  }

  list.addEventListener('dragstart', (e) => {
    const header = e.target.closest?.('.project-header, .folder-group-header');
    if (!header) return;
    dragged = header.parentElement;
    dragged.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    // A type of its own: as text the path could be dropped into a text box.
    e.dataTransfer.setData('application/x-switchboard-project', dragged.dataset.projectPath || dragged.dataset.groupId);
    SidebarMotion.setDragging(true);
  });

  list.addEventListener('dragover', (e) => {
    const drop = dropAt(e);
    markDrop(drop);
    if (!drop) return;    // the pointer says that it cannot go there
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  });

  list.addEventListener('dragleave', (e) => {
    if (!list.contains(e.relatedTarget)) markDrop(null);
  });

  list.addEventListener('drop', (e) => {
    const drop = dropAt(e);
    if (!drop) return;
    e.preventDefault();
    const what = dragged;
    stop();
    return move(what, drop);
  });

  list.addEventListener('dragend', stop);
  // A search can take the dragged header off the page, and then no dragend comes.
  // The page hears nothing of the pointer during a drag, so this is after it.
  document.addEventListener('pointermove', stop);

  /** Past its neighbour, a group being one of them. Out of its group or into another one it goes with "Group…" in its menu. */
  list.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    const header = e.target.closest('.project-header, .folder-group-header');
    if (!header) return;
    e.preventDefault();
    e.stopPropagation();
    const after = e.key === 'ArrowDown';
    const what = header.parentElement;
    let el = what;
    do el = after ? el.nextElementSibling : el.previousElementSibling; while (el && !el.matches('.project-group, .folder-group'));
    if (el && isClosed(el) === isClosed(what)) move(what, { el, mark: after ? 'after' : 'before' });
  });
})();
