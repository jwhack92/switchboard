'use strict';
// The line in the status bar (public/status-note.js): how long Undo can be pressed.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { load, ROOT } = require('../test-support/source-cut');
const { keyPage } = require('../test-support/key-page');

function boot(more = {}) {
  const page = keyPage();
  const { document } = page;
  const bar = page.make('div', { attrs: { id: 'status-bar' } });
  document.getElementById = () => ({ insertAdjacentElement: (_where, el) => bar.append(el) });
  const timers = new Map();
  let last = 0;
  const notes = load(fs.readFileSync(path.join(ROOT, 'public/status-note.js'), 'utf8'), {
    file: 'public/status-note.js',
    globals: { ...page.globals, ...more, setTimeout: (fn) => { timers.set(++last, fn); return last; }, clearTimeout: (id) => timers.delete(id) },
  });
  const timeIsUp = () => { const due = [...timers.values()]; timers.clear(); due.forEach((fn) => fn()); };
  return { page, bar, notes, timeIsUp, button: () => bar.querySelector('button') };
}

test('a line does not go while the keyboard is on its button, and goes once it has left', () => {
  const { page, notes, timeIsUp, button } = boot();
  notes.showStatusNote({ text: 'Hid the project', ms: 8000, action: { label: 'Undo', run() {} } });
  button().focus();
  timeIsUp();
  assert.equal(button()?.textContent, 'Undo');
  page.make('button').focus();
  timeIsUp();
  assert.equal(button(), null);
});

test('what SQLite said is put in plain words, with a button for the whole of it', () => {
  const { notes, button } = boot({ plainWords: require('../public/plain-words').plainWords, showRaw: (...args) => shown.push(args) });
  const shown = [];
  notes.showStatusNote({ text: 'The mark was not saved. SqliteError: database is locked', error: true });
  assert.equal(button().textContent, 'Details');
  button().click();
  assert.equal(shown[0][0], 'The mark was not saved. SqliteError: database is locked');
  assert.match(shown[0][1], /^The mark was not saved\. The data of Switchboard is in use/);
});

test('without the keyboard on it, it goes when its time is up', () => {
  const { notes, timeIsUp, button } = boot();
  notes.showStatusNote({ text: 'Hid the project', ms: 8000, action: { label: 'Undo', run() {} } });
  timeIsUp();
  assert.equal(button(), null);
});

test('a press of its button gives the keyboard back to what had it: the button goes', () => {
  const { page, notes, button } = boot();
  const terminal = page.make('textarea');
  terminal.focus();
  let ran = null;
  notes.showStatusNote({ text: 'Window closed', action: { label: 'Open the window again', run: () => { ran = page.document.activeElement; } } });
  const pressed = button();
  pressed.focus();
  pressed.click();
  assert.equal(ran, terminal, 'and before the action, which can want it elsewhere');
  assert.equal(page.document.activeElement, terminal);
});

test('a line that goes in behind one with a button and a time leaves that one its button and its time, and then has its own', () => {
  const { notes, timeIsUp, button } = boot();
  const undo = () => notes.showStatusNote({ text: 'Archived “x”', ms: 6000, action: { label: 'Undo', run() {} } });
  const file = () => notes.showStatusNote({ key: 'claude-file', text: 'Claude opened a.md', ms: 20000, behind: true, action: { label: 'Show', run() {} } });
  undo();
  file();
  assert.equal(button().textContent, 'Undo', 'the button under the pointer stays the same');
  timeIsUp(); // the time of Undo: the covered line has none running
  assert.equal(button()?.textContent, 'Show');
  timeIsUp();
  assert.equal(button(), null);

  // Covered later, it waits again with all of its time.
  file();
  undo();
  timeIsUp();
  assert.equal(button()?.textContent, 'Show');
});

test('a line that goes behind is in front of one that stays, or has nothing to press', () => {
  for (const before of [{ text: 'Window closed', action: { label: 'Open the window again', run() {} } }, { text: 'Saved', ms: 3000 }]) {
    const { notes, button } = boot();
    notes.showStatusNote(before);
    notes.showStatusNote({ text: 'Claude opened a.md', ms: 20000, behind: true, action: { label: 'Show', run() {} } });
    assert.equal(button().textContent, 'Show', before.text);
  }
});

test('clearing a line says whether one was there', () => {
  const { notes } = boot();
  notes.showStatusNote({ key: 'claude-file', text: 'Claude opened a.md', ms: 20000 });
  assert.equal(notes.clearStatusNote('claude-file'), true);
  assert.equal(notes.clearStatusNote('claude-file'), false);
});
