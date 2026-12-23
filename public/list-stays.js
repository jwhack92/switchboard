// list-stays.js: what stays in its place in the Sessions list when the list is drawn anew.
//
// The session on screen keeps its row where it was clicked: one opened from the older
// ones does not leave for the top of the list, and one whose program ends does not go
// away while it is being read. It goes where it belongs once another one is on screen.
// A project that was opened in place stays there too when one of its sessions starts.
//
// And while a search or a filter is on, nothing it found is hidden in a folder that was
// folded before. What is folded meanwhile is folded for as long as that lasts; then all
// is as it was, also of the folders that nothing was found in.
//
// The first part needs no page, so node can test it. The page part looks up when it is
// called: sidebarContent, activeSessionId, refreshSidebar, projectsLoadedOnce (app.js),
// SidebarModel (sidebar-model.js), SidebarMotion (sidebar-motion.js).
(function () {
  'use strict';

  /** activeId(): the session on screen. placeOf(id): where its row can be seen now: 'older', 'above' or null. usedMs: as in sidebar-model.js */
  function createStays({ activeId, placeOf, usedMs }) {
    let kept = null;        // { id, older, usedMs, moves } of the session on screen. moves: it does not stand where it belongs
    const low = new Set();  // the projects that stay below the open ones

    /**
     * Whether a session is drawn among the older ones. belongs: whether it is one of them.
     * isShown: whether the older ones of its folder have rows now: closed, they would hide it.
     */
    function isOlder({ sessionId, archived }, belongs, isShown) {
      if (sessionId !== activeId()) {
        if (kept?.id === sessionId) kept = null;    // its row goes where it belongs, and is kept there when it comes on screen again
        return belongs;
      }
      const place = placeOf(sessionId);
      if (kept?.id !== sessionId) kept = { id: sessionId, older: null, usedMs: null, moves: false };
      kept.older ??= place && place === 'older';
      // It has no row to keep: behind "show all", or in a fold that is closed.
      if (archived || kept.older === null || (kept.older && !(isShown && place))) {
        kept.older = null;
        kept.moves = false;
        return belongs;
      }
      kept.moves = kept.older !== belongs;
      return kept.older;
    }

    /** Whether the row of a session stays among the older ones: newer ones do not push it out of those that are shown. */
    const isKept = ({ sessionId }) => !!kept?.older && kept.id === sessionId;

    /** When it was last used, for the order of the older ones: one that stays there does not go up with each answer. */
    function usedAt(session) {
      if (!isKept(session)) return usedMs(session);
      kept.usedMs ??= usedMs(session);
      return kept.usedMs;
    }

    /** Whether a project stays among those with nothing open. hasOpen: something of it is open now; opened: it is opened in place. */
    function isLow(path, hasOpen, opened) {
      if (!hasOpen) low.delete(path);
      else if (opened) low.add(path);
      return low.has(path);
    }

    /** Whether the row that stays has to go now: another session is on screen. */
    const isOver = () => !!kept?.moves && kept.id !== activeId();

    return { isOlder, isKept, usedAt, isLow, isOver, forget: () => low.clear() };
  }

  /** Which heads are folded, with a search or a filter on and without. heads: [{ id, isFolded, fold(yes) }] */
  function createFolds() {
    let before = null;    // head id -> folded, as it was without a search or a filter
    const isDrawn = (filtered) => filtered === !!before;
    /** At each draw, before the page changes. live: the heads on the page; next: those about to be drawn. */
    function draw(filtered, live, next) {
      if (isDrawn(filtered)) return;
      if (filtered) {
        before = new Map(live.map((head) => [head.id, head.isFolded]));
        for (const head of [...live, ...next]) head.fold(false);
        return;
      }
      for (const head of [...live, ...next]) if (before.has(head.id)) head.fold(before.get(head.id));
      before = null;
    }
    return {
      draw,
      /** Whether draw() would change nothing. */
      isDrawn,
      /** ids: heads that were folded before they left the list. One the search or filter did not find there is folded again at its end. */
      remember(ids) { if (before) for (const id of ids) if (!before.has(id)) before.set(id, true); },
      /** For a reload: the heads as they are without a search or a filter. */
      state: (live) => (before ? [...before] : live.map((head) => [head.id, head.isFolded])),
      restore(states, live) {
        if (before) { before = new Map(states); return; }
        const folded = new Map(states);
        for (const head of live) if (folded.has(head.id)) head.fold(folded.get(head.id));
      },
    };
  }

  const api = { createStays, createFolds };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window === 'undefined') return;

  const HEADS = '.project-header, .worktree-header';
  const headsIn = (root) => [...root.querySelectorAll(HEADS)].filter((el) => el.id).map((el) => ({
    id: el.id, isFolded: el.classList.contains('collapsed'),
    // Not one with nothing open: folded, it would hide the next session that starts in it.
    fold: (yes) => el.classList.toggle('collapsed', yes && !el.parentElement.matches('.closed')),
  }));
  const stays = createStays({
    activeId: () => activeSessionId,
    placeOf(id) {
      const row = document.getElementById('si-' + id);
      if (!row || row.closest('.sessions-more-toggle:not(.expanded) + .sessions-older > .older-rest')) return null;
      return row.closest('#older-fold, .older-here') ? 'older' : 'above';
    },
    usedMs: (session) => SidebarModel.usedMs(session),
  });
  const folds = createFolds();

  let owed = false;
  /** Another session came on screen (app.js). Not in the middle of the switch, and a row does not go from under the pointer. */
  function screenChanged() {
    if (owed || !stays.isOver()) return;
    owed = true;
    setTimeout(() => { owed = false; if (projectsLoadedOnce) refreshSidebar({ reason: 'sessions' }); });
  }

  window.ListStays = {
    ...stays, screenChanged,
    fold(filtered, next) {
      if (folds.isDrawn(filtered)) return;    // nearly always, and then the heads need not be looked for
      folds.draw(filtered, headsIn(sidebarContent), headsIn(next));
    },
    folded: () => folds.state(headsIn(sidebarContent)),
    remember: folds.remember,
    refold: (states) => folds.restore(states, headsIn(sidebarContent)),
  };
})();
