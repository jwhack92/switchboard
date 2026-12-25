'use strict';
// Which keys the terminal and the window take for themselves: the session
// arrows, and Ctrl+Shift+G, N and O. Run from the text that ships: the
// navigation half of public/grid-view.js, setupTerminalKeyBindings and the
// document's keydown listener.
// The arrow part follows upstream 68b7a60.

const test = require('node:test');
const assert = require('node:assert/strict');

const { cut, load } = require('../test-support/source-cut');

const NAV = cut('public/grid-view.js', '// --- Session navigation (Cmd+Shift+[/], Cmd+Arrow) ---', undefined);
const KEYS = cut('public/terminal-manager.js', 'function setupTerminalKeyBindings(', '// Check whether a terminal is scrolled to the bottom');
const DOCUMENT = cut('public/app.js', '  // Global keyboard shortcuts (covers non-terminal focus)', '// Ctrl+wheel over a terminal');

function boot({ covered = false, grid = false, mac = false, dialog = false, rows = ['s9', 's1', 's2'], filtered = false } = {}) {
  const log = [];
  let onKeydown = null;
  const context = load(NAV + KEYS + '{\n' + DOCUMENT, {
    file: 'public/grid-view.js',
    globals: {
      isMac: mac,
      takeViewTurn: () => () => true,
      gridViewActive: grid,
      gridFocusedSessionId: null,
      activeSessionId: 's1',
      sessionOnScreen: () => (covered ? null : 's1'),
      showQuickSwitchNote: (text) => log.push(text),
      sidebarContent: { querySelectorAll: () => rows.map(sessionId => ({ dataset: { sessionId } })) },
      openSessions: new Map(['s1', 's2', 's9'].map(id => [id, { closed: false }])),
      searchMatchIds: null, sidebarFiltered: () => filtered,
      showSession: id => log.push(`show ${id}`),
      focusGridCard: id => log.push(`card ${id}`),
      toggleGridView: () => log.push('grid'),
      handleQuickSwitchKey: () => false,
      handleViewHistoryKey: () => false,
      modifiedEnterSequence: () => null,
      moveSessionTo: (...args) => log.push(['move', ...args]), // session-snapshot.js
      isDialogOpen: () => dialog, closeOpenMenus() {},
      shouldSendSpaceDirectly: () => false,
      window: { ActiveTop: { switchView: () => log.push('list view') }, api: {
        newWindow: () => log.push('new window'),
      } },
      document: { addEventListener: (type, cb) => { onKeydown = cb; } },
    },
  });
  context.navigateGrid = direction => log.push(`grid ${direction}`);
  let onTerminalKey = null;
  context.setupTerminalKeyBindings(
    { attachCustomKeyEventHandler: cb => { onTerminalKey = cb; }, hasSelection: () => false },
    { querySelector: () => null });

  /** Press in a session's terminal: its handler first, then the document's. Returns whether xterm keeps the key. */
  const inTerminal = (e) => {
    const kept = onTerminalKey(e);
    if (e.type === 'keydown') onKeydown(e);
    return kept;
  };
  return { log, inTerminal, elsewhere: e => onKeydown(e) };
}

const XTERM = { tagName: 'TEXTAREA', classList: { contains: name => name === 'xterm-helper-textarea' } };
const key = (name, extra = {}) => ({
  key: name, code: name, type: 'keydown', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false,
  repeat: false, target: XTERM, prevented: false, preventDefault() { this.prevented = true; }, ...extra,
});
/** Ctrl+Shift+letter as Windows reports it: `key` is the capital. */
const chord = (letter, extra) => key(letter, { code: `Key${letter}`, shiftKey: true, ...extra });

test('Ctrl+Left and Ctrl+Right in a terminal are xterm\'s word jump', () => {
  const { log, inTerminal } = boot();
  assert.equal(inTerminal(key('ArrowLeft')), true);
  assert.equal(inTerminal(key('ArrowRight')), true);
  assert.deepEqual(log, [], 'no session switch, not from the document either');
});

test('Ctrl+Up, Ctrl+Down and Ctrl+Shift+brackets still switch sessions from a terminal', () => {
  const { log, inTerminal } = boot();
  assert.equal(inTerminal(key('ArrowDown')), false);
  inTerminal(key('ArrowUp'));
  inTerminal(key(']', { code: 'BracketRight', shiftKey: true }));
  assert.deepEqual(log, ['show s2', 'show s9', 'show s2']);
});

test('the grid keeps all four arrows for moving between cards', () => {
  const { log, inTerminal } = boot({ grid: true });
  assert.equal(inTerminal(key('ArrowLeft')), false);
  inTerminal(key('ArrowDown'));
  assert.deepEqual(log, ['grid left', 'grid down']);
});

test('text fields and editors keep their arrows', () => {
  for (const target of [{ tagName: 'INPUT' }, { tagName: 'TEXTAREA' }, { tagName: 'DIV', isContentEditable: true }]) {
    const { log, elsewhere } = boot();
    for (const name of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) {
      const e = key(name, { target });
      elsewhere(e);
      assert.equal(e.prevented, false);
    }
    assert.deepEqual(log, []);
    elsewhere(key('[', { code: 'BracketLeft', shiftKey: true, target }));
    assert.deepEqual(log, target.isContentEditable ? [] : ['show s9'], 'the bracket chord folds code in the editor, and is not text editing elsewhere');
  }
});

test('a task log, which has no key handler of its own, jumps by word and switches with up and down', () => {
  const { log, elsewhere } = boot();
  elsewhere(key('ArrowLeft'));
  assert.deepEqual(log, []);
  elsewhere(key('ArrowDown'));
  assert.deepEqual(log, ['show s2']);
});

test('elsewhere in the window the arrows switch sessions as before', () => {
  const { log, elsewhere } = boot();
  elsewhere(key('ArrowRight', { target: { tagName: 'BODY' } }));
  assert.deepEqual(log, ['show s2']);
});

test('on the Mac, Cmd+Arrow in a terminal switches sessions as before', () => {
  const { log, inTerminal } = boot({ mac: true });
  assert.equal(inTerminal(key('ArrowRight', { ctrlKey: false, metaKey: true })), false);
  assert.deepEqual(log, ['show s2']);
});

const DONE = { G: 'grid', N: 'new window', O: ['move', 's1', null] };

test('Ctrl+Shift+G, N and O act once, in a terminal and elsewhere, with the capital Windows sends', () => {
  for (const letter of ['G', 'N', 'O']) {
    const a = boot();
    assert.equal(a.inTerminal(chord(letter)), false, 'xterm does not send it to the session');
    assert.equal(a.inTerminal(chord(letter, { type: 'keyup' })), false);
    assert.deepEqual(a.log, [DONE[letter]]);

    const b = boot();
    b.elsewhere(chord(letter, { target: { tagName: 'BODY' } }));
    b.elsewhere(chord(letter.toLowerCase(), { code: `Key${letter}`, target: { tagName: 'BODY' } }));
    assert.deepEqual(b.log, [DONE[letter], DONE[letter]], 'Caps Lock makes no difference');
  }
});

test('a session that another page covers is not moved to a window of its own', () => {
  const { log, elsewhere } = boot({ covered: true });
  elsewhere(chord('O', { target: { tagName: 'BODY' } }));
  assert.deepEqual(log, ['No session is on screen to move']);
});

test('Ctrl+V and Ctrl+F work with Caps Lock on', () => {
  for (const letter of ['V', 'F']) {
    const { log, inTerminal } = boot();
    assert.equal(inTerminal(key(letter, { code: `Key${letter}` })), false, `${letter}: not sent to the session as a control character`);
    // With Shift, V is the program's. F is an action of the app: the views of the list.
    assert.equal(inTerminal(key(letter, { code: `Key${letter}`, shiftKey: true })), letter === 'V');
    assert.deepEqual(log, letter === 'V' ? [] : ['list view']);
  }
});

test('behind an open dialog no key switches the session: its terminal would get what is typed', () => {
  for (const grid of [false, true]) {
    const { log, elsewhere } = boot({ dialog: true, grid });
    elsewhere(key(']', { code: 'BracketRight', shiftKey: true, target: { tagName: 'INPUT' } }));
    elsewhere(key('ArrowDown', { target: { tagName: 'BUTTON' } }));
    assert.deepEqual(log, []);
  }
});

test('behind an open dialog they do nothing', () => {
  for (const letter of ['G', 'N', 'O']) {
    const { log, elsewhere } = boot({ dialog: true });
    elsewhere(chord(letter, { target: { tagName: 'BUTTON' } }));
    assert.deepEqual(log, [], letter);
  }
});

test('holding the chord down does not open a row of windows', () => {
  const { log, inTerminal } = boot();
  inTerminal(chord('N'));
  assert.equal(inTerminal(chord('N', { repeat: true })), false);
  assert.deepEqual(log, ['new window']);
});

test('other chords are left alone: without Shift, with Alt, or another letter', () => {
  const { log, inTerminal } = boot();
  assert.equal(inTerminal(chord('N', { shiftKey: false })), true);
  assert.equal(inTerminal(chord('N', { altKey: true })), true);
  assert.equal(inTerminal(chord('K')), true);
  assert.deepEqual(log, []);
});

test('a session whose row waits for the pointer to leave the list is reached all the same, but not one a filter leaves out', () => {
  const next = (options) => {
    const { log, elsewhere } = boot(options);
    for (let i = 0; i < 2; i++) elsewhere(key('ArrowDown', { target: { tagName: 'BODY', classList: { contains: () => false } } }));
    return log;
  };
  assert.deepEqual(next({ rows: ['s9', 's1'] }), ['show s2', 'show s2']);
  assert.deepEqual(next({ rows: ['s9', 's1'], filtered: true }), ['show s9', 'show s9']);
});
