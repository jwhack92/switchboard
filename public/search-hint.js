// search-hint.js: one line under the search box that says what can be typed, while the box has the
// keyboard and is empty. It lies over the list: if it pushed the list down, the row under the
// pointer would move away at the click that takes the keyboard out of the box.
//
// Reads when called: activeTab (app.js)

(function () {
  'use strict';

  const HINTS = {
    sessions: 'Words in any order, \u201can exact sentence\u201d, a file, a folder, a day such as 14 March, #123, or label:name',
    projects: 'Words of a project or of its sessions, in any order',
    plans: 'Words of a plan, in any order, or \u201can exact sentence\u201d',
    memory: 'A file name, a folder, or words of the text, in any order',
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
