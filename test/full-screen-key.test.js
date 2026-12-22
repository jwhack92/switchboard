'use strict';
// Full screen (public/full-screen-key.js): F11 also while the keyboard is in a terminal, and
// the program gets it once the action has no key.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { cut, load } = require('../test-support/source-cut');
const { createAppKeys, chordOf } = require('../public/app-keys');

const FILE = 'public/full-screen-key.js';
const TERMINAL = { classList: { contains: (name) => name === 'xterm-helper-textarea' } };

function boot(mac = false) {
  const AppKeys = createAppKeys({ mac });
  let toggled = 0;
  let onKey = null;
  load(fs.readFileSync(path.join(__dirname, '..', FILE), 'utf8'), { file: FILE, globals: {
    AppKeys,
    window: { api: { toggleFullScreen: () => { toggled++; } }, addEventListener: (type, fn, capture) => { assert.deepEqual([type, capture], ['keydown', true]); onKey = fn; } },
  } });
  const press = (more = {}) => {
    const e = { type: 'keydown', key: 'F11', code: 'F11', target: TERMINAL, prevented: false, preventDefault() { this.prevented = true; }, ...more };
    onKey(e);
    return e.prevented;
  };
  return { AppKeys, press, toggled: () => toggled };
}

test('F11 in a terminal is full screen, once for a key that is held', () => {
  const page = boot();
  assert.equal(page.press(), true);
  assert.equal(page.press({ repeat: true }), true);
  assert.equal(page.toggled(), 1);
  assert.equal(page.press({ key: 'F10', code: 'F10' }), false);
  assert.equal(page.toggled(), 1);
});

test('without a key it goes to the program; with another one only that acts; while a new key is asked for none does', () => {
  const page = boot();
  page.AppKeys.use({ 'full-screen': '' });
  assert.equal(page.press(), false);
  assert.equal(page.AppKeys.actionOf({ key: 'F11', code: 'F11', target: TERMINAL }), null, 'the terminal asks the same (terminal-manager.js)');
  page.AppKeys.use({ 'full-screen': 'Ctrl+Shift+KeyU' });
  assert.equal(page.press(), false);
  assert.equal(page.press({ key: 'U', code: 'KeyU', ctrlKey: true, shiftKey: true }), true);
  page.AppKeys.use({});
  page.AppKeys.hold(true);
  assert.equal(page.press(), false);
  assert.equal(page.toggled(), 1);
});

test('a Mac keeps its own key for it', () => {
  const page = boot(true);
  assert.equal(page.press(), false);
  const keys = { key: 'f', code: 'KeyF', ctrlKey: true, metaKey: true };
  assert.equal(chordOf(keys), page.AppKeys.defaultOf('full-screen'));
  assert.equal(page.press(keys), true);
});

test('main: the window that asks changes, and the menu has no key of its own for it, which would act twice', () => {
  const handlers = new Map();
  const win = { full: false, isFullScreen() { return this.full; }, setFullScreen(on) { this.full = on; } };
  const page = {};
  load(cut('main.js', "ipcMain.handle('toggle-full-screen'", '// ── The sessions of the last run'), { file: 'main.js', globals: {
    ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
    BrowserWindow: { fromWebContents: (sender) => (sender === page ? win : null) },
  } });
  const ask = (sender) => handlers.get('toggle-full-screen')({ sender });
  ask(page);
  assert.equal(win.full, true);
  ask(page);
  assert.equal(win.full, false);
  ask({}); // closed meanwhile
  assert.doesNotMatch(cut('main.js', 'function buildMenu() {', '// --- Session cache helpers ---'), /role: 'togglefullscreen'/);
});
