// Where a query occurs in a text, ignoring case. Shared by the editor's find bar
// (bundled into codemirror-bundle.js) and the one of the preview and the JSON
// reader (find-in-view.js).
(function (root) {
  const LIMIT = 5000;
  const SPECIAL = /[\\^$.*+?()[\]{}|/]/g;

  // A pattern, not a lowercased copy of the text: 'İ' lowercases to two units,
  // which would move every position behind it.
  function patternFor(query, flags = '') {
    return query ? new RegExp(String(query).replace(SPECIAL, '\\$&'), 'iu' + flags) : null;
  }

  /** `{ matches: [[from, to]], limited }`: at most `limit`, not overlapping. */
  function findMatches(text, query, limit = LIMIT) {
    const pattern = patternFor(query, 'g');
    const matches = [];
    let found;
    while (pattern && (found = pattern.exec(text))) {
      if (matches.length === limit) return { matches, limited: true };
      matches.push([found.index, pattern.lastIndex]);
    }
    return { matches, limited: false };
  }

  const api = { findMatches, patternFor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FindMatches = api;
})(typeof window !== 'undefined' ? window : globalThis);
