'use strict';
// The keyboard in the Sessions list (public/sidebar-keys.js). What needs a page is
// a check of the smoke run ("the keyboard goes through the list").

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load } = require('../test-support/source-cut');
const { keyPage } = require('../test-support/key-page');
const { placeFor } = require('../public/sidebar-keys');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', 'public', file), 'utf8');

test('Up, Down, Home and End stay inside the list; another key is nobody\'s', () => {
  const to = (key, at, n = 3) => placeFor({ key }, at, n);
  assert.deepEqual([to('ArrowDown', 0), to('ArrowDown', 2), to('ArrowUp', 2), to('ArrowUp', 0), to('Home', 2), to('End', 0)], [1, 2, 1, 0, 0, 2]);
  assert.equal(to('ArrowDown', -1), 0);
  assert.equal(to('x', 1), null);
  assert.equal(to('Home', -1, 0), null, 'an empty list');
});

test('the list keeps the keyboard over a redraw: asked before morphdom, given back after it, ahead of the terminal', () => {
  const js = read('sidebar.js');
  const at = ['SidebarKeys.remember()', 'SidebarKeys.dress(newSidebar)', 'morphdom(sidebarContent', 'if (keepKeyboard()) return;', '// Restore terminal focus'].map((s) => js.indexOf(s));
  assert.ok(at.every((n) => n > 0), String(at));
  assert.deepEqual(at, [...at].sort((a, b) => a - b));
});

/** The file in a page with an empty list. changed(rows): what the page tells its observer of these. */
function boot() {
  const page = keyPage();
  const list = page.make('div', { id: 'sidebar-content' });
  page.document.getElementById = (id) => (id === 'sidebar-content' ? list : null);
  let told = null;
  const outline = (root, selector) => root.querySelectorAll(selector);
  load(read('sidebar-keys.js'), {
    file: 'public/sidebar-keys.js',
    globals: { ...page.globals, module: undefined, SidebarMotion: { outline }, MutationObserver: class { constructor(fn) { told = fn; } observe() {} } },
  });
  return { page, list, keys: page.window.SidebarKeys, changed: (rows) => told(rows.map((target) => ({ target }))) };
}

test('the sessions of one plan are a level under its head, as Left goes', () => {
  const { page, keys } = boot();
  const root = page.make('div', { parent: null });
  const add = (parent, className) => page.make('div', { parent, className, id: className });
  const levels = (box) => {
    const row = add(box, 'session-item');
    const plan = add(box, 'slug-group');
    const head = add(plan, 'slug-group-header');
    const inside = add(add(plan, 'slug-group-sessions'), 'session-item');
    keys.dress(root);
    return [row, head, inside].map((el) => Number(el.getAttribute('aria-level')));
  };
  assert.deepEqual(levels(add(root, 'project-group')), [2, 2, 3]);
  assert.deepEqual(levels(add(root, 'older-folder')), [3, 3, 4]);
});

test('the row on screen is said to be it, and a change of another row does not go through the list', () => {
  const { page, list, changed } = boot();
  const [a, b] = ['a', 'b'].map((id) => page.make('div', { parent: list, className: 'session-item', id }));
  const current = () => [a, b].filter((row) => row.getAttribute('aria-current') === 'true').map((row) => row.id);
  a.classList.add('active');
  changed([a]);
  assert.deepEqual(current(), ['a']);
  a.classList.remove('active');
  b.classList.add('active');
  changed([a, b]);
  assert.deepEqual(current(), ['b']);
  for (const name of ['querySelector', 'querySelectorAll']) list[name] = () => assert.fail('the whole list was looked through');
  a.classList.add('is-running');
  changed([a]);
  assert.deepEqual(current(), ['b']);
});

test('the header of a project on top is a stop of its own: its sessions are a level under it, and Enter opens its page', () => {
  const page = keyPage();
  const list = page.make('div', { id: 'sidebar-content' });
  page.document.getElementById = (id) => (id === 'sidebar-content' ? list : null);
  load(read('sidebar-keys.js'), {
    file: 'public/sidebar-keys.js',
    globals: { ...page.globals, module: undefined, activeSessionId: null, openSessions: new Map(), ignoreHeldKey() {}, SidebarMotion: { outline: (root, selector) => root.querySelectorAll(selector) }, MutationObserver: class { observe() {} } },
  });
  const add = (parent, className, id = '', tag = 'div') => page.make(tag, { parent, className, id });
  const cards = add(list, 'active-cards');
  const opened = [];
  const [one, two] = ['one', 'two'].map((name) => {
    const group = add(cards, 'card-group', `ag-${name}`);
    const head = add(group, 'top-head', `ah-${name}`);
    const goes = add(head, 'card-project', '', 'button');
    goes.tabIndex = -1;
    goes.addEventListener('click', () => opened.push(name));
    const more = add(head, 'project-more-btn', '', 'button');
    const box = add(group, 'group-cards');
    return { head, goes, more, rows: ['a', 'b'].map((id) => add(box, 'session-item', `si-${name}-${id}`)) };
  });
  const pin = add(add(list, 'pinned-lines'), 'session-item', 'si-pin');
  page.window.SidebarKeys.dress(list);
  assert.deepEqual([one.head, one.rows[0], pin].map((el) => el.getAttribute('aria-level')), ['1', '2', '1']);
  assert.equal(one.head.getAttribute('aria-expanded'), null, 'it cannot be folded');

  // Only the header that has the keyboard has its buttons in the way of the Tab key, and never the name.
  const { matches } = one.head;
  one.head.matches = (selector) => selector === ':focus-visible' || matches.call(one.head, selector);
  one.head.focus();
  assert.deepEqual([one.more, one.goes, two.more].map((button) => button.tabIndex), [0, -1, -1]);
  const at = () => page.document.activeElement.id;
  const seen = ['ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowLeft'].map((key) => { page.press(key); return at(); });
  assert.deepEqual(seen, ['si-one-a', 'si-one-b', 'ah-two', 'ah-two', 'si-two-a', 'ah-two', 'si-one-b', 'ah-one']);
  page.press('Enter');
  assert.deepEqual(opened, ['one']);
});
