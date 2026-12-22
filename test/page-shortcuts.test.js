'use strict';
// Cmd/Ctrl+Shift+G, N and O: grid view, new window, tear off. The page's own
// key listener (public/app.js) and the terminal's (public/terminal-manager.js)
// run here as they ship.

const test = require('node:test');
const assert = require('node:assert/strict');

const { cut, load } = require('../test-support/source-cut');

const LISTENER = cut('public/app.js', '  // Global keyboard shortcuts (covers non-terminal focus)', '// Warm up xterm.js renderer so first terminal open is fast')
  .replace(/\}\s*$/, '');
const TERMINAL_KEYS = cut('public/terminal-manager.js', 'function modifiedEnterSequence(e,', "  terminal.attachCustomKeyEventHandler((e) => {");

/** A key as the browser reports it. With Shift, Windows and Linux give the capital letter. */
const press = (key, more = {}) => ({
  type: 'keydown', key, code: 'Key' + key.toUpperCase(), ctrlKey: true, metaKey: false, shiftKey: true, altKey: false, repeat: false,
  target: { matches: () => false, closest: () => null, classList: { contains: () => false } },
  prevented: 0, preventDefault() { this.prevented++; }, ...more,
});
const onMac = (key, more) => press(key, { ctrlKey: false, metaKey: true, ...more });

function boot({ mac = false, dialog = false } = {}) {
  const calls = [];
  const shared = {
    isMac: mac,
    handleQuickSwitchKey: () => false,
    toggleGridView: () => calls.push('grid'),
    window: { api: { newWindow: () => calls.push('new window'), moveSession: (id) => calls.push('tear off ' + id) } },
  };
  let listener;
  load(LISTENER, { file: 'public/app.js', globals: { ...shared,
    document: { addEventListener: (_type, fn) => { listener = fn; } },
    activeSessionId: 'a', openSessions: new Map([['a', {}]]), serializeSession: () => '',
    isDialogOpen: () => dialog,
    moveSessionTo: (id) => calls.push('tear off ' + id), // what fix/tear-off calls in place of the two above
    handleSessionNavKey: () => calls.push('session keys'),
  } });
  const ctx = load(TERMINAL_KEYS + '\n  return handleKey;\n}', { file: 'public/terminal-manager.js', globals: { ...shared,
    isSessionNavKey: () => false, shouldSendSpaceDirectly: () => false, isImeComposing: () => false,
  } });
  const terminal = ctx.setupTerminalKeyBindings({ hasSelection: () => false }, {}, () => 'a');
  return { calls, page: listener, terminal };
}

const ACTIONS = [['g', 'grid'], ['n', 'new window'], ['o', 'tear off a']];

test('the three shortcuts work with the letter in either case, on every system', () => {
  for (const [letter, action] of ACTIONS) {
    for (const key of [letter, letter.toUpperCase()]) {
      for (const mac of [false, true]) {
        const h = boot({ mac });
        const e = (mac ? onMac : press)(key);
        h.page(e);
        assert.deepEqual(h.calls, [action], `${key} mac=${mac}`);
        assert.equal(e.prevented, 1);
      }
    }
  }
});

test('in a terminal, grid view is taken once and kept from the program; the others reach the page', () => {
  for (const key of ['g', 'G']) {
    const h = boot();
    const e = press(key);
    assert.equal(h.terminal(e), false);
    assert.equal(e._handled, true);
    h.page(e);
    assert.deepEqual(h.calls, ['grid'], key);
    assert.equal(h.terminal(press(key, { type: 'keyup' })), false);
    assert.deepEqual(h.calls, ['grid'], 'not again when the key goes up');
  }
  for (const key of ['N', 'O']) assert.equal(boot().terminal(press(key)), true);
});

test('a key held down acts once', () => {
  for (const [letter] of ACTIONS) {
    const h = boot();
    const e = press(letter.toUpperCase(), { repeat: true });
    h.page(e);
    assert.deepEqual(h.calls, [], letter);
    assert.equal(e.prevented, 1);
  }
  const h = boot();
  assert.equal(h.terminal(press('G', { repeat: true })), false);
  assert.deepEqual(h.calls, []);
});

test('behind an open dialog they do nothing', () => {
  for (const [letter] of ACTIONS) {
    const h = boot({ dialog: true });
    h.page(press(letter.toUpperCase()));
    assert.ok(!h.calls.some((call) => call !== 'session keys'), letter);
  }
});

test('the same letters with other modifiers, and a key without a name, are left alone', () => {
  for (const [letter] of ACTIONS) {
    for (const more of [{ shiftKey: false }, { altKey: true }, { ctrlKey: false }, { ctrlKey: false, metaKey: true }]) {
      const h = boot();
      const e = press(letter.toUpperCase(), more);
      h.page(e);
      assert.equal(h.terminal(e), true);
      assert.deepEqual([h.calls, e.prevented], [['session keys'], 0], letter + JSON.stringify(more));
    }
  }
  // Autofill sends a keydown without a key.
  const h = boot();
  h.page(press('x', { key: undefined }));
  assert.deepEqual(h.calls, ['session keys']);
});
