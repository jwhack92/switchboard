// search-hint.js: one line under the search box that says what can be typed, while the box has the
// keyboard and is empty. It lies over the list: if it pushed the list down, the row under the
// pointer would move away at the click that takes the keyboard out of the box.
//
// Reads when called: activeTab (app.js)

(function () {
  'use strict';

  const HINTS = {
    sessions: 'Words in any order, \u201ca sentence\u201d, folder, 14 March, #123',
    projects: 'Words in any order: of a project or its sessions',
    plans: 'Words in any order, or \u201ca sentence\u201d',
    memory: 'Words in any order: of the name, the folder or the text',
  };
  if (typeof module !== 'undefined' && module.exports) { module.exports = { HINTS }; return; }

  const input = document.getElementById('search-input');
  const hint = document.createElement('div');
  hint.id = 'search-hint';
  hint.hidden = true;
  document.getElementById('search-bar').append(hint);
  input.setAttribute('aria-describedby', hint.id); // read out with the box, also while it is not shown

  function paint() {
    hint.textContent = HINTS[activeTab] || '';
    hint.hidden = !hint.textContent || !!input.value || document.activeElement !== input;
  }
  for (const what of ['focus', 'blur', 'input']) input.addEventListener(what, paint);
  // Escape and the cross empty the box without an input event.
  input.addEventListener('keyup', paint);
  hint.addEventListener('mousedown', (e) => e.preventDefault());
})();
