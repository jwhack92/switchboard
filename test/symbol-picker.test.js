'use strict';
// public/symbol-picker.js: the list over the text, its keys, and the way back.

const test = require('node:test');
const assert = require('node:assert/strict');
const { Element } = require('../test-support/fake-page');
const { open, filter } = require('../public/symbol-picker');

const ITEMS = ['Boat', 'sail', 'readFile', 'read', 'thread', '<b>x</b>'].map((name, i) => ({ name, kind: 'function', depth: i ? 1 : 0, from: i * 10 }));

function picker({ items = ITEMS, current = 1, note = '' } = {}) {
  const page = { shown: [], back: 0, kept: 0, focused: null };
  const body = new Element('body');
  const document = {
    body, get activeElement() { return page.focused || body; },
    createElement: (tag) => { const el = new Element(tag); el.focus = () => { page.focused = el; }; return el; },
  };
  const container = body.appendChild(new Element());
  const editor = container.appendChild(document.createElement('div'));
  editor.focus();
  const view = open({ container, toolbar: { el: new Element() } }, { document, source: {
    items, current, note, show: ({ name }) => page.shown.push(name), keep: () => { page.kept += 1; }, back: () => { page.back += 1; } } });
  const input = view.el.querySelector('.symbol-input');
  return Object.assign(page, {
    view, editor, input,
    key: (key, more) => input.emit('keydown', { key, ...more }),
    type: (text) => { input.value = text; input.emit('input'); },
    rows: () => view.el.all('.symbol-name').map((el) => el.textContent),
    selected: () => view.el.all('.selected').map((el) => el.children[0].textContent).join(),
    status: () => view.el.querySelector('.symbol-status').textContent,
  });
}

test('it opens at the symbol the user is in, and the text does not move for that', () => {
  const page = picker();
  assert.deepEqual([page.focused === page.input, page.rows().length, page.selected(), page.shown], [true, 6, 'sail', []]);
  assert.equal(page.input.attributes['aria-activedescendant'], page.view.el.all('.selected')[0].id);
  assert.ok(page.view.el.all('.symbol-name').every((el) => !el.innerHTML), 'a name is text');
});

test('typing narrows it down, the best one first shown; Enter stays there', () => {
  const page = picker();
  page.type('read');
  assert.deepEqual([page.rows(), page.selected(), page.shown], [['readFile', 'read', 'thread'], 'read', ['read']]);
  page.key('ArrowDown');
  assert.equal(page.shown.at(-1), 'thread');
  page.key('Enter', { repeat: true });
  assert.equal(page.view.isOpen, true);
  page.key('Enter');
  assert.deepEqual([page.view.isOpen, page.kept, page.back], [false, 1, 0]);
});

test('Escape goes back to where the user was, and the keyboard too', () => {
  const page = picker();
  page.key('PageDown');
  assert.equal(page.shown.length, 1);
  page.key('Escape');
  assert.deepEqual([page.view.isOpen, page.back, page.focused === page.editor], [false, 1, true]);
  const still = picker();
  still.key('Escape');
  assert.equal(still.back, 0, 'nothing had moved');
});

test('Enter without a choice goes to the one it opened at; a click to its own', () => {
  const page = picker();
  page.key('Enter');
  assert.deepEqual([page.shown, page.kept], [['sail'], 1]);
  const other = picker();
  other.view.el.all('.symbol-row')[2].click();
  assert.deepEqual([other.shown, other.view.isOpen], [['readFile'], false]);
});

test('without any, or without a fitting one, it says so', () => {
  const page = picker({ items: [], current: -1, note: 'Only up to line 5: the file is long.' });
  assert.equal(page.status(), 'No functions, classes or headings found in this file. Only up to line 5: the file is long.');
  page.key('Enter');
  assert.equal(page.view.isOpen, true);
  const some = picker();
  some.type('zzz');
  assert.equal(some.status(), 'Nothing with that name.');
  some.type('');
  assert.deepEqual([some.rows().length, some.selected()], [6, 'sail']);
});

test('all words count, in any order; letters in order when no name has the words', () => {
  const names = (typed) => filter(ITEMS, typed).rows.map(({ name }) => name);
  assert.deepEqual(names('file read'), ['readFile']);
  assert.deepEqual(names('rdfl'), ['readFile']);
  assert.deepEqual(names('<b>'), ['<b>x</b>']);
  assert.deepEqual(filter([], 'x'), { rows: [], best: -1 });
});

test('any sign can be typed, also one that a name does not begin with', () => {
  const items = ['a_b', 'x-é', 'k #1', '(q)', 'tail😀'].map((name) => ({ name }));
  for (const [typed, name] of [['_b', 'a_b'], ['-é', 'x-é'], ['é', 'x-é'], ['#1', 'k #1'], ['q)', '(q)'], ['😀', 'tail😀']]) {
    const { rows, best } = filter(items, typed);
    assert.equal(rows[best].name, name);
  }
});

test('the field is under the toolbar the first time too: its place is measured from the viewer', () => {
  const page = { focused: null };
  const body = new Element('body');
  const document = { body, activeElement: body, createElement: (tag) => Object.assign(new Element(tag), { focus() { page.focused = this; } }) };
  const container = body.appendChild(new Element());
  const toolbar = new Element();
  // Until the viewer has the class, the browser measures from an element further out.
  Object.defineProperties(toolbar, { offsetTop: { get: () => (container.classList.contains('has-symbol-picker') ? 0 : 140) }, offsetHeight: { get: () => 36 } });
  const view = open({ container, toolbar: { el: toolbar } }, { document, source: { items: ITEMS, current: 0, note: '', show() {}, keep() {}, back() {} } });
  assert.equal(view.el.style.top, '36px');
});
