// folded-rows.js: the rows of the session list that nobody sees are not made.
//
// With 1,100 sessions some 20 rows are on screen; the others are under a closed
// project or under "+ 387 older". Every redraw made all of them, 60,000 elements
// and a third of a second, and with twenty sessions at work there are several
// redraws a second. Now a closed part of the list stays empty and is filled
// when it is opened (drawOpened).
//
// One that is open or runs has its row all the same, wherever it is: the grid
// and "next session" go by the order of the rows.
//
// Depends on globals: openSessions, activeSessionId, sidebarContent, refreshSidebar
// (app.js), isSessionRunning (sidebar.js)

const FoldedRows = (() => {
  const UNFILLED = 'unfilled'; // data-unfilled on a list that has fewer rows than sessions
  const without = new Set();   // ids of the sessions that got no row in the last redraw
  const older = new Map();     // id of an "older" list → its sessions, with or without a row

  const needsRow = (id) => id === activeSessionId || openSessions.has(id) || isSessionRunning(id);

  /** Call before each redraw. */
  function begin() {
    without.clear();
    older.clear();
  }

  /**
   * Puts the rows of items into a list. items: { sessions, build }. closed: it is not on screen,
   * and only gets what cannot do without.
   */
  function fill(list, items, closed) {
    for (const item of items) {
      if (!closed || item.sessions.some((s) => needsRow(s.sessionId))) list.appendChild(item.build());
      else {
        for (const s of item.sessions) without.add(s.sessionId);
        list.dataset[UNFILLED] = '1';
      }
    }
  }

  /** After something was opened: fills what is open now and has rows missing. */
  function drawOpened() {
    const isOpen = (list) => list.style.display !== 'none' && !list.closest('.project-header.collapsed + *, .worktree-header.collapsed + *');
    if ([...sidebarContent.querySelectorAll('[data-unfilled]')].some(isOpen)) refreshSidebar({ views: false });
  }

  /** A session was opened or began to run: it gets its row. In the middle of a switch, so no other view is touched. */
  function drawNeeded() {
    for (const id of without) {
      if (!needsRow(id)) continue;
      refreshSidebar({ views: false });
      return;
    }
  }

  return {
    begin, fill, drawOpened, drawNeeded,
    keepOlder: (listId, items) => older.set(listId, items.flatMap((item) => item.sessions)),
    /** The sessions of an "older" list that can be archived. */
    olderOf: (listId) => (older.get(listId) || []).filter((s) => !s.archived),
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = FoldedRows;
