// keyboard-stays.js: a click on something that cannot be typed into leaves the keyboard
// in the terminal; and the header of the terminal has the menu of its session.
//
// The name in the header, the status bar and the empty part of the list take no
// keyboard, but the browser takes it from the terminal all the same. What was typed
// next went nowhere. A grid card's header has always kept it (grid-view.js). Text that
// was marked with the mouse stays marked, so that it can be copied.
//
// Reads when called: activeSessionId, sessionMap, openSessions (app.js), openSessionMenu (sidebar.js),
// restoreFocusAfterAppDialog (dialogs.js).
(function () {
  'use strict';

  // A head of the list takes it, for the keys: folded with the mouse it is not where one types next.
  const HEAD = '#sidebar-content [role=treeitem]:not(.session-item)';

  let had = null; // the terminal's own field, when it had the keyboard as the button went down

  window.addEventListener('mousedown', (e) => {
    const at = document.activeElement;
    had = e.button === 0 && at?.matches('#terminals .xterm-helper-textarea') ? at : null;
  }, true);

  // Before whatever the click opens: that remembers where the keyboard was.
  window.addEventListener('click', () => {
    const field = had;
    had = null;
    const at = document.activeElement;
    if (!field?.isConnected || !(at === document.body || at?.matches(HEAD))) return;
    if (!field.closest('.terminal-container')?.getClientRects().length) return;
    if (!document.getSelection().isCollapsed) return;
    field.focus({ preventScroll: true });
  }, true);

  // A notice of the status bar goes with the button that was pressed on it. One that was pressed while the
  // keyboard was elsewhere, or that a key pressed, would leave it nowhere.
  const isGone = (el) => !el || el === document.body || !el.isConnected || !el.getClientRects().length;
  let onBar = false; // asked before the click takes the button away
  window.addEventListener('click', (e) => { onBar = !!e.target.closest?.('#status-bar'); }, true);
  window.addEventListener('click', () => { if (onBar && isGone(document.activeElement)) restoreFocusAfterAppDialog(null); });

  // The same as on the header of a card in the grid and on the row in the list.
  document.getElementById('terminal-header').addEventListener('contextmenu', (e) => {
    const session = activeSessionId && (sessionMap.get(activeSessionId) || openSessions.get(activeSessionId)?.session);
    if (!session) return; // the log of a task
    e.preventDefault();
    openSessionMenu(session, { x: e.clientX, y: e.clientY });
  });
})();
