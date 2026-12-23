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

test('in the list it can be called otherwise than in the line', () => {
  const { UndoList, show } = bootNotes();
  show({ text: '“Morning” is saved', ms: 6000, action: { label: 'Undo', run() {}, what: 'Replaced the start set “Morning”' } });
  assert.deepEqual(UndoList.actions().map(({ name }) => name), ['Undo: Replaced the start set “Morning”']);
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
  UndoList.add({ text: 'first line', run() {}, one: 'taken', still: null });
  UndoList.add({ text: 'second line', run() {}, one: 'taken', still: null });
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

function bootChange({ reload = () => {} } = {}) {
  const seen = { notes: [], api: [], alerts: [] };
  const answers = {};
  const call = (name) => async (...args) => { seen.api.push([name, ...args]); return answers[name]; };
  const sessionMap = new Map();
  const tree = { projects: [] };
  const page = load(read('change-undo.js'), { file: 'public/change-undo.js', globals: {
    sessionMap, loadProjects: async () => reload(), refreshSidebar() {}, archivedName: ({ name, aiTitle }) => name || aiTitle, whereName: (projectId) => projectId || '',
    cachedProjectTreeAll: tree, showStatusNote: (note) => seen.notes.push(note), alertDialog: async (text) => { seen.alerts.push(text); },
    window: { api: { renameSession: call('rename'), setSessionAssignment: call('assign'), setSessionLabels: call('labels'), updateProject: call('project'), updateTrack: call('track'), editPlanItem: call('line') } },
  } });
  return { page, seen, answers, sessionMap, tree };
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
  sessionMap.set('b', session);
  await action.run();
  assert.deepEqual([seen.api, session.name, action.still()], [[['rename', 'b', null, 'typed by mistake']], null, false], 'main is told what the Undo takes away');
  // The Undo was a slip itself.
  assert.equal(seen.notes[1].text, 'Renamed “typed by mistake” to “Mend the gate”');
  await seen.notes[1].action.run();
  assert.equal(session.name, 'typed by mistake');
});

test('what another window changed since is read first, and stays', async () => {
  const session = { sessionId: 'a', name: 'slip', projectId: 'q', trackId: null };
  const { page, seen, sessionMap, tree } = bootChange({ reload: () => {
    sessionMap.set('a', { ...session, name: 'newer', projectId: 'r' });
    tree.projects = [{ id: 'p', name: 'Newer', tracks: [{ id: 't', name: 'Newer' }] }];
  } });
  sessionMap.set('a', session);
  tree.projects = [{ id: 'p', name: 'Slip', tracks: [{ id: 't', name: 'Slip' }] }];
  page.noteRenamed(session, null);
  page.noteSessionMoved(session, { projectId: null, trackId: null }, 'Quay');
  page.noteProjectRenamed('p', 'Harbor', 'Slip');
  page.noteTrackRenamed('t', 'Build', 'Slip');
  for (const { action } of [...seen.notes]) {
    assert.equal(action.still(), true);
    session.name = 'slip';
    await action.run();
    assert.equal(action.still(), false);
    sessionMap.set('a', session);
    tree.projects = [{ id: 'p', name: 'Slip', tracks: [{ id: 't', name: 'Slip' }] }];
  }
  assert.deepEqual([seen.api, seen.alerts.length, seen.notes.length], [[], 4, 4]);
});

test('a session that is gone is not offered', () => {
  const { page, seen, sessionMap } = bootChange();
  const session = { sessionId: 'a', name: 'slip' };
  sessionMap.set('a', session);
  page.noteRenamed(session, null);
  sessionMap.delete('a');
  assert.equal(seen.notes[0].action.still(), false);
});

test('a moved session goes back to its track; when that is gone it is said, and can be tried again', async () => {
  const { page, seen, answers, sessionMap } = bootChange();
  const session = { sessionId: 'a', name: 'A', projectId: 'q', trackId: null };
  sessionMap.set('a', session);
  page.noteSessionMoved(session, { projectId: 'p', trackId: 't' }, 'Quay, General');
  assert.equal(seen.notes[0].text, 'Moved “A” to Quay, General');
  answers.assign = { error: 'This track is not there any more.' };
  await seen.notes[0].action.run();
  assert.deepEqual([seen.alerts, session.projectId, seen.notes.length], [['This track is not there any more.'], 'q', 2]);
  answers.assign = { ok: true };
  await seen.notes[1].action.run();
  assert.deepEqual([seen.api.at(-1), session.projectId, session.trackId], [['assign', 'a', 'p', 't'], 'p', 't']);
  assert.equal(seen.notes[1].action.still(), false, 'moved on since: not offered');
  assert.equal(seen.notes[2].text, 'Moved “A” to p', 'the Undo can be a slip too');
});

test('labels that were taken off come back; one that was only added says nothing, and one that came since does not matter', async () => {
  const { page, seen, answers, sessionMap } = bootChange();
  const session = { sessionId: 'a', name: 'A', labels: ['red', 'blue'] };
  sessionMap.set('a', session);
  page.noteLabels(session, ['red'], ['red', 'blue']);
  assert.equal(seen.notes.length, 0);
  session.labels = ['new'];
  page.noteLabels(session, ['red', 'blue'], []);
  assert.equal(seen.notes[0].action.still(), true);
  answers.labels = { ok: false, error: 'disk full' };
  await seen.notes[0].action.run();
  assert.deepEqual([seen.api, seen.alerts], [[['labels', 'a', ['red', 'blue'], []]], ['disk full']]);
  session.labels = ['new', 'blue', 'red'];
  assert.equal(seen.notes[0].action.still(), false);
});

test('a corrected line goes back by the place and the key main gave, there and back again', async () => {
  const { page, seen, answers } = bootChange();
  page.noteLineChanged('p', 'todos', 'a', 'better', { line: 3, key: '- better' });
  assert.equal(seen.notes[0].text, 'Changed the line “a”');
  answers.line = { ok: true, line: 4, key: '- a' };
  await seen.notes[0].action.run();
  await seen.notes[1].action.run();
  assert.deepEqual(seen.api, [['line', 'p', 'todos', 3, 'a', '- better'], ['line', 'p', 'todos', 4, 'better', '- a']]);
});
