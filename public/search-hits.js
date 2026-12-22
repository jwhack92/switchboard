// --- Search hits -------------------------------------------------------------
//
// The search answers with every session that contains the text. For a common
// word that can be thousands, archived ones included, and a sidebar with
// thousands of open rows is slow at every redraw. So past LIST_LIMIT only some
// are listed, and a line on top of the list says so.
//
// Pure functions, so node --test can run them; only noteRow touches the page.
// app.js refreshSidebar picks, sidebar.js renderProjects draws.

(function () {
  'use strict';

  const LIST_LIMIT = 500;

  /**
   * Which of the matching sessions in `projects` to list.
   *   ids    all of them, or past `limit` the running and starred ones (they
   *          are on top of their folder too), then the newest
   *   note   what to say above the list; '' when nothing is left out
   * A hit that is in no project here (a hidden folder) is neither listed nor
   * counted: the sidebar does not show those at all.
   */
  function pick(projects, matchIds, { limit, isRunning }) {
    const hits = [];
    for (const p of projects) {
      for (const s of p.sessions) if (matchIds.has(s.sessionId)) hits.push(s);
    }
    if (hits.length <= limit) return { ids: new Set(hits.map(s => s.sessionId)), note: '' };
    const ranked = hits.map(s => ({
      id: s.sessionId,
      first: s.starred || isRunning(s.sessionId) ? 1 : 0,
      time: Date.parse(s.modified) || 0,
    }));
    ranked.sort((a, b) => b.first - a.first || b.time - a.time);
    const n = (count) => count.toLocaleString('en-US');
    return {
      ids: new Set(ranked.slice(0, limit).map(r => r.id)),
      note: `${n(hits.length)} sessions match, ${n(limit)} are listed: running and starred ones, then the newest. Type more to narrow it down.`,
    };
  }

  /**
   * The paths of the folders that have a Claude worktree with a hit in `ids`.
   * sidebar.js draws a worktree only inside its folder, by this same pattern, so
   * such a folder has to stay in the list even when it has no hit of its own.
   */
  function worktreeParents(projects, ids) {
    const parents = new Set();
    for (const p of projects) {
      const parent = /^(.+?)\/\.claude\/worktrees\/[^/]+\/?$/.exec(p.projectPath)?.[1];
      if (parent && p.sessions.some(s => ids.has(s.sessionId))) parents.add(parent);
    }
    return parents;
  }

  /** The line above the list. The id lets morphdom keep it apart from the folders. */
  function noteRow(note) {
    const row = document.createElement('div');
    row.id = 'search-hits-note';
    row.setAttribute('role', 'status');
    row.textContent = note;
    return row;
  }

  const api = { LIST_LIMIT, pick, worktreeParents, noteRow };
  if (typeof window !== 'undefined') window.SearchHits = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
