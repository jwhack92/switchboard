// list-place.js: what the list of sessions remembers, so that nobody has to look
// for his place in 200 rows again.
//
//   follow(id)       the row of the session that came on screen is brought into
//                    view. A click on a row moves nothing: it is in view
//   searchBegins(text)  keeps the place, and answers whether another text was
//                    searched before: what is found then begins at its top.
//                    searchEnded() goes back to the place, or to the session
//                    that was opened meanwhile
//   keepQuery(tab)   what was typed there, for when the tab is back: queryOf(tab)
//   restore()        after a reload of the page (Ctrl+R, a crash is not one):
//                    the filters, the folded folders and the place
//
// Depends on globals: sidebarContent, activeSessionId, showStarredOnly,
// showRunningOnly, showTodayOnly, showScheduledOnly, showArchived and their buttons (app.js)

const ListPlace = (() => {
  const KEY = 'listPlace';
  const MARGIN = 8;
  let before = null; // { top, activeId, text } while a search is on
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

  function searchBegins(text) {
    before ||= { top: sidebarContent.scrollTop, activeId: activeSessionId, text: null };
    const isOther = before.text !== text;
    before.text = text;
    return isOther;
  }

  function searchEnded() {
    const was = before;
    before = null;
    if (!was) return;
    sidebarContent.scrollTop = was.top;
    if (activeSessionId !== was.activeId) follow(activeSessionId, true);
  }

  function keepQuery(tab, text) {
    if (text.trim()) queries.set(tab, text); else queries.delete(tab);
  }

  const headers = () => [...sidebarContent.querySelectorAll('.project-header[id], .worktree-header[id]')];

  function save() {
    // Empty until the first list was drawn: what was kept stays.
    if (!sidebarContent.firstElementChild) return;
    sessionStorage.setItem(KEY, JSON.stringify({
      filters: { showStarredOnly, showRunningOnly, showTodayOnly, showScheduledOnly, showArchived },
      folded: headers().map((h) => [h.id, h.classList.contains('collapsed')]),
      top: before ? before.top : sidebarContent.scrollTop,
    }));
  }

  function kept() {
    try { return JSON.parse(sessionStorage.getItem(KEY)) || {}; } catch { return {}; }
  }

  /** After the first draw of the list. */
  function restore() {
    const { folded = [], top = 0 } = kept();
    sessionStorage.removeItem(KEY); // or a crash would bring back what an earlier reload kept
    const states = new Map(folded);
    for (const header of headers()) if (states.has(header.id)) header.classList.toggle('collapsed', states.get(header.id));
    if (top) sidebarContent.scrollTop = top;
  }

  return { shift, follow, searchBegins, searchEnded, keepQuery, queryOf: (tab) => queries.get(tab) || '', save, restore, filters: () => kept().filters || {} };
})();

if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('pagehide', () => ListPlace.save());
if (typeof module !== 'undefined' && module.exports) module.exports = ListPlace;
