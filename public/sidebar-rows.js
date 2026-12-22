// The rows the sidebar leaves out. A list nobody has opened (a closed project, "+ 40 older") can
// hold thousands of sessions, and building a row for each made every redraw take seconds. Such a
// list gets its rows when it is opened.
// Loaded before sidebar.js; its other globals (app.js, sidebar.js) are looked up only when a list is drawn.

/** Every session the last redraw listed, in the order of the sidebar, whether it has a row or not. */
let sidebarOrder = [];

/** list id -> its sessions, for the lists of older sessions. */
const olderSessions = new Map();

/** list id -> its items, for the lists with rows left out. */
const heldItems = new Map();

/** The projects of the last redraw. */
let drawnProjects = [];

/** Before a redraw: what the last one left here. */
function startSidebarRows(projects) {
  drawnProjects = projects;
  sidebarOrder = [];
  olderSessions.clear();
  heldItems.clear();
}

/** A session that is open or wants the user keeps its row: it is marked in place between two redraws. */
function rowNeeded({ sessionId }) {
  const open = openSessions.get(sessionId);
  return sessionId === activeSessionId || (!!open && !open.closed) || activePtyIds.has(sessionId)
    || attentionSessions.has(sessionId) || responseReadySessions.has(sessionId) || !!sessionBusyState.get(sessionId);
}

/** items: { id, sessions, build() }. Puts their rows into the list, all of them or only the needed ones. */
function fillSidebarList(list, items, open) {
  let held = false;
  for (const item of items) {
    for (const { sessionId } of item.sessions) sidebarOrder.push(sessionId);
    if (open || item.sessions.some(rowNeeded)) list.appendChild(item.build());
    else held = true;
  }
  if (!held) return;
  list.setAttribute('data-rows-held', '');
  heldItems.set(list.id, items);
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

/** After something was opened: every list in `element`, or it itself, that is open now gets the rows it lacks. */
function showHeldRows(element) {
  const held = '[data-rows-held]';
  let filled = false;
  for (const list of [...(element.matches(held) ? [element] : []), ...element.querySelectorAll(held)]) {
    const closed = list.classList.contains('sessions-older')
      ? list.style.display === 'none' : list.previousElementSibling.classList.contains('collapsed');
    const items = heldItems.get(list.id);
    if (closed || !items) continue;
    const there = new Map([...list.children].map((row) => [row.id, row]));
    list.prepend(...items.map((item) => there.get(item.id) || item.build()));
    list.removeAttribute('data-rows-held');
    heldItems.delete(list.id);
    filled = true;
  }
  if (filled) rebindSidebarEvents(drawnProjects);
}
