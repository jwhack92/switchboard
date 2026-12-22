// The small menus of the page: they are closed when a key or a notification
// opens something else, for they lie above every layer. And the keys of the
// menu of the + buttons (showNewSessionPopover in dialogs.js).
//
// Depends on, when called: closeContextMenu (projects-view.js),
// closeTaskPopover (task-runner.js), closeMoveMenu (session-drag.js)

function closeOpenMenus() {
  document.querySelectorAll('.new-session-popover').forEach((el) => el.remove());
  closeContextMenu();
  closeTaskPopover();
  closeMoveMenu();
}

/** Its first entry gets the keyboard, the arrows go through it, and Escape goes back to the button. */
function newSessionMenuKeys(menu, button) {
  const onKey = (e) => {
    if (!menu.isConnected) { window.removeEventListener('keydown', onKey, true); return; }
    const entries = [...menu.querySelectorAll('button')];
    const at = entries.indexOf(document.activeElement);
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (e.key === 'Escape') {
      menu.remove();
      window.removeEventListener('keydown', onKey, true);
      button.focus();
    } else if (at >= 0 && e.key === 'Tab') {
      menu.remove();
      button.focus();
      return; // on from the button, as if the menu had not been there
    } else if (at >= 0 && step) entries[(at + step + entries.length) % entries.length].focus();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  window.addEventListener('keydown', onKey, true);
  menu.querySelector('button').focus({ preventScroll: true });
}
