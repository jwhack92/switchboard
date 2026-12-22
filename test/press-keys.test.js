'use strict';
// A row that is no button is pressed with Enter and Space, and a part of the
// page that is drawn anew leaves the keyboard where it was.
// public/press-keys.js as it ships, in a small page.

const test = require('node:test');
const assert = require('node:assert/strict');

const { cut, load } = require('../test-support/source-cut');
const { keyPage } = require('../test-support/key-page');

function boot() {
  const page = keyPage();
  const calls = [];
  const app = load(cut('public/press-keys.js', 'function pressable('), {
    file: 'public/press-keys.js',
    globals: { ...page.globals, ignoreHeldKey: () => calls.push('held key') },
  });
  return { ...page, app, calls };
}

test('Enter and Space click the row once, however long they are held', () => {
  for (const key of ['Enter', ' ']) {
    const { app, make, press, calls } = boot();
    const row = app.pressable(make('div'), { label: 'Harbor', expanded: false });
    row.onclick = () => calls.push('click');
    row.focus();
    assert.equal(press(key).defaultPrevented, true);
    press(key, { repeat: true });
    assert.deepEqual(calls, ['held key', 'click']);
    assert.deepEqual([row.getAttribute('role'), row.getAttribute('aria-label'), row.getAttribute('aria-expanded')], ['button', 'Harbor', 'false']);
  }
});

test('a real button, a field and a shortcut in the row keep their keys', () => {
  const { app, make, press, calls } = boot();
  const row = app.pressable(make('div'));
  row.onclick = () => calls.push('click');
  const field = make('input', { parent: row });
  field.focus();
  assert.equal(press(' ').defaultPrevented, false);
  row.focus();
  assert.equal(press('Enter', { ctrlKey: true }).defaultPrevented, false);
  assert.deepEqual(calls, []);
});

/** The list as it is drawn: a checkbox for each name. */
function draw({ make }, list, names) {
  for (const old of [...list.children]) old.remove();
  return names.map((name) => make('input', { parent: list, className: 'todo', attrs: { 'aria-label': name } }));
}

test('drawn again, the same thing has the keyboard, also at another place', () => {
  const page = boot();
  const list = page.make('div');
  draw(page, list, ['paint', 'dig', 'pour'])[1].focus();
  const back = page.app.rememberFocus(list);
  const now = draw(page, list, ['new', 'paint', 'dig', 'pour']);
  assert.equal(page.document.activeElement, page.document.body);
  back();
  assert.equal(page.document.activeElement, now[2]);
});

test('what is gone leaves the keyboard to what moved up, or to the last one', () => {
  for (const [at, expected] of [[1, 'pour'], [2, 'dig']]) {
    const page = boot();
    const list = page.make('div');
    const names = ['paint', 'dig', 'pour'];
    draw(page, list, names)[at].focus();
    const back = page.app.rememberFocus(list);
    draw(page, list, names.filter((_, i) => i !== at));
    back();
    assert.equal(page.document.activeElement.getAttribute('aria-label'), expected);
  }
});

test('a field that has the keyboard by then keeps it, and so does what is elsewhere', () => {
  const page = boot();
  const list = page.make('div');
  const terminal = page.make('textarea');
  draw(page, list, ['paint'])[0].focus();
  const back = page.app.rememberFocus(list);
  draw(page, list, ['paint']);
  terminal.focus();
  back();
  assert.equal(page.document.activeElement, terminal);
  const nothing = page.app.rememberFocus(list);
  terminal.remove();
  nothing();
  assert.equal(page.document.activeElement, page.document.body);
});

test('a button that is gone once it is pressed leaves the keyboard to what stands there now', () => {
  const page = boot();
  const form = page.make('div');
  page.make('input', { parent: form });
  const more = page.make('button', { parent: form, className: 'more' });
  const field = page.make('textarea', { parent: form });
  field.hidden = true;
  more.focus();
  const back = page.app.rememberFocus(form);
  field.hidden = false;
  more.remove();
  back();
  assert.equal(page.document.activeElement, field);
});
