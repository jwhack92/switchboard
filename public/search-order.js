// The order of the Sessions list while a search is on: the best hit first, its folder first, as
// main put them (conversation-search.js, search-rank.js). A folder with a star or one that was put in
// place by hand has no place of its own then, nor has a session that runs.
//
// Reads when called: WORKTREE_PATH (worktree-groups.js)

(function () {
  'use strict';

  let places = null; // session id -> its place, or null without a search

  /** ids: the best first, or null. rowOf(id): the row that stands for it (session-chains.js). */
  function set(ids, rowOf = (id) => id) {
    places = ids && new Map();
    (ids || []).forEach((id, i) => { for (const one of [id, rowOf(id)]) if (!places.has(one)) places.set(one, i); });
  }
  const placeOf = (id) => places?.get(id) ?? Infinity;
  const byPlace = (a, b) => (a === b ? 0 : a - b); // Infinity - Infinity is no number

  /** sessions of one group. */
  const sessions = (list) => [...list].sort((a, b) => byPlace(placeOf(a.sessionId), placeOf(b.sessionId)));

  /** The paths of the folders: each stands where its best session does, or the best one in a worktree of it. */
  function folders(paths, sessionsOf) {
    const best = new Map();
    for (const path of paths) {
      const place = Math.min(Infinity, ...sessionsOf(path).map((session) => placeOf(session.sessionId)));
      for (let at = path; at; at = WORKTREE_PATH.exec(at)?.[1]) best.set(at, Math.min(best.get(at) ?? Infinity, place));
    }
    return [...paths].sort((a, b) => byPlace(best.get(a), best.get(b)));
  }

  const api = { set, isOn: () => places !== null, placeOf, sessions, folders };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.SearchOrder = api;
})();
