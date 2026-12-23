// list-place.js: what the list of sessions remembers, so that nobody has to look
// for his place in 200 rows again.
//
//   follow(id)       the row of the session that came on screen is brought into
//                    view. A click on a row moves nothing: it is in view
//   searchBegins(text)  keeps the place, and answers whether another text was
//                    searched before: what is found then begins at its top.
//                    searchEnded() goes back to the place, or to the session
//                    that was opened meanwhile
//   filter(...)      the same for the filters of the View menu
//   keepStill(...)   after a draw that nobody asked for the rows in view stand where they stood
//   keepQuery(tab)   what was typed there, for when the tab is back: queryOf(tab)
//   restore()        after a reload of the page (Ctrl+R, a crash is not one):
//                    the filters, the folded folders, the place, and what was searched
//
// Depends on globals: sidebarContent, activeSessionId, showStarredOnly,
// showRunningOnly, showTodayOnly, showScheduledOnly, showArchived, openSessions, activeTab, searchInput, searchBar, runSearch (app.js), TypedDrafts (typed-drafts.js), ListStays (list-stays.js), fitRows (sidebar-layout.js)

const ListPlace = (() => {
  const KEY = 'listPlace';
  const MARGIN = 8;
  let before = null; // { top, rows, activeId, view, text } while a search is on
  let unfiltered = null; // the same while a filter is on
  let followed = null;
  const queries = new Map(); // tab -> text

  /** How far to scroll so that [top, bottom] is inside [from, to]. 0 when it is. A place out of sight goes to the middle. */
  function shift({ top, bottom }, { top: from, bottom: to }) {
    if (top >= from && bottom <= to) return 0;
    return Math.round((top + bottom) / 2 - (from + to) / 2);
  }

  /** again: also for the session that was followed last. Without it a look at Stats would move the list. */
  function follow(id, again = false) {
    if (!id || (id === followed && !again) || !sidebarContent.clientHeight) return;
    followed = id;
    const row = sidebarContent.querySelector(`.session-item[data-session-id="${CSS.escape(id)}"]`);
    if (!row) return;
    // In a folder that is closed: its header is as near as it gets. The user closed it.
    const seen = row.getClientRects().length ? row
      : [...sidebarContent.querySelectorAll('.folder-group-header, .project-header, .worktree-header')].findLast((h) => h.getClientRects().length && h.nextElementSibling?.contains(row));
    if (!seen) return;
    const box = sidebarContent.getBoundingClientRect();
    const by = shift(seen.getBoundingClientRect(), { top: box.top, bottom: box.bottom - MARGIN });
    if (by) sidebarContent.scrollTop += by;
  }

  /** view: its record in openSessions, which outlives the id: after /clear the same terminal has another one. */
  const onScreen = (id) => ({ activeId: id, view: openSessions.get(id) });

  /** The session that came on screen because the one there went (session-recent.js): nobody asked for it, so the list stays. */
  const stay = (id) => {
    followed = id;
    // Nor at the end of a search or a filter.
    for (const place of [before, unfiltered]) if (place) Object.assign(place, onScreen(id));
  };

  const UNDER_PX = 160;
  /**
   * What a line in the list has opened under it begins in view. No more than that: the line itself stays near the pointer.
   * enough: with so much of it in view already nothing moves.
   */
  function showUnder(line, enough = UNDER_PX) {
    const room = sidebarContent.getBoundingClientRect().bottom - line.getBoundingClientRect().bottom;
    const wanted = Math.min(UNDER_PX, line.nextElementSibling?.offsetHeight || 0);
    if (room < Math.min(enough, wanted)) sidebarContent.scrollTop += wanted - room;
  }

  /** A line that was clicked and has fewer rows above it now stays under the pointer: it can take them away and bring them back. */
  function keepAt(id, change) {
    const top = () => document.getElementById(id)?.getBoundingClientRect().top;
    const was = top();
    change();
    const now = top();
    if (now < was) sidebarContent.scrollTop += now - was;
  }

  const LINES = '.session-item, .older-folder > .sessions-more-toggle';
  /** The lines in view, and how far below the top of the list each stands: [{ id, at }]. None at the top, where the list goes back to its top. */
  function linesInView() {
    if (!sidebarContent.scrollTop) return [];
    const { top, bottom } = sidebarContent.getBoundingClientRect();
    const found = [];
    for (const el of sidebarContent.querySelectorAll(LINES)) {
      // Not asked where it is when it is not laid out: that would lay it out.
      if (!el.id || !el.checkVisibility({ contentVisibilityAuto: true })) continue;
      const box = el.getBoundingClientRect();
      if (box.top >= bottom) break;
      if (box.bottom > top) found.push({ id: el.id, at: box.top - top });
    }
    return found;
  }

  const STILL_PX = 1;
  /**
   * After a draw that nobody asked for: when rows above those in view came or went, and all in view went with
   * them, the list is scrolled along, and they stand where they stood. One that itself went elsewhere does not count
   * against the others. With one of them still in its place it is not touched. The browser does this only while the elements stay the same ones (scroll anchoring).
   *   lines    linesInView() before the draw
   *   places   SidebarMotion.places() before it: what did not move on screen does not slide either
   */
  function keepStill(lines, places) {
    const { top } = sidebarContent.getBoundingClientRect();
    const by = lines.map(({ id, at }) => ({ at, el: document.getElementById(id) })).filter(({ el }) => el?.getClientRects().length)
      .map(({ at, el }) => el.getBoundingClientRect().top - top - at);
    if (by.some((px) => Math.abs(px) <= STILL_PX)) return;
    const [down, up] = [by.filter((px) => px > 0), by.filter((px) => px < 0)];
    if (down.length === up.length) return;
    const most = down.length > up.length ? down : up;
    const was = sidebarContent.scrollTop;
    sidebarContent.scrollTop += most.reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a));
    const went = sidebarContent.scrollTop - was;
    for (const place of places.values()) if (!place.around) place.top += went;
  }

  const placeNow = () => ({ top: sidebarContent.scrollTop, rows: linesInView(), ...onScreen(activeSessionId), text: null });

  /** Around a change of the filters. filtered: whether one is on afterwards. With the last one off the list is where it was. */
  function filter(wasFiltered, filtered, change) {
    if (filtered && !wasFiltered) unfiltered = before ? { ...before } : placeNow();
    change();
    if (filtered && !wasFiltered) sidebarContent.scrollTop = 0;
    if (filtered || !wasFiltered || !unfiltered) return;
    const was = unfiltered;
    unfiltered = null;
    if (before) before = { ...was, text: before.text };    // for when the search ends
    else goBack(was);
  }

  /**
   * To the lines that were in view. The number alone leads to others: folders that were just made
   * and are out of view count with a height that is a guess (.older-folder in sidebar-marks.css).
   * The one in the middle of what they say decides: a session that was used meanwhile stands elsewhere.
   */
  function goBack(was) {
    // The height the rows are about to get: with the pointer on the sidebar it was that of the shorter list until it left.
    if (typeof fitRows === 'function') fitRows();
    sidebarContent.scrollTop = was.top;
    const lines = was.rows.map(({ id, at }) => ({ at, el: document.getElementById(id) })).filter(({ el }) => el?.getClientRects().length);
    // Those about to be in view get their real height now, or they would shrink right after this.
    const guessed = new Set(lines.map(({ el }) => el.closest('.older-folder')).filter(Boolean));
    for (const folder of guessed) folder.style.contentVisibility = 'visible';
    const { top } = sidebarContent.getBoundingClientRect();
    const by = lines.map(({ el, at }) => el.getBoundingClientRect().top - top - at).sort((a, b) => a - b);
    if (by.length) sidebarContent.scrollTop += by[by.length >> 1];
    // Until they are drawn: the browser keeps the height of what it has drawn. Taken back at once it was the guess
    // again, the list got shorter than the place in it, and the rows stood elsewhere.
    if (guessed.size) requestAnimationFrame(() => requestAnimationFrame(() => { for (const folder of guessed) folder.style.contentVisibility = ''; }));
    const isSame = activeSessionId === was.activeId || (was.view && openSessions.get(activeSessionId) === was.view);
    if (!isSame) follow(activeSessionId, true);
  }

  function searchBegins(text) {
    before ||= placeNow();
    const isOther = before.text !== text;
    before.text = text;
    return isOther;
  }

  function searchEnded() {
    const was = before;
    before = null;
    if (was) goBack(was);
  }

  function keepQuery(tab, text) {
    if (text.trim()) queries.set(tab, text); else queries.delete(tab);
  }

  function save() {
    // Empty until the first list was drawn: what was kept stays.
    if (!sidebarContent.firstElementChild) return;
    if (activeTab === 'sessions' || activeTab === 'projects') keepQuery(activeTab, searchInput.value);
    // This store is a file.
    const searched = [...queries].filter(([tab, text]) => !globalThis.TypedDrafts?.isSecret(`search:${tab}`, text));
    sessionStorage.setItem(KEY, JSON.stringify({
      filters: { showStarredOnly, showRunningOnly, showTodayOnly, showScheduledOnly, showArchived },
      folded: ListStays.folded(), searched,
      top: before ? before.top : sidebarContent.scrollTop,
    }));
  }

  function kept() {
    try { return JSON.parse(sessionStorage.getItem(KEY)) || {}; } catch { return {}; }
  }

  /** After the first draw of the list. */
  function restore() {
    const { folded = [], top = 0, searched = [] } = kept();
    sessionStorage.removeItem(KEY); // or a crash would bring back what an earlier reload kept
    ListStays.refold(folded);
    if (top) sidebarContent.scrollTop = top;
    for (const [tab, text] of searched) keepQuery(tab, text);
    const text = queries.get(activeTab);
    if (!text || searchInput.value) return; // typed while the list was read: that counts
    searchInput.value = text;
    searchBar.classList.add('has-query');
    runSearch();
  }

  return { shift, follow, stay, showUnder, keepAt, linesInView, keepStill, filter, searchBegins, searchEnded, keepQuery, queryOf: (tab) => queries.get(tab) || '', save, restore, filters: () => kept().filters || {} };
})();

if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('pagehide', () => ListPlace.save());
if (typeof module !== 'undefined' && module.exports) module.exports = ListPlace;
