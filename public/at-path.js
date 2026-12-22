// at-path.js: a file as it stands in a text for Claude Code: @src/app.js. The page writes
// what was chosen (complete-paths.js), main what was dropped (session-paste.js). No DOM.
(function () {
  'use strict';

  // Without quotation marks Claude Code ends the path at a blank, and drops a sign or a
  // letter that is not a plain one from its end. A "/" at the end it can lose.
  const PLAIN = /^[\w./\\:+@-]*[\w/]$/;

  /** '@src/app.js', '@"my notes/a b.md"', or null: a path with a quotation mark cannot be written. */
  function atPath(path) {
    if (!path || path.includes('"')) return null;
    return PLAIN.test(path) ? `@${path}` : `@"${path}"`;
  }

  const api = { atPath };
  if (typeof window !== 'undefined') window.AtPath = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
