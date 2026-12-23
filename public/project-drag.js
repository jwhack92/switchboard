// Dragging a header of the Sessions list: a project to another place, into a group of
// folders, or onto another project to make a group; a group of folders to another place.
// It stays inside this window, so the browser's own drag and drop does it (session-drag.js
// says why a session needs more). Main keeps the order (project-order.js) and the groups
// (folder-groups.js), and every window follows them.
// Depends on: SidebarMotion, FolderGroups, and ListHand (list-hand.js), which moves it
(function () {
  'use strict';

  const list = document.getElementById('sidebar-content');
  const MARKS = { before: 'drop-before', after: 'drop-after', into: 'drop-into' };
  let dragged = null;    // the project-group or folder-group of the header that is dragged

  function markDrop(drop) {
    for (const el of list.querySelectorAll('.project-group, .folder-group')) {
      for (const [mark, name] of Object.entries(MARKS)) el.classList.toggle(name, el === drop?.el && mark === drop.mark);
    }
  }

  /** Where it would go: { el, mark }, or null. Where the list goes by state, it shows no groups, and none is changed unseen. */
  function dropAt(e) {
    if (!dragged) return null;
    const { isGroup, partOf, canMeet } = ListHand;
    const group = e.target.closest('.folder-group');
    const folder = e.target.closest('.project-group[data-project-path]');
    const el = isGroup(dragged) ? group || folder : folder || group;
    if (!el || el === dragged || !canMeet(dragged, el)) return null;
    const box = el.getBoundingClientRect();
    const mark = FolderGroups.dropMark({
      y: e.clientY - box.top, height: box.height, headHeight: el.firstElementChild.getBoundingClientRect().height,
      over: isGroup(el) ? 'group' : 'folder', moves: isGroup(dragged) ? 'group' : 'folder',
      together: ListHand.isTogether(dragged, el),
      folded: el.firstElementChild.classList.contains('collapsed'), sameKind: partOf(el) === partOf(dragged),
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

  list.addEventListener('drop', async (e) => {
    const drop = dropAt(e);
    if (!drop) return;
    e.preventDefault();
    const what = dragged;
    stop();
    await ListHand.dropFolder(what, drop, { byDrag: true });
  });

  list.addEventListener('dragend', stop);
  // A search can take the dragged header off the page, and then no dragend comes.
  // The page hears nothing of the pointer during a drag, so this is after it.
  document.addEventListener('pointermove', stop);
})();
