'use strict';
// F6 and Shift+F6 (public/window-parts.js): which part of the window gets the keyboard next.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { load } = require('../test-support/source-cut');
const { nextPart } = require('../public/window-parts');

test('the parts are gone through in their order and round; from outside of them it begins at an end', () => {
  assert.deepEqual([0, 1, 2].map((at) => nextPart(at, 1, 3)), [1, 2, 0]);
  assert.deepEqual([0, 1, 2].map((at) => nextPart(at, -1, 3)), [2, 0, 1]);
  assert.deepEqual([nextPart(-1, 1, 3), nextPart(-1, -1, 3)], [0, 2], 'the status bar is below all of them');
  assert.deepEqual([nextPart(0, 1, 2), nextPart(1, 1, 2)], [1, 0], 'the list and the terminal: to and fro');
});

/** A window with a list, a terminal and, if asked for, a file panel. */
function boot({ panel = false, terminal = true, list = true } = {}) {
  const document = { activeElement: null };
  const make = (name, { seen = true, children = {} } = {}) => {
    const el = {
      name, tabIndex: 0, isConnected: true, disabled: false, children, getClientRects: () => (seen ? [1] : []),
      contains: (other) => !!other && (other === el || Object.values(children).some((child) => child.contains(other))),
      focus: () => { document.activeElement = el; }, closest: () => null,
      querySelectorAll: (selector) => Object.values(children).filter((child) => !selector.startsWith('.cm-content') || child === editor),
      classList: { contains: (one) => one === 'open' && panel },
    };
    return el;
  };
  const row = make('row');
  const search = make('search');
  const editor = make('editor');
  const text = make('terminal');
  const close = make('close');
  const button = make('button of a page');
  const main = make('main', { children: { button, text } });
  const elements = { sidebar: make('sidebar', { children: { search, row } }), main, 'file-panel': make('panel', { seen: panel, children: { close, editor } }) };
  main.children.panel = elements['file-panel'];
  document.getElementById = (id) => elements[id] || null;
  const entry = { element: { getClientRects: () => (terminal ? [1] : []) } };
  const ctx = load(fs.readFileSync(path.join(__dirname, '..', 'public/window-parts.js'), 'utf8'), { file: 'public/window-parts.js', globals: {
    document, window: { SidebarKeys: { enter: () => { if (list) row.focus(); return list; } } },
    openSessions: new Map([['a', entry]]), activeSessionId: 'a', focusSessionView: () => text.focus(),
    getComputedStyle: () => ({ visibility: 'visible' }),
  } });
  return { at: () => document.activeElement?.name, go: (step) => { ctx.window.WindowParts.go(step); return document.activeElement?.name; }, text, editor, close, document };
}

test('from the terminal to the list and back', () => {
  const page = boot();
  page.text.focus();
  assert.deepEqual([page.go(1), page.go(1), page.go(-1), page.go(-1)], ['row', 'terminal', 'row', 'terminal']);
});

test('the file panel comes after the terminal, and has the keyboard where it was there', () => {
  const page = boot({ panel: true });
  page.text.focus();
  assert.equal(page.go(1), 'editor');
  page.close.focus();
  assert.deepEqual([page.go(1), page.go(1), page.go(1)], ['row', 'terminal', 'close']);
  assert.equal(page.go(-1), 'terminal');
  page.close.isConnected = false;
  assert.equal(page.go(1), 'editor', 'what had it is gone');
});

test('without a session on screen the page has it, and a list without a row leaves it to the rest of the sidebar', () => {
  const page = boot({ terminal: false });
  page.document.activeElement = null;
  assert.deepEqual([page.go(1), page.go(1)], ['row', 'button of a page']);
  const empty = boot({ list: false });
  empty.text.focus();
  assert.deepEqual([empty.go(1), empty.go(1)], ['search', 'terminal']);
});
