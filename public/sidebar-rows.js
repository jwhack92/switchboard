// The rows the sidebar leaves out. A list nobody has opened (a closed project, "+ 40 older") can
// hold thousands of sessions, and building a row for each made every redraw take seconds. Such a
// list gets its rows with the redraw that follows when it is opened.
// Loaded before sidebar.js; its other globals (app.js) are looked up only when a list is drawn.

/** Every session the last redraw listed, in the order of the sidebar, whether it has a row or not. */
let sidebarOrder = [];

/** list id -> its sessions, for the lists of older sessions. */
const olderSessions = new Map();

/** A session that is open or wants the user keeps its row: it is marked in place between two redraws. */
function rowNeeded({ sessionId }) {
  const open = openSessions.get(sessionId);
  return sessionId === activeSessionId || (!!open && !open.closed) || activePtyIds.has(sessionId)
    || attentionSessions.has(sessionId) || responseReadySessions.has(sessionId) || !!sessionBusyState.get(sessionId);
}

/** items: { sessions, build() }. Puts their rows into the list, all of them or only the needed ones. */
function fillSidebarList(list, items, open) {
  let held = false;
  for (const item of items) {
    for (const { sessionId } of item.sessions) sidebarOrder.push(sessionId);
    if (open || item.sessions.some(rowNeeded)) list.appendChild(item.build());
    else held = true;
  }
  if (held) list.setAttribute('data-rows-held', '');
}

/** Whether a header is closed after this redraw: the one on screen decides, `closed` only for a new one. */
function headerClosed(headerId, closed) {
  const onScreen = document.getElementById(headerId);
  return onScreen ? onScreen.classList.contains('collapsed') : closed;
}

function olderListOpen(listId) {
  const onScreen = document.getElementById(listId);
  return !!onScreen && onScreen.style.display !== 'none';
}

/** After a list in `element` was opened. */
function showHeldRows(element, selector) {
  if (element.matches(selector) || element.querySelector(selector)) refreshSidebar({ reason: 'sessions' });
}
const HELD_LISTS = '.project-sessions[data-rows-held], .worktree-sessions[data-rows-held]';
const HELD_OLDER = '.sessions-older[data-rows-held]';
