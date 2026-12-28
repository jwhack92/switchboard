const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');

// The end of a repaint of the sidebar (public/sidebar.js renderProjects) gives
// the focus back to the terminal, unless the user is busy somewhere else.
const RESTORE = cut('public/sidebar.js', '  // Restore terminal focus after morphdom', '/**\n * What the two "archive all" buttons ask.').replace(/\}\s*$/, '');

/** Did the terminal take the focus from an element inside `className`? */
function takesFocusFrom(className, { tag = 'BUTTON', dialog = false, byKey = false, selected = '' } = {}) {
  let taken = false;
  const body = { tagName: 'BODY', closest: () => null, matches: () => false };
  const at = { tagName: tag, closest: (list) => (list.split(', ').includes((className.startsWith('#') ? '' : '.') + className) ? {} : null), matches: (what) => what === ':focus-visible' && byKey };
  load(`(() => {${RESTORE}})()`, { file: 'public/sidebar.js', globals: {
    document: { body, activeElement: className ? at : body, getSelection: () => ({ isCollapsed: !selected }) },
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

test('a repaint of the sidebar leaves the file panel alone: its keys, and the text selected in it', () => {
  // Every session that writes brings one, with twenty of them every other second.
  assert.equal(takesFocusFrom('#file-panel.open', { tag: 'DIV' }), false);
  assert.equal(takesFocusFrom('#file-panel', { tag: 'DIV' }), true, 'not when it is closed');
  assert.equal(takesFocusFrom('#sidebar-details-card', { tag: 'DIV' }), false, 'nor the details of a session');
});

test('a repaint of the sidebar leaves a button that was reached with the Tab key, and text selected to copy it', () => {
  assert.equal(takesFocusFrom('session-item', { byKey: true }), false, 'its Enter would send what stands in the prompt');
  assert.equal(takesFocusFrom('', { selected: 'the id of the session' }), false, 'its Ctrl+C would interrupt the session');
  assert.equal(takesFocusFrom('session-item', { selected: 'the id of the session' }), true, 'not when a button was clicked since');
  assert.equal(takesFocusFrom(''), true, 'the keyboard that is nowhere goes to the terminal');
});

test('every dialog of the page counts as open: New Session, Resume Session, a schedule and the rest', () => {
  const block = cut('public/quick-switcher.js', 'const QUICK_SWITCH_DIALOGS =', ".task-confirm-overlay';", { includeEnd: true })
    + cut('public/dialogs.js', '/** Is a dialog up?', 'async function showNewSessionDialog(project, ');
  let there = null;
  const ctx = load(block, { file: 'public/dialogs.js', globals: {
    document: { querySelector: (list) => (list.split(', ').includes('.' + there) ? {} : null) },
  } });
  assert.equal(ctx.isDialogOpen(), false);
  for (there of ['modal-overlay', 'add-project-overlay', 'new-session-overlay', 'task-confirm-overlay']) assert.equal(ctx.isDialogOpen(), true, there);
});

test('a click where no row is leaves the keyboard where it is, and ends the typing of a name', () => {
  let press;
  const list = { addEventListener: (_type, fn) => { press = fn; } };
  const el = (selector) => ({ closest: () => null, matches: (list) => list.split(', ').includes(selector) });
  const document = { activeElement: null, getElementById: () => null };
  load(cut('public/sidebar-layout.js', 'const JUMP = ', "sidebarList.addEventListener('click'"), { file: 'public/sidebar-layout.js', globals: { sidebarList: list, document } });
  const isKept = (target, focused) => {
    let kept = false;
    document.activeElement = { matches: (selector) => selector === `.${focused}` };
    press({ target, preventDefault: () => { kept = true; } });
    return kept;
  };
  assert.equal(isKept(el('#sidebar-content'), 'xterm-helper-textarea'), true);
  assert.equal(isKept(el('.older-folders'), 'xterm-helper-textarea'), true, 'between two folders');
  assert.equal(isKept(el('#sidebar-content'), 'cm-content'), true, 'and in the text of a file');
  assert.equal(isKept(el('#sidebar-content'), 'session-rename-input'), false);
  assert.equal(isKept(el('.session-item'), 'xterm-helper-textarea'), false, 'a row takes it itself');
  const button = { closest: (list) => (list.split(', ').includes('.list-switch') ? {} : null), matches: () => false };
  assert.deepEqual([isKept(button, 'xterm-helper-textarea'), isKept(button, 'session-rename-input')], [true, false], 'Active and All too');
});

test('the answer of a search waits while a name is typed in a row, and is another list right after it', () => {
  // Drawn at once, it took the row away: the rest of the name went into the session on screen.
  const block = cut('public/sidebar.js', '  // A row that moves takes the keyboard from the name being typed in it', '  if (hold) {');
  const document = { activeElement: { matches: (selector) => selector === '.session-rename-input' } };
  const page = load(`let shownView = 'all', listBegun = true; const projects = []; function draw(view) { ${block}\n return { hold, sameView }; }`, {
    file: 'public/sidebar.js', globals: { document, SidebarMotion: { isHeld: () => false } },
  });
  const draw = (view) => ({ ...page.draw(view) });
  assert.deepEqual(draw('found'), { hold: true, sameView: true });
  document.activeElement = null;
  assert.deepEqual(draw('found'), { hold: false, sameView: false }, 'drawn as the new list it is');
  assert.deepEqual(draw('found'), { hold: false, sameView: true });
});

test('the first list is drawn whole while the pointer is over the sidebar, and every later one is held', () => {
  // Held to what came before it, the count line alone, it stayed without a folder until the pointer left.
  const block = cut('public/sidebar.js', '  // A row that moves takes the keyboard from the name being typed in it', '  if (hold) {');
  const page = load(`let shownView = null, listBegun = false; function draw(projects) { const view = 'all'; ${block}\n return hold; }`, {
    file: 'public/sidebar.js', globals: { document: { activeElement: null }, SidebarMotion: { isHeld: () => true } },
  });
  assert.equal(page.draw([]), false);
  assert.equal(page.draw([]), false, 'the count line again, before the lists are there');
  assert.equal(page.draw([{}]), false, 'the first list');
  assert.equal(page.draw([{}]), true);
  assert.equal(page.draw([]), true, 'a list that has lost its last folder');
  assert.equal(page.draw([{}]), true, 'and what comes back into it: nothing goes under the pointer');
});
