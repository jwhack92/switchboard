'use strict';
// A menu is used with the keys alone. public/menu-keys.js and the menu of
// public/projects-view.js as they ship, in a small page.

const test = require('node:test');
const assert = require('node:assert/strict');

const { cut, load } = require('../test-support/source-cut');
const { keyPage } = require('../test-support/key-page');

const KEYS = cut('public/menu-keys.js', 'function holdMenuKeys(');
const MENUS = cut('public/projects-view.js', 'function closeContextMenu()', '/**\n * Every folder a terminal can open in');

function boot() {
  const page = keyPage();
  const calls = [];
  // The label of a row is all of its markup that counts here.
  const createElement = page.document.createElement;
  page.document.createElement = (tag) => {
    const el = createElement(tag);
    Object.defineProperty(el, 'innerHTML', { set(html) { el.text = /ctx-label">([^<]*)/.exec(html)?.[1] || ''; } });
    return el;
  };
  const app = load(`let openCtxMenu = null;\n${KEYS}\n${MENUS}`, {
    file: 'public/projects-view.js',
    globals: {
      ...page.globals,
      setTimeout: (cb) => cb(),
      escapeHtml: String,
      PICONS: { chevronRight: () => '' },
      ignoreHeldKey: () => {},
      restoreFocusAfterAppDialog: (previous) => previous.focus(),
    },
  });
  const button = page.make('button', { className: 'more', attrs: { ':focus-visible': '' } });
  // The page knows no pseudo-classes: a button that has the focus here got it with a key.
  button.matches = (list) => list.includes('button:focus-visible') || list === '.more';
  const does = (name) => ({ label: name, onClick: () => calls.push(name) });
  const open = () => app.showContextMenu([
    does('Rename'), { sep: true }, { label: 'Off', disabled: true },
    { label: 'New session', submenu: [does('Claude'), does('Terminal')] }, does('Remove'),
  ], { anchor: button });
  const at = () => page.document.activeElement.textContent;
  return { ...page, app, calls, button, open, at };
}

test('opened with a key it starts at the first item, and the arrows go round past what cannot be chosen', () => {
  const { button, open, at, press } = boot();
  button.focus();
  open();
  assert.equal(at(), 'Rename');
  press('ArrowDown');
  assert.equal(at(), 'New session');
  press('ArrowDown');
  press('ArrowDown');
  assert.equal(at(), 'Rename');
  press('ArrowUp');
  assert.equal(at(), 'Remove');
  press('Home');
  assert.equal(at(), 'Rename');
  press('End');
  assert.equal(at(), 'Remove');
});

test('Enter and Space choose, close the menu and give the keyboard back', () => {
  for (const key of ['Enter', ' ']) {
    const { button, open, press, calls, document } = boot();
    button.focus();
    open();
    press(key);
    assert.deepEqual(calls, ['Rename']);
    assert.equal(document.querySelector('.ctx-menu'), null);
    assert.equal(document.activeElement, button);
  }
});

test('the Enter that opened the menu and is still down chooses nothing', () => {
  const { button, open, press, calls, document } = boot();
  button.focus();
  open();
  press('Enter', { repeat: true });
  assert.deepEqual(calls, []);
  assert.ok(document.querySelector('.ctx-menu'));
});

test('Right opens a submenu, Left and Escape close only that one', () => {
  for (const back of ['ArrowLeft', 'Escape']) {
    const { button, open, press, at, document, calls } = boot();
    button.focus();
    open();
    press('ArrowDown');
    const row = document.activeElement;
    assert.equal(row.getAttribute('aria-expanded'), 'false');
    press('ArrowRight');
    assert.equal(at(), 'Claude');
    assert.equal(row.getAttribute('aria-expanded'), 'true');
    press(back);
    assert.equal(document.activeElement, row);
    assert.equal(row.getAttribute('aria-expanded'), 'false');
    assert.equal(document.querySelectorAll('.ctx-menu').length, 1);
    press('Enter');
    press('ArrowDown');
    press('Enter');
    assert.deepEqual(calls, ['Terminal']);
    assert.equal(document.querySelectorAll('.ctx-menu').length, 0);
  }
});

test('Escape and Tab close it, and nothing behind hears the key', () => {
  for (const key of ['Escape', 'Tab']) {
    const { button, open, press, document } = boot();
    const heard = [];
    document.addEventListener('keydown', (e) => heard.push(e.key));
    button.focus();
    open();
    press(key);
    assert.equal(document.querySelector('.ctx-menu'), null);
    assert.equal(document.activeElement, button);
    assert.deepEqual(heard, []);
    press(key);
    assert.deepEqual(heard, [key], 'afterwards the page has its keys again');
  }
});

test('a terminal that takes the focus while the menu is open does not get the arrows', () => {
  const { button, open, press, at, make } = boot();
  const terminal = make('textarea');
  button.focus();
  open();
  press('ArrowDown');
  terminal.focus();
  assert.equal(at(), 'New session');
});

test('opened with the mouse, the first arrow goes to the first item', () => {
  const { open, press, at, document } = boot();
  open();
  assert.equal(document.activeElement, document.querySelector('.ctx-menu'));
  press('ArrowDown');
  assert.equal(at(), 'Rename');
});

test('a screen reader hears a menu with its items', () => {
  const { open, document } = boot();
  open();
  const menu = document.querySelector('.ctx-menu');
  assert.equal(menu.getAttribute('role'), 'menu');
  assert.deepEqual(menu.children.map((el) => el.getAttribute('role')), ['menuitem', 'separator', 'menuitem', 'menuitem', 'menuitem']);
  assert.equal(menu.children[2].getAttribute('aria-disabled'), 'true');
});

test('a list or dialog that opens over the menu gets the keys, and the menu is gone', () => {
  const { button, open, press, make, document, calls } = boot();
  button.focus();
  open();
  const input = make('input', { parent: make('div', { className: 'quick-switch-overlay' }) });
  input.focus();
  assert.equal(document.querySelector('.ctx-menu'), null);
  assert.equal(document.activeElement, input);
  assert.equal(press('Enter').defaultPrevented, false);
  assert.deepEqual(calls, []);
});

test('a menu of a dialog stays when the dialog behind it takes the focus', () => {
  const { app, make, document } = boot();
  const inDialog = make('button', { parent: make('div', { className: 'add-project-overlay' }) });
  inDialog.focus();
  app.showContextMenu([{ label: 'One', onClick: () => {} }], { anchor: inDialog });
  inDialog.focus();
  assert.notEqual(document.querySelector('.ctx-menu'), null);
});

test('going to another session closes the menu, and that session keeps the keyboard', () => {
  const { app, button, open, make, document } = boot();
  const terminal = make('textarea', { parent: make('div', { id: 'terminals' }) });
  app.activeSessionId = 'one';
  button.focus();
  open();
  terminal.focus();
  assert.notEqual(document.querySelector('.ctx-menu'), null, 'a repaint gives the focus to the same one');
  app.activeSessionId = 'two';
  terminal.focus();
  assert.equal(document.querySelector('.ctx-menu'), null);
  assert.equal(document.activeElement, terminal);
});
