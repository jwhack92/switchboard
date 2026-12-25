// The small menus of the page: they are closed when a key or a notification
// opens something else, for they lie above every layer. Their keys are in
// menu-keys.js.
//
// Depends on, when called: closeContextMenu (projects-view.js),
// closeTaskPopover (task-runner.js), closeMoveMenu (session-drag.js),
// RecentFiles (recent-files.js), TaskList (task-list.js),
// SidebarDetails (sidebar-details.js), CardTextsLine (card-texts-line.js)

function closeOpenMenus() {
  document.querySelectorAll('.new-session-popover').forEach((el) => el.remove());
  closeContextMenu();
  closeTaskPopover();
  closeMoveMenu();
  document.querySelector('.note-choice')?.remove(); // note-view.js
  window.RecentFiles?.close();
  window.TaskList?.close();
  window.SidebarDetails?.close();
  window.CardTextsLine?.close();
}
