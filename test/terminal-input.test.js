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
    handleWindowShortcut: global.handleWindowShortcut, AppKeys: global.AppKeys };
  global.window = {};
  global.isSessionNavKey = () => false;
  global.handleQuickSwitchKey = () => false;
  global.handleWindowShortcut = () => false;
  global.AppKeys = require('../public/app-keys').createAppKeys();
  try {
    let handler;
    let plain = false;
    setupTerminalKeyBindings({ attachCustomKeyEventHandler: (fn) => { handler = fn; }, input: (data) => sent.push(data) },
      { querySelector: () => null }, { isPlainTerminal: () => plain });
    assert.equal(handler(enter({ ctrlKey: true })), false);
    assert.equal(handler(enter({ ctrlKey: true, type: 'keyup' })), false);
    plain = true;
    handler(enter({ ctrlKey: true }));
    // Through the terminal, as any key: it goes down to the line that is typed in.
    assert.deepEqual(sent, ['\x1b[13;5u', '\x1b[13;2u']);
    handler({ ...kd(), preventDefault() {} });
    assert.equal(sent.at(-1), ' ', 'the Space of push-to-talk too');
  } finally {
    global.window = saved.window;
    global.isSessionNavKey = saved.isSessionNavKey;
    global.handleQuickSwitchKey = saved.handleQuickSwitchKey;
    global.handleWindowShortcut = saved.handleWindowShortcut;
    global.AppKeys = saved.AppKeys;
  }
});

// ── Ctrl+C, Ctrl+V and Ctrl+F by the key, not by the letter ───────────
function keyboard(selection = '') {
  const done = [];
  let handler = null;
  const terminal = {
    attachCustomKeyEventHandler: (fn) => { handler = fn; },
    hasSelection: () => !!selection,
    getSelection: () => selection,
    clearSelection: () => { selection = ''; },
  };
  const names = { handleQuickSwitchKey: () => false, handleWindowShortcut: () => false, AppKeys: require('../public/app-keys').createAppKeys(), isSessionNavKey: () => false,
    gridViewActive: false, copyText: (text) => done.push(`copy ${text}`), window: { api: {} } };
  const before = Object.fromEntries(Object.keys(names).map((name) => [name, globalThis[name]]));
  Object.assign(globalThis, names);
  setupTerminalKeyBindings(terminal, { querySelector: () => null }, { onFind: () => done.push('find') });
  return {
    done,
    press: (key, code) => handler(kd({ key, code, keyCode: 0, ctrlKey: true })) ? 'to the program' : 'ours',
    restore: () => Object.assign(globalThis, before),
  };
}

test('Ctrl+C copies with Caps Lock on and on a Russian keyboard, and Ctrl+F and Ctrl+V work too', () => {
  for (const [c, f, v] of [['c', 'f', 'v'], ['C', 'F', 'V'], ['\u0441', '\u0430', '\u043c']]) {
    const k = keyboard('text');
    try {
      assert.equal(k.press(c, 'KeyC'), 'ours');
      assert.equal(k.press(f, 'KeyF'), 'ours');
      assert.equal(k.press(v, 'KeyV'), 'ours');
      assert.deepEqual(k.done, ['copy text', 'find']);
    } finally { k.restore(); }
  }
});

test('where a Latin letter is on another key, the letter counts', () => {
  const k = keyboard('text');
  // Dvorak: the key named KeyC types "j".
  try { assert.equal(k.press('j', 'KeyC'), 'to the program'); } finally { k.restore(); }
});

test('Ctrl+C after a copy goes to the program', () => {
  const k = keyboard('text');
  try {
    assert.equal(k.press('c', 'KeyC'), 'ours');
    assert.equal(k.press('c', 'KeyC'), 'to the program');
    assert.deepEqual(k.done, ['copy text']);
  } finally { k.restore(); }
});
