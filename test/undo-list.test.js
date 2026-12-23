'use strict';
// public/undo-list.js: Undo after its line is gone, and public/change-undo.js: what is put back.

const test = require('node:test');
const strict = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { load, ROOT } = require('../test-support/source-cut');
const { keyPage } = require('../test-support/key-page');

// What the page made has the prototypes of its own context.
const plain = (value) => JSON.parse(JSON.stringify(value));
const assert = { ...strict, equal: strict.equal, deepEqual: (got, wanted, why) => strict.deepEqual(plain(got), plain(wanted), why) };

const read = (file) => fs.readFileSync(path.join(ROOT, 'public', file), 'utf8');

function bootList({ stored = new Map(), undoRemoved = () => {} } = {}) {
  const window = {};
  load(read('undo-list.js'), { file: 'public/undo-list.js', globals: { window, undoRemoved, formatDate: () => 'just now',
    sessionStorage: { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) } } });
  return window.UndoList;
}

/** The line of the status bar with its list. */
function bootNotes() {
  const page = keyPage();
  const bar = page.make('div', { attrs: { id: 'status-bar' } });
  page.document.getElementById = () => ({ insertAdjacentElement: (_where, el) => bar.append(el) });
  const timers = new Map();
  let last = 0;
  const UndoList = bootList();
  const notes = load(read('status-note.js'), { file: 'public/status-note.js',
    globals: { ...page.globals, UndoList, setTimeout: (fn) => { timers.set(++last, fn); return last; }, clearTimeout: (id) => timers.delete(id) } });
  return { bar, UndoList, show: notes.showStatusNote, timeIsUp: () => { const due = [...timers.values()]; timers.clear(); due.forEach((fn) => fn()); } };
}

test('an Undo whose line is gone, or gave its place to another, is in the switcher, the newest first and once', () => {
  const { bar, UndoList, show, timeIsUp } = bootNotes();
  const done = [];
  for (const name of ['one', 'two']) show({ key: 'archived', text: `Archived ${name}`, ms: 6000, action: { label: 'Undo', run: () => done.push(name) } });
  show({ text: 'Started', ms: 6000, action: { label: 'Show', run() {} } });
  timeIsUp();
  assert.equal(bar.querySelector('button'), null);
  assert.deepEqual(UndoList.actions().map(({ name }) => name), ['Undo: Archived two', 'Undo: Archived one']);
  const [, one] = UndoList.actions();
  one.run();
  one.run();
  assert.deepEqual(done, ['one']);
  assert.deepEqual(UndoList.actions().map(({ name }) => name), ['Undo: Archived two']);
});

test('one that says so is not kept', () => {
  const { UndoList, show } = bootNotes();
  show({ text: 'Imported', ms: 6000, action: { label: 'Undo', run() {}, later: false } });
  assert.deepEqual(UndoList.actions(), []);
});

test('taken back in one place it is gone in the other', () => {
  const { bar, UndoList, show } = bootNotes();
  let done = 0;
  const say = () => show({ text: 'Hid it', ms: 6000, action: { label: 'Undo', run: () => { done++; } } });
  say();
  bar.querySelector('button').click();
  assert.deepEqual([done, UndoList.actions()], [1, []]);
  say();
  UndoList.actions()[0].run();
  assert.deepEqual([done, bar.querySelector('button')], [2, null]);
});

test('one with nothing left to take back is not listed, and one that goes on to the one before it is there once', () => {
  const UndoList = bootList();
  let archived = true;
  UndoList.add({ text: 'Archived', run() {}, still: () => archived });
  UndoList.add({ text: 'first line', run() {}, one: 'taken' });
  UndoList.add({ text: 'second line', run() {}, one: 'taken' });
  assert.deepEqual(UndoList.actions().map(({ name }) => name), ['Undo: second line', 'Undo: Archived']);
  archived = false;
  assert.deepEqual(UndoList.actions().map(({ name }) => name), ['Undo: second line']);
  for (let i = 0; i < 40; i++) UndoList.add({ text: String(i), run() {} });
  assert.equal(UndoList.actions().length, 20);
});

test('after a reload there are those that main keeps, and no others', () => {
  const stored = new Map();
  const before = bootList({ stored });
  before.add({ text: 'Archived', run() {} });
  before.add({ text: 'Deleted the track “Build”', run() {}, main: 'u1' });
  const undone = [];
  const [one, ...rest] = bootList({ stored, undoRemoved: (...args) => undone.push(args) }).actions();
  assert.deepEqual([one.name, rest], ['Undo: Deleted the track “Build”', []]);
  one.run();
  assert.deepEqual(undone, [['u1', 'Deleted the track “Build”']]);
  assert.deepEqual(bootList({ stored }).actions(), []);
  assert.deepEqual(bootList({ stored: new Map([['undoList', '{"a":']]) }).actions(), []);
});

function bootChange() {
  const seen = { notes: [], api: [], alerts: [] };
  const answers = {};
  const call = (name) => async (...args) => { seen.api.push([name, ...args]); return answers[name]; };
  const sessionMap = new Map();
  const page = load(read('change-undo.js'), { file: 'public/change-undo.js', globals: {
    sessionMap, loadProjects: async () => {}, refreshSidebar() {}, archivedName: ({ name, aiTitle }) => name || aiTitle,
    showStatusNote: (note) => seen.notes.push(note), alertDialog: async (text) => { seen.alerts.push(text); },
    window: { api: { renameSession: call('rename'), setSessionAssignment: call('assign'), setSessionLabels: call('labels') } },
  } });
  return { page, seen, answers, sessionMap };
}

test('a name comes back, also under another id, and the automatic one as the automatic one', async () => {
  const { page, seen, sessionMap } = bootChange();
  const session = { sessionId: 'a', name: 'typed by mistake', aiTitle: 'Mend the gate' };
  sessionMap.set('a', session);
  page.noteRenamed(session, null);
  const [{ text, action }] = seen.notes;
  assert.equal(text, 'Renamed “Mend the gate” to “typed by mistake”');
  assert.equal(action.still(), true);
  session.sessionId = 'b';
  await action.run();
  assert.deepEqual([seen.api, session.name, action.still()], [[['rename', 'b', null]], null, false]);
});

test('a moved session goes back to its track; when that is gone it is said, and can be tried again', async () => {
  const { page, seen, answers } = bootChange();
  const session = { sessionId: 'a', name: 'A', projectId: 'q', trackId: null };
  page.noteSessionMoved(session, { projectId: 'p', trackId: 't' }, 'Quay, General');
  assert.equal(seen.notes[0].text, 'Moved “A” to Quay, General');
  answers.assign = { error: 'This track is not there any more.' };
  await seen.notes[0].action.run();
  assert.deepEqual([seen.alerts, session.projectId, seen.notes.length], [['This track is not there any more.'], 'q', 2]);
  answers.assign = { ok: true };
  await seen.notes[1].action.run();
  assert.deepEqual([seen.api.at(-1), session.projectId, session.trackId], [['assign', 'a', 'p', 't'], 'p', 't']);
  assert.equal(seen.notes[1].action.still(), false, 'moved on since: not offered');
});

test('labels that were taken off come back; one that was only added says nothing', async () => {
  const { page, seen } = bootChange();
  page.noteLabels({ sessionId: 'a', name: 'A' }, ['red'], ['red', 'blue']);
  assert.equal(seen.notes.length, 0);
  page.noteLabels({ sessionId: 'a', name: 'A' }, ['red', 'blue'], []);
  await seen.notes[0].action.run();
  assert.deepEqual(seen.api, [['labels', 'a', ['red', 'blue'], []]]);
});
