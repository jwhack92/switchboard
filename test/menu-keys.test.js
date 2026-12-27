'use strict';
// A menu is used with the keys alone. public/menu-keys.js and the menu of
// public/projects-view.js as they ship, in a small page.

const test = require('node:test');
const assert = require('node:assert/strict');

const { cut, load } = require('../test-support/source-cut');
const { keyPage } = require('../test-support/key-page');

const KEYS = cut('public/dialog-keys.js', '/** What can lie over the page.', 'let dialogNameId') + cut('public/menu-keys.js', 'function holdMenuKeys(');
const MENUS = cut('public/projects-view.js', 'function closeContextMenu()', '/**\n * Every folder a terminal can open in');

function boot({ later = (cb) => cb(), restore = (previous) => previous.focus() } = {}) {
  const page = keyPage();
  const calls = [];
  const elsewhere = [];
  // The label of a row is all of its markup that counts here.
  const createElement = page.document.createElement;
  page.document.createElement = (tag) => {
    const el = createElement(tag);
    Object.defineProperty(el, 'innerHTML', { set(html) { el.text = /ctx-label">([^<]*)/.exec(html)?.[1] || ''; } });
    return el;
  };
  const app = load(`let openCtxMenu = null, submenuTimer = 0;\n${KEYS}\n${MENUS}`, {
    file: 'public/projects-view.js',
    globals: {
      ...page.globals,
      setTimeout: later,
      clearTimeout: () => {},
      escapeHtml: String,
      getComputedStyle: () => ({ gridTemplateColumns: '32px 32px 32px' }),
      PICONS: { chevronRight: () => '' },
      ignoreHeldKey: () => {},
      restoreFocusAfterAppDialog: (previous) => { elsewhere.push(previous); restore(previous); },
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
  return { ...page, app, calls, elsewhere, button, open, at };
}

test('in a grid the arrows go as it looks, and out of it above and below; Left closes from its first column', () => {
  const { app, button, press, document, calls } = boot();
  const dot = (name) => ({ label: name, onClick: () => calls.push(name) });
  button.focus();
  app.showContextMenu([{ label: 'Color', submenu: [dot('None'), { dots: ['a', 'b', 'c', 'd', 'e', 'f'].map(dot) }, dot('Any')] }], { anchor: button });
  const at = () => document.activeElement.textContent;
  const walk = (...keys) => keys.map((key) => { press(key); return at(); });
  assert.deepEqual(walk('ArrowRight', 'ArrowDown', 'ArrowRight', 'ArrowDown', 'ArrowDown', 'ArrowDown'), ['None', 'a', 'b', 'e', 'Any', 'None'], 'three in a row');
  assert.deepEqual(walk('ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowUp'), ['Any', 'f', 'c', 'None']);
  assert.deepEqual(walk('ArrowDown', 'ArrowRight', 'ArrowLeft', 'ArrowLeft'), ['a', 'b', 'a', 'Color']);
  press('ArrowRight'); press('ArrowDown'); press('ArrowRight'); press('Enter');
  assert.deepEqual(calls, ['b']);
});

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

test('the button has gone out of sight under its menu, with its session for one: the keyboard goes where that of a dialog goes', () => {
  const asked = [];
  const { button, open, press } = boot({ restore: (previous) => asked.push(previous) });
  button.focus();
  open();
  button.hidden = true;
  press('Escape');
  assert.deepEqual(asked, [button]);
});

test('letters go to the entry that begins with them, one again and again to the next, and nothing behind hears them', () => {
  let timeStamp = 0;
  const { app, button, press, at, document } = boot();
  const heard = [];
  document.addEventListener('keydown', (e) => heard.push(e.key));
  button.focus();
  app.showContextMenu([{ label: 'Pin' }, { label: 'Mark as unread' }, { label: 'Move away', disabled: true }, { label: 'Message history' }, { label: 'More', submenu: [{ label: 'Mute' }] }], { anchor: button });
  const type = (keys) => { timeStamp += 1000; return [...keys].map((key) => { press(key, { timeStamp: timeStamp += 100 }); return at(); }); };
  assert.deepEqual(type('mmmm'), ['Mark as unread', 'Message history', 'More', 'Mark as unread']);
  assert.deepEqual(type('mes'), ['Message history', 'Message history', 'Message history']);
  assert.deepEqual(type('Mo'), ['More', 'More'], 'not the one that cannot be chosen');
  assert.deepEqual(type('x'), ['More'], 'none begins with it');
  press('ArrowRight');
  assert.deepEqual(type('pm'), ['Mute', 'Mute'], 'in the submenu that has the keyboard');
  assert.deepEqual(heard, []);
});

test('letters: accents and other alphabets, a new word after another key, and Space inside a word', () => {
  let timeStamp = 0;
  const { app, button, press, at, calls, document } = boot();
  const labels = ['Archive', 'Éclair', 'Zu\u0308rich', 'Ändern', 'Журнал', 'Mark as unread', 'Stop', 'Mute', 'Message history'];
  const open = () => { button.focus(); app.showContextMenu(labels.map((label) => ({ label, onClick: () => calls.push(label) })), { anchor: button }); };
  const type = (...keys) => { timeStamp += 1000; for (const key of keys) press(key, { timeStamp: timeStamp += 100 }); return document.querySelector('.ctx-menu') ? at() : 'closed'; };
  open();
  assert.equal(type('e'), 'Éclair', 'a keyboard without the accent');
  assert.equal(type('z', 'ü'), 'Zu\u0308rich', 'a name of a Mac has its accents apart');
  assert.equal(type('z', 'Dead', 'ü'), 'Zu\u0308rich', 'a dead key is not another key');
  assert.equal(type('z', 'u', '\u0308'), 'Zu\u0308rich', 'an accent that comes after its letter');
  assert.equal(type('\u0308'), 'Zu\u0308rich', 'or alone');
  assert.equal(type('ä'), 'Ändern');
  assert.equal(type('ж'), 'Журнал');
  assert.equal(type('m', 'Home', 's'), 'Stop', 'the letter after another key begins a new word');
  assert.equal(type(...'mark as'), 'Mark as unread', 'Space belongs to the word that is typed');
  assert.deepEqual(calls, []);
  assert.equal(type('s', ' '), 'closed', 'where no entry goes on with a space, it chooses');
  open();
  type(...'mark');
  timeStamp += 1000;
  press(' ', { timeStamp });
  assert.deepEqual(calls, ['Stop', 'Mark as unread'], 'and after a pause');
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

test('the button is out of sight when the menu closes: the keyboard goes where it goes after a dialog, and not nowhere', () => {
  const { button, open, press, elsewhere } = boot();
  for (const isSeen of [true, false]) {
    button.focus();
    open();
    button.getClientRects = () => (isSeen ? [{}] : []); // its session went to another window, and the header with it
    press('Escape');
  }
  assert.deepEqual(elsewhere, [button], 'once, for the one that is not seen');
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

test('a screen reader hears whether an entry is ticked', () => {
  const { app, document } = boot();
  app.showContextMenu([{ label: 'Running', checked: true }, { label: 'Pinned', checked: false }, { label: 'By name', checked: true, role: 'menuitemradio' }, { label: 'New window' }], { x: 1, y: 1 });
  assert.deepEqual(document.querySelector('.ctx-menu').children.map((el) => [el.getAttribute('role'), el.getAttribute('aria-checked')]),
    [['menuitemcheckbox', 'true'], ['menuitemcheckbox', 'false'], ['menuitemradio', 'true'], ['menuitem', null]]);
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

test('a submenu stays while the pointer passes over the rows between, and goes when it rests on one', () => {
  const waiting = [];
  const { open, document } = boot({ later: (cb) => waiting.push(cb) });
  open();
  waiting.length = 0;
  const [, , , withSub, last] = document.querySelector('.ctx-menu').children;
  const subs = () => document.querySelectorAll('.ctx-submenu').length;
  withSub.onmouseenter();
  assert.equal(subs(), 1, 'with nothing open there is nothing to wait for');
  last.onmouseenter();
  assert.equal(subs(), 1);
  assert.equal(waiting.length, 1);
  waiting[0]();
  assert.equal(subs(), 0);
});

test('a submenu is inside the window and not over its row', () => {
  const { app } = boot();
  const view = { innerWidth: 600, innerHeight: 500 };
  const row = (left, right, top = 100) => ({ left, right, top, bottom: top + 30 });
  const place = (...args) => ({ ...app.submenuPlace(...args, view) });
  assert.deepEqual(place(row(10, 200), 150, 100), { left: 202, top: 95, height: 484 }, 'right of it');
  assert.deepEqual(place(row(400, 560), 150, 100), { left: 248, top: 95, height: 484 }, 'left of it');
  assert.deepEqual(place(row(210, 410), 320, 100), { left: 272, top: 132, height: 360 }, 'under it');
  assert.deepEqual(place(row(210, 410, 420), 320, 100), { left: 272, top: 318, height: 410 }, 'above it');
  assert.deepEqual(place(row(210, 410, 300), 320, 900), { left: 272, top: 8, height: 290 }, 'too long: it scrolls');
});

test('a menu that opens at the pointer has no entry under it, also in the corner of the window', () => {
  const { app } = boot(); // 800 by 600
  const place = (at, offsetWidth = 200, offsetHeight = 300) => { const menu = { offsetWidth, offsetHeight, style: {} }; app.placeMenu(menu, at); return [menu.style.left, menu.style.top]; };
  assert.deepEqual(place({ x: 100, y: 100 }), ['100px', '100px']);
  assert.deepEqual(place({ x: 100, y: 500 }), ['100px', '292px'], 'beside it: the pointer is at its edge');
  assert.deepEqual(place({ x: 700, y: 100 }), ['592px', '100px'], 'under it');
  assert.deepEqual(place({ x: 700, y: 500 }), ['500px', '292px'], 'left of it, not over it');
});

test('a window that gets smaller: the submenu stays beside its row, and is no higher than the window', () => {
  const { app, button, window, document } = boot();
  button.focus();
  app.showContextMenu([{ label: 'More', submenu: [{ label: 'Fork' }] }], { anchor: button });
  const [menu] = document.querySelectorAll('.ctx-menu');
  menu._keys.enter(menu.children[0]);
  const sub = menu.children[0]._sub;
  assert.equal(sub.style.maxHeight, '584px');
  window.innerHeight = 300;
  app.keepMenuInside();
  assert.equal(sub.style.maxHeight, '284px');
  assert.equal(sub.style.left, '12px');
});

test('a second press on the button closes its menu, and the click after it does not open it again', () => {
  const { app, button, document, window } = boot();
  const matches = button.matches;
  button.matches = (list) => list === 'button:not([aria-pressed])' || matches(list);
  const heard = new Map();
  window.addEventListener = (type, fn) => heard.set(type, fn);
  window.removeEventListener = (type) => heard.delete(type);
  const press = (target) => { const e = { button: 0, target, isPrevented: false, preventDefault() { this.isPrevented = true; } }; app.onCtxPointerDown(e); return e; };
  const click = (detail) => { const e = { detail, isStopped: false, preventDefault() {}, stopImmediatePropagation() { this.isStopped = true; } }; heard.get('click')?.(e); return e.isStopped; };
  const open = (position) => app.showContextMenu([{ label: 'Rename', onClick() {} }], position);
  const isOpen = () => !!document.querySelector('.ctx-menu');

  open({ anchor: button });
  assert.equal(press(button).isPrevented, true, 'the button does not take the keyboard');
  assert.equal(isOpen(), false);
  assert.equal(click(1), true, 'the click of that press is used up');
  assert.equal(click(1), false, 'the next one opens it again');

  open({ anchor: button });
  press(button);
  assert.equal(click(0), false, 'a click made with a key is one of its own');

  open({ anchor: button });
  press(document.body);
  assert.equal(isOpen(), false);
  assert.equal(click(1), false, 'elsewhere the click does what it is for');

  // A row whose menu came with the menu key: a click on it opens the row.
  const row = document.createElement('div');
  row.matches = () => false;
  row.getBoundingClientRect = () => ({ left: 0, top: 0, bottom: 0 });
  open({ anchor: row });
  press(row);
  assert.equal(click(1), false);
});
