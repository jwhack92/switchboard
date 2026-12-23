'use strict';
// public/terminal-menu.js: what the menu offers, what its rows do, and the text
// without the line breaks of the program. Real: the file and xterm's buffer. The
// menu itself is in menu-keys.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { Terminal } = require('@xterm/xterm');
const { cut, load } = require('../test-support/source-cut');

const FILE = path.join(__dirname, '..', 'public', 'terminal-menu.js');
const LINKS = require('../public/terminal-links');
const { createAppKeys } = require('../public/app-keys');

async function setup(text = '', { cols = 40, rows = 10, mac = false } = {}) {
  const seen = { copied: [], notes: [], typed: [], cleared: 0, pasted: 0, menus: [], searches: 0, clicked: [] };
  const why = {};
  const terminal = new Terminal({ cols, rows, scrollback: 100, allowProposedApi: true });
  // Not opened: a selection needs the page. These stand in for it.
  let selection = null;
  terminal.hasSelection = () => !!selection;
  terminal.getSelection = () => selection?.text || '';
  terminal.getSelectionPosition = () => selection?.at;
  terminal.clearSelection = () => { selection = null; seen.cleared++; };
  terminal.focus = () => { seen.focused = true; };
  const listeners = {};
  Object.defineProperty(terminal, 'element', { value: { addEventListener: (name, fn) => { listeners[name] = fn; } } });
  await new Promise((done) => terminal.write(text, done));
  const session = (id, more) => ({ session: { sessionId: id }, closed: false, terminal, openSearchBar: () => { seen.find = true; }, ...more });
  const entry = session('here');
  const ctx = {
    console, isMac: mac, AppKeys: createAppKeys({ mac }), searchTitlesOnly: false, searchInput: { focus() { seen.inSearch = true; } }, searchBar: { classList: { add() {} } },
    searchTitlesToggle: { click: () => { seen.titlesOff = true; } }, runSearch: () => { seen.searches++; }, clickTab: (name) => seen.clicked.push(name),
    document: { getElementById: () => ({ classList: { remove() {} } }) },
    openSessions: new Map([['here', entry]]), sessionNameOf: (id) => `Name ${id}`, isOwnedElsewhere: () => false,
    copyText: (copied) => { seen.copied.push(copied); }, showCopyNote: (note) => seen.notes.push(note),
    settleScroll: () => {}, isAtBottom: (t) => t.buffer.active.viewportY >= t.buffer.active.baseY,
    showContextMenu: (items, at) => { seen.menus.push({ items, at }); return { querySelector: () => null }; },
    window: {
      SidebarMenu: require('../public/sidebar-menu'),
      api: { platform: 'linux', pasteHere: () => { seen.pasted++; } },
      PromptTyping: { whyNot: (target) => why[target.id] || '', typeText: async (...args) => { seen.typed.push(args); return seen.answer || { typed: true, why: '' }; } },
    },
  };
  vm.runInNewContext(fs.readFileSync(FILE, 'utf8'), ctx, { filename: FILE });
  const api = ctx.window.TerminalMenu;
  const select = (picked, at = { start: { x: 0, y: 0 }, end: { x: picked.length, y: 0 } }) => { selection = { text: picked, at }; };
  /** The rows from..to, whole or from and to a column. */
  const whole = (from, to, x0 = 0, x1 = cols) => { select('x', { start: { x: x0, y: from }, end: { x: x1, y: to } }); return api.unwrapped(terminal); };
  // Out of the page's realm, or deepEqual takes no list of it.
  const items = (...args) => Array.from(api.itemsFor(entry, ...args));
  const labels = (...args) => items(...args).map((one) => (one.sep ? '-' : one.label));
  /** With those behind "More". */
  const all = (...args) => items(...args).flatMap((one) => (one.label === 'More' ? Array.from(one.submenu) : [one]));
  const behind = () => Array.from(items().at(-1).submenu, (one) => (one.sep ? '-' : one.label));
  const press = (label, ...args) => all(...args).find((one) => one.label === label).onClick();
  const add = (id, more) => ctx.openSessions.set(id, session(id, more));
  return { seen, ctx, why, terminal, entry, listeners, api, select, whole, items, all, behind, labels, press, add };
}
const lines = (...rows) => rows.join('\r\n');

test('only what makes sense now is offered', async () => {
  const page = await setup('hello');
  assert.deepEqual(page.labels(), ['Paste', '-', 'Find', 'More']);
  assert.deepEqual(page.behind(), ['Select all', 'Repaint and save a report']);
  page.select('hello');
  assert.deepEqual(page.labels(), ['Copy', 'Paste', '-', 'Find', 'Search the selection in all sessions', 'More']);
  page.select(' \n ');
  assert.ok(!page.labels().includes('Search the selection in all sessions'), 'blanks are no words');
  page.select('long '.repeat(80));
  assert.ok(!page.labels().includes('Search the selection in all sessions'));
  page.entry.closed = true;
  assert.ok(!page.labels().includes('Paste'));
});

test('the report has the key it has now, not the one it had at first', async () => {
  const page = await setup('hello');
  const hint = () => page.all().find((one) => one.label === 'Repaint and save a report').hint;
  assert.equal(hint(), 'Ctrl+Shift+D');
  page.ctx.AppKeys.use({ 'terminal-report': 'F9' });
  assert.equal(hint(), 'F9');
  page.ctx.AppKeys.use({ 'terminal-report': '' });
  assert.equal(hint(), '');
});

test('to the end, and clear the scrollback: the screen and the size of the scrollback stay', async () => {
  const page = await setup(Array.from({ length: 30 }, (_, i) => `row ${i}`).join('\r\n'));
  assert.deepEqual(page.behind(), ['Select all', 'Repaint and save a report', '-', 'Clear the scrollback'], 'what takes something away is the last one, behind a line');
  page.terminal.scrollLines(-5);
  assert.deepEqual(page.labels().slice(-2), ['Scroll to the end', 'More']);
  page.press('Clear the scrollback');
  const { active } = page.terminal.buffer;
  assert.deepEqual([active.baseY, active.length, active.getLine(0).translateToString(true), active.getLine(9).translateToString(true)], [0, 10, 'row 20', 'row 29']);
  assert.equal(page.terminal.options.scrollback, 100);
  assert.deepEqual([page.labels(), page.behind()], [['Paste', '-', 'Find', 'More'], ['Select all', 'Repaint and save a report']]);
});

test('a copy takes the selection away as Ctrl+C does, except on a Mac; a paste goes the way of Ctrl+V', async () => {
  for (const mac of [false, true]) {
    const page = await setup('hello', { mac });
    page.select('hello');
    page.press('Copy');
    assert.deepEqual([page.seen.copied, page.seen.cleared], [['hello'], mac ? 0 : 1]);
    page.press('Paste');
    assert.deepEqual([page.seen.focused, page.seen.pasted], [true, 1]);
  }
});

test('lines that the program broke at the edge are made whole', async () => {
  const page = await setup(lines(
    '\u25cf The keeper of the harbor writes in',
    '  the book each night when the lamps',
    '  are lit.',
    '',
    '  - one point that is long enough for',
    '    two rows',
    '  - another',
    '  short',
    '  lines',
  ));
  assert.equal(page.whole(0, 8), [
    '\u25cf The keeper of the harbor writes in the book each night when the lamps are lit.', '',
    '  - one point that is long enough for two rows', '  - another', '  short', '  lines',
  ].join('\n'));
  assert.equal(page.whole(0, 1, 6, 10), 'keeper of the harbor writes in the book', 'from the middle to the middle');
  assert.equal(page.whole(6, 8), null, 'none was broken: there is nothing else to offer');
  assert.equal(page.whole(0, 1, 0, 0), null, 'nothing of the second row is selected');
  assert.equal(page.whole(0, 0), null);
});

test('a word longer than a row has no blank put into it, and what the terminal wrapped stays whole', async () => {
  const address = 'https://harbor.example/' + 'a'.repeat(50);
  const page = await setup(lines(`  ${address.slice(0, 38)}`, `  ${address.slice(38)}`, '', 'y'.repeat(50) + ' end', '  the rest'));
  assert.equal(page.whole(0, 1), `  ${address}`);
  assert.equal(page.whole(0, 5), [`  ${address}`, '', 'y'.repeat(50) + ' end', '  the rest'].join('\n'));
});

test('code, tables and rows with another indent keep their line breaks', async () => {
  for (const second of ['      deeper and more of it', '\u2502 a table', '2. a second point', '> a quote']) {
    const page = await setup(lines('  a first row that fills nearly all of', second));
    assert.equal(page.whole(0, 1), null, second);
  }
});

test('the selection goes to the prompt of another session that shows one, and is not sent', async () => {
  const page = await setup('hello');
  page.select('hello');
  page.add('busy');
  page.why.busy = 'Session is working.';
  page.add('ended', { closed: true });
  page.add('shell', { session: { sessionId: 'shell', type: 'terminal' } });
  assert.ok(!page.labels().includes('Put at the prompt of'), 'none takes it');
  page.add('free');
  const { submenu } = page.items().find((one) => one.label === 'Put at the prompt of');
  assert.deepEqual(Array.from(submenu, ({ label, disabled, hint }) => [label, disabled, hint]), [['Name busy', true, 'not at its prompt'], ['Name free', false, '']]);
  await submenu[1].onClick();
  const [target, text, options] = page.seen.typed[0];
  assert.deepEqual([target.id, target.entry === page.ctx.openSessions.get('free'), text, options.onScreen], ['free', true, 'hello', false]);
  assert.match(page.seen.notes[0], /Name free.*not sent/);
  page.seen.answer = { typed: false, why: 'The session has ended.' };
  await submenu[1].onClick();
  assert.equal(page.seen.notes[1], 'Nothing was typed into “Name free”. The session has ended.');
});

test('a search takes the words on one line, in the list of sessions and not in titles only', async () => {
  const page = await setup('hello');
  page.select('the pier\r\n  at night ');
  page.ctx.searchTitlesOnly = true;
  page.press('Search the selection in all sessions');
  assert.equal(page.ctx.searchInput.value, 'the pier at night');
  assert.deepEqual([page.seen.clicked, page.seen.titlesOff, page.seen.searches, page.seen.inSearch], [['sessions'], true, 1, true]);
});

test('a right click opens the menu, but not with Shift or in a program that uses the mouse', async () => {
  const page = await setup('hello');
  page.api.attach(page.entry);
  let prevented = 0;
  const click = (more) => page.listeners.contextmenu({ clientX: 5, clientY: 6, shiftKey: false, preventDefault: () => { prevented++; }, ...more });
  click({ shiftKey: true });
  await new Promise((done) => page.terminal.write('\x1b[?1002h', done));
  click();
  assert.deepEqual([page.seen.menus.length, prevented], [0, 0]);
  await new Promise((done) => page.terminal.write('\x1b[?1002l', done));
  click();
  assert.deepEqual([page.seen.menus.length, prevented, { ...page.seen.menus[0].at }], [1, 1, { x: 5, y: 6 }]);
});

test('the link under the pointer is opened, also while something is selected', async () => {
  const page = await setup('see notes.md');
  page.select('see');
  const opened = [];
  const provider = LINKS.createFileLinkProvider(page.terminal, {
    getSession: () => ({ sessionId: 'here' }), resolve: async (refs) => refs.map(() => ({ filePath: '/w/notes.md' })), openFile: (...args) => opened.push(args.slice(0, 2)),
  });
  const [link] = await new Promise((done) => provider.provideLinks(1, done));
  link.activate({});
  assert.deepEqual(opened, [], 'a click at the end of a selection');
  assert.equal(page.labels({ link, event: {} })[0], 'Open file');
  page.press('Open file', { link, event: { clientX: 1, clientY: 1 } });
  assert.deepEqual(opened, [['here', '/w/notes.md']]);
  assert.equal(page.labels({ link: { text: 'https://x.example', activate() {} }, event: {} })[0], 'Open link');
});

test('the Menu key and Shift+F10 open it once, and the program gets neither', () => {
  const opened = [];
  let onKey;
  const ctx = load(cut('public/terminal-manager.js', 'function setupTerminalKeyBindings(', '// Check whether a terminal is scrolled'), {
    file: 'public/terminal-manager.js',
    globals: { isMac: false, window: {}, handleQuickSwitchKey: () => false, handleWindowShortcut: () => false, isSessionNavKey: () => false, modifiedEnterSequence: () => null, shouldSendSpaceDirectly: () => false, gridViewActive: false },
  });
  ctx.setupTerminalKeyBindings({ attachCustomKeyEventHandler: (fn) => { onKey = fn; } }, { querySelector: () => null }, { onMenu: () => opened.push(1) });
  const press = (key, more) => onKey({ type: 'keydown', key, code: key, preventDefault() {}, ...more });
  assert.equal(press('ContextMenu'), false);
  assert.equal(press('F10', { shiftKey: true }), false);
  assert.equal(press('F10', { shiftKey: true, repeat: true }), false);
  assert.equal(press('F10', { shiftKey: true, type: 'keyup' }), false);
  assert.equal(opened.length, 2);
  assert.equal(press('F10'), true);
  assert.equal(press('F10', { shiftKey: true, ctrlKey: true }), true);
  assert.equal(opened.length, 2);
});

test('a selected command goes into a new terminal of the folder: whole, only of a session, and only when it is one line', async () => {
  const page = await setup(lines('  npm run build -- --mode', '  production'), { cols: 30 });
  const put = [];
  page.ctx.window.RunInTerminal = { commandIn: (text) => (text.includes('\n') ? '' : text.trim()), putIntoNew: (...args) => put.push(args) };
  page.entry.session.projectPath = '/work/harbor';
  const has = (...args) => page.labels(...args).includes('Put into a new terminal');
  assert.equal(has(), false, 'nothing is selected');
  page.select('npm test');
  page.press('Put into a new terminal');
  page.select('one\ntwo', { start: { x: 0, y: 5 }, end: { x: 3, y: 6 } });
  assert.equal(has(), false);
  page.select('npm run build -- --mode\n  production', { start: { x: 2, y: 0 }, end: { x: 12, y: 1 } });
  page.press('Put into a new terminal');
  assert.deepEqual(put, [['/work/harbor', 'npm test'], ['/work/harbor', 'npm run build -- --mode production']]);
  // The suggested command under the pointer needs no selection.
  page.ctx.window.RunInTerminal.commandIn = (text) => text;
  page.terminal.clearSelection();
  assert.equal(has({ link: { kind: 'command', text: 'lamp on' } }), true);
  assert.equal(has({ link: { kind: 'file', text: 'lamp.js' } }), false);
  page.entry.session.type = 'terminal';
  page.select('npm test');
  assert.equal(has(), false);
});

test('text put at the prompt of a session that is not on screen is marked there as not sent', async () => {
  const page = await setup('hello');
  const left = [];
  page.ctx.window.UnsentText = { leave: (id) => left.push(id) };
  page.add('other');
  page.select('hello');
  const target = page.items().find((one) => one.label === 'Put at the prompt of').submenu[0];
  await target.onClick();
  page.seen.answer = { typed: false, why: 'x' };
  await target.onClick();
  assert.deepEqual(left, ['other']);
});

test('"Keep in" has what keep-in.js offers for the text with whole lines, and is not there without any', async () => {
  const page = await setup('hello');
  const asked = [];
  let rows = [{ label: 'CLAUDE.md of this folder' }];
  page.ctx.window.KeepIn = { items: (entry, text) => { asked.push([entry === page.entry, text]); return rows; } };
  assert.ok(!page.labels().includes('Keep in'), 'nothing is selected');
  page.select('hello');
  assert.deepEqual(page.items().find(({ label }) => label === 'Keep in').submenu, rows);
  assert.deepEqual(asked, [[true, 'hello']]);
  rows = [];
  assert.ok(!page.labels().includes('Keep in'));
});
