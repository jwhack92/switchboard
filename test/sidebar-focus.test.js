const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');

// The end of a repaint of the sidebar (public/sidebar.js renderProjects) gives
// the focus back to the terminal, unless the user is busy somewhere else.
const RESTORE = cut('public/sidebar.js', '  // Restore terminal focus after morphdom', '/**\n * What the two "archive all" buttons ask.').replace(/\}\s*$/, '');

/** Did the terminal take the focus from an element inside `className`? */
function takesFocusFrom(className, { tag = 'BUTTON', dialog = false } = {}) {
  let taken = false;
  load(`(() => {${RESTORE}})()`, { file: 'public/sidebar.js', globals: {
    document: { activeElement: { tagName: tag, closest: (list) => (list.split(', ').includes('.' + className) ? {} : null) } },
    isDialogOpen: () => dialog,
    activeSessionId: 'a', focusSessionView: (entry) => entry.terminal.focus(),
    openSessions: new Map([['a', { terminal: { focus: () => { taken = true; } } }]]),
  } });
  return taken;
}

test('a repaint of the sidebar leaves the focus in a dialog, History and the process view', () => {
  for (const name of ['modal-overlay', 'add-project-overlay', 'gg-overlay', 'process-view-overlay', 'open-failure']) assert.equal(takesFocusFrom(name), false, name);
  assert.equal(takesFocusFrom('session-item', { dialog: true }), false, 'while any dialog is open, wherever the focus is');
  assert.equal(takesFocusFrom('settings', { tag: 'SELECT' }), false, 'a list to choose from is a field too');
  assert.equal(takesFocusFrom('session-item'), true, 'from a row it goes back to the terminal');
});

test('every dialog of the page counts as open: New Session, Resume Session, a schedule and the rest', () => {
  const block = cut('public/quick-switcher.js', 'const QUICK_SWITCH_DIALOGS =', ".task-confirm-overlay';", { includeEnd: true })
    + cut('public/dialogs.js', '/** Is a dialog up?', 'async function showNewSessionDialog(project) {');
  let there = null;
  const ctx = load(block, { file: 'public/dialogs.js', globals: {
    document: { querySelector: (list) => (list.split(', ').includes('.' + there) ? {} : null) },
  } });
  assert.equal(ctx.isDialogOpen(), false);
  for (there of ['modal-overlay', 'add-project-overlay', 'new-session-overlay', 'task-confirm-overlay']) assert.equal(ctx.isDialogOpen(), true, there);
});
