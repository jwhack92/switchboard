const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');

// The end of a repaint of the sidebar (public/sidebar.js renderProjects) gives
// the focus back to the terminal, unless the user is busy somewhere else.
const RESTORE = cut('public/sidebar.js', '  const ae = document.activeElement;', '/**\n * What the two "archive all" buttons ask.').replace(/\}\s*$/, '');

/** Did the terminal take the focus from an element inside `className`? */
function takesFocusFrom(className) {
  let taken = false;
  load(`{${RESTORE}}`, { file: 'public/sidebar.js', globals: {
    document: { activeElement: { tagName: 'BUTTON', closest: (list) => (list.split(', ').includes('.' + className) ? {} : null) } },
    activeSessionId: 'a',
    openSessions: new Map([['a', { terminal: { focus: () => { taken = true; } } }]]),
  } });
  return taken;
}

test('a repaint of the sidebar leaves the focus in a dialog, History and the process view', () => {
  for (const name of ['modal-overlay', 'add-project-overlay', 'gg-overlay', 'process-view-overlay']) assert.equal(takesFocusFrom(name), false, name);
  assert.equal(takesFocusFrom('session-item'), true, 'from a row it goes back to the terminal');
});
