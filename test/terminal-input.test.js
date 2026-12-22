const { test } = require('node:test');
const assert = require('node:assert/strict');

const { shouldSendSpaceDirectly } = require('../public/terminal-manager');

// Build a keydown-like event with sensible defaults (plain Space, no IME).
function kd(overrides = {}) {
  return {
    key: ' ',
    type: 'keydown',
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    shiftKey: false,
    isComposing: false,
    keyCode: 32,
    ...overrides,
  };
}

test('plain Space (no IME) is sent directly to the PTY for push-to-talk key-repeat', () => {
  // The reason the direct-send path exists (#22): xterm's keydown path drops
  // plain Space, breaking Claude Code's "Hold Space to record".
  assert.equal(shouldSendSpaceDirectly(kd()), true);
});

test('Space during IME composition is NOT sent directly (isComposing)', () => {
  // Regression fix: intercepting this Space with preventDefault dropped/mangled
  // the in-progress Hangul syllable. Must defer to xterm's composition helper.
  assert.equal(shouldSendSpaceDirectly(kd({ isComposing: true })), false);
});

test('Space during IME composition is NOT sent directly (keyCode 229 sentinel)', () => {
  // Chromium reports keyCode 229 for keydowns consumed by the IME, and some
  // IMEs do not set isComposing on the committing keystroke.
  assert.equal(shouldSendSpaceDirectly(kd({ keyCode: 229 })), false);
});

test('Space combined with a modifier is not the push-to-talk path', () => {
  assert.equal(shouldSendSpaceDirectly(kd({ ctrlKey: true })), false);
  assert.equal(shouldSendSpaceDirectly(kd({ metaKey: true })), false);
  assert.equal(shouldSendSpaceDirectly(kd({ altKey: true })), false);
  assert.equal(shouldSendSpaceDirectly(kd({ shiftKey: true })), false);
});

test('non-Space keys are never on the direct-send path', () => {
  assert.equal(shouldSendSpaceDirectly(kd({ key: 'a', keyCode: 65 })), false);
});

// ── Enter with a modifier ─────────────────────────────────────────────
const { modifiedEnterSequence, setupTerminalKeyBindings } = require('../public/terminal-manager');
const enter = (overrides) => kd({ key: 'Enter', keyCode: 13, ...overrides });

test('Ctrl+Enter is "send now" (CSI 13;5u) in a Claude session', () => {
  assert.equal(modifiedEnterSequence(enter({ ctrlKey: true }), { mac: false, plainTerminal: false }), '\x1b[13;5u');
});

test('Ctrl+Enter keeps the newline in a plain terminal, and is left alone on macOS', () => {
  assert.equal(modifiedEnterSequence(enter({ ctrlKey: true }), { mac: false, plainTerminal: true }), '\x1b[13;2u');
  assert.equal(modifiedEnterSequence(enter({ ctrlKey: true }), { mac: true, plainTerminal: false }), null);
});

test('Shift+Enter stays a newline everywhere', () => {
  for (const plainTerminal of [false, true]) {
    assert.equal(modifiedEnterSequence(enter({ shiftKey: true }), { mac: false, plainTerminal }), '\x1b[13;2u');
  }
});

test('plain Enter, other modifier mixes and other keys are not taken', () => {
  for (const e of [enter({}), enter({ ctrlKey: true, shiftKey: true }), enter({ ctrlKey: true, altKey: true }),
    enter({ shiftKey: true, metaKey: true }), kd({ key: 'a', ctrlKey: true })]) {
    assert.equal(modifiedEnterSequence(e, { mac: false, plainTerminal: false }), null);
  }
});

test('the key handler sends it once, on keydown, by what the session is at that moment', () => {
  const sent = [];
  const saved = { window: global.window, isSessionNavKey: global.isSessionNavKey, handleQuickSwitchKey: global.handleQuickSwitchKey,
    handleWindowShortcut: global.handleWindowShortcut, isWordJumpKey: global.isWordJumpKey };
  global.window = { api: { sendInput: (id, data) => sent.push([id, data]) } };
  global.isSessionNavKey = () => false;
  global.handleQuickSwitchKey = () => false;
  global.handleWindowShortcut = () => false;
  global.isWordJumpKey = () => false;
  try {
    let handler;
    let plain = false;
    setupTerminalKeyBindings({ attachCustomKeyEventHandler: (fn) => { handler = fn; } },
      { querySelector: () => null }, () => 's1', { isPlainTerminal: () => plain });
    assert.equal(handler(enter({ ctrlKey: true })), false);
    assert.equal(handler(enter({ ctrlKey: true, type: 'keyup' })), false);
    plain = true;
    handler(enter({ ctrlKey: true }));
    assert.deepEqual(sent, [['s1', '\x1b[13;5u'], ['s1', '\x1b[13;2u']]);
  } finally {
    global.window = saved.window;
    global.isSessionNavKey = saved.isSessionNavKey;
    global.handleQuickSwitchKey = saved.handleQuickSwitchKey;
    global.handleWindowShortcut = saved.handleWindowShortcut;
    global.isWordJumpKey = saved.isWordJumpKey;
  }
});
