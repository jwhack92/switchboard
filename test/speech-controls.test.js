'use strict';
// The keys and buttons of the voice: Space and Escape in a terminal, the button
// in the status bar, the one that mutes a session in its row.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');

test('typing a space does not silence the voice; holding it to talk and Escape do', () => {
  const body = cut('public/terminal-manager.js', 'function setupTerminalKeyBindings(', '  terminal.attachCustomKeyEventHandler((e) => {');
  let silenced = 0;
  const typed = [];
  const ctx = load(body + '\n  return handleKey;\n}', { file: 'public/terminal-manager.js', globals: {
    isMac: false, isSessionNavKey: () => false, handleWindowShortcut: () => false, isWordJumpKey: () => false,
    modifiedEnterSequence: () => null, isLetterKey: () => false, handleQuickSwitchKey: () => false,
    shouldSendSpaceDirectly: (e) => e.key === ' ', window: { speech: { cancel: () => { silenced++; } } },
  } });
  const handleKey = ctx.setupTerminalKeyBindings({ hasSelection: () => false, input: (text) => typed.push(text) }, {});
  const press = (key, more) => handleKey({ key, type: 'keydown', preventDefault() {}, ...more });
  press(' ');
  assert.equal(silenced, 0, 'an alert of another session would never be heard by somebody who types');
  press(' ', { repeat: true });
  assert.equal(silenced, 1);
  press('Escape');
  assert.equal(silenced, 2);
  assert.deepEqual(typed, [' ', ' ']);
});
