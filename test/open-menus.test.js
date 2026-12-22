'use strict';
// The keys of the menu of the + buttons, and closing the small menus when
// something opens over the page (public/open-menus.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

function boot() {
  const page = { at: 'terminal', heard: new Set(), closed: [] };
  const element = (name) => ({ name, focus() { page.at = this; } });
  const entries = ['Claude', 'Configure', 'Saved prompt', 'Terminal'].map(element);
  page.button = element('+');
  page.menu = {
    isConnected: true, remove() { this.isConnected = false; },
    querySelectorAll: () => entries, querySelector: () => entries[0],
  };
  const ctx = vm.createContext({
    document: { get activeElement() { return page.at; }, querySelectorAll: () => (page.menu.isConnected ? [page.menu] : []) },
    window: { addEventListener: (_type, fn) => page.heard.add(fn), removeEventListener: (_type, fn) => page.heard.delete(fn) },
    closeContextMenu: () => page.closed.push('context'), closeTaskPopover: () => page.closed.push('tasks'), closeMoveMenu: () => page.closed.push('move'),
  });
  vm.runInContext(read('public/open-menus.js'), ctx);
  ctx.newSessionMenuKeys(page.menu, page.button);
  page.ctx = ctx;
  page.press = (key) => {
    const e = { key, preventDefault() { this.kept = true; }, stopPropagation() {} };
    for (const fn of [...page.heard]) fn(e);
    return !!e.kept;
  };
  return page;
}

test('the menu of a + button is gone through with the arrows, and Escape goes back to the button', () => {
  const page = boot();
  assert.equal(page.at.name, 'Claude');
  page.press('ArrowDown'); page.press('ArrowDown');
  assert.equal(page.at.name, 'Saved prompt');
  page.press('ArrowUp'); page.press('ArrowUp'); page.press('ArrowUp');
  assert.equal(page.at.name, 'Terminal');
  assert.equal(page.press('Enter'), false, 'the browser presses the entry');
  assert.equal(page.press('Escape'), true);
  assert.equal(page.menu.isConnected, false);
  assert.equal(page.at, page.button);
  assert.equal(page.heard.size, 0);
});

test('when the terminal has taken the focus back, its arrows are its own, and Escape still closes the menu', () => {
  const page = boot();
  page.at = { name: 'terminal' };
  assert.equal(page.press('ArrowDown'), false);
  assert.equal(page.press('Escape'), true, 'it does not interrupt the session');
  assert.equal(page.menu.isConnected, false);
});

test('Tab leaves the menu from its button on, and a menu that is gone keeps no key', () => {
  const page = boot();
  assert.equal(page.press('Tab'), false);
  assert.equal(page.at, page.button);
  assert.equal(page.menu.isConnected, false);
  assert.equal(page.press('Escape'), false);
  assert.equal(page.heard.size, 0);
});

test('all small menus close together', () => {
  const page = boot();
  page.ctx.closeOpenMenus();
  assert.equal(page.menu.isConnected, false);
  assert.deepEqual(page.closed, ['context', 'tasks', 'move']);
});
