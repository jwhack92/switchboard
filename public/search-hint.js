// search-hint.js: what can be typed in the search box, as its title and for a screen reader. It
// was a line below the box for a while, over the first rows of the list at every click in it.
//
// Reads when called: activeTab (app.js)

(function () {
  'use strict';

  const HINTS = {
    sessions: 'Words in any order, \u201ca sentence\u201d, folder, 14 March, Tuesday, #123',
    projects: 'Words in any order: of a project or its sessions',
    changes: 'Words in any order: of a folder, a file or a session',
    plans: 'Words in any order, or \u201ca sentence\u201d',
    memory: 'Words in any order: of the name, the folder or the text',
  };
  if (typeof module !== 'undefined' && module.exports) { module.exports = { HINTS }; return; }

  const input = document.getElementById('search-input');
  const say = () => { input.title = HINTS[activeTab] || ''; };
  for (const what of ['focus', 'pointerenter']) input.addEventListener(what, say);
})();
