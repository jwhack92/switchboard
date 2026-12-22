// Dragging a project's header to another place in the Sessions list. It stays
// inside this window, so the browser's own drag and drop does it (session-drag.js
// says why a session needs more). Main keeps the order (project-order.js), and
// every window follows it.
// Depends on: SidebarModel, SidebarMotion, projectOrder, takeProjectOrder and
// syncProjects (signals-client.js), cachedAllProjects and refreshSidebar (app.js)
(function () {
  'use strict';

  const list = document.getElementById('sidebar-content');
  let dragged = null;    // the group of the header that is dragged

  function markDrop(drop) {
    for (const el of list.querySelectorAll('.project-group')) {
      el.classList.toggle('drop-before', el === drop?.group && !drop.after);
      el.classList.toggle('drop-after', el === drop?.group && drop.after);
    }
  }

  /** Where it would go. Those with a star stand first, then the open ones, whatever the order, so each stays among its own. */
  const partOf = (group) => (ProjectStars.has(group.dataset.projectPath) ? 'starred' : group.classList.contains('closed') ? 'closed' : 'open');
  function dropAt(e) {
    const group = dragged && e.target.closest('.project-group');
    if (!group || group === dragged || partOf(group) !== partOf(dragged)) return null;
    const box = group.getBoundingClientRect();
    return { group, after: e.clientY > box.top + box.height / 2 };
  }

  function stop() {
    if (!dragged) return;
    dragged.classList.remove('dragging');
    dragged = null;
    markDrop(null);
    SidebarMotion.setDragging(false);
  }

  list.addEventListener('dragstart', (e) => {
    const header = e.target.closest?.('.project-header');
    if (!header) return;
    dragged = header.parentElement;
    dragged.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    // A type of its own: as text the path could be dropped into a text box.
    e.dataTransfer.setData('application/x-switchboard-project', dragged.dataset.projectPath);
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

  list.addEventListener('drop', async (e) => {
    const drop = dropAt(e);
    if (!drop) return;
    e.preventDefault();
    const from = dragged.dataset.projectPath;
    const over = drop.group.dataset.projectPath;
    stop();
    // A folder whose first session was just started is not in main's order yet,
    // and main moves only what it knows.
    await syncProjects(cachedAllProjects);
    const before = SidebarModel.dropBefore(projectOrder, from, over, drop.after);
    takeProjectOrder(await window.api.moveProject(from, before));
    // Asked for here, so it does not wait for the pointer to leave.
    SidebarMotion.letGo();
    refreshSidebar({ reason: 'sessions' });
  });

  list.addEventListener('dragend', stop);
  // A search can take the dragged header off the page, and then no dragend comes.
  // The page hears nothing of the pointer during a drag, so this is after it.
  document.addEventListener('pointermove', stop);
})();
