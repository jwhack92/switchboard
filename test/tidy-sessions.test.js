'use strict';
// The page "Tidy up sessions": what it lists and marks (tidy-sessions.js), what it reads of
// the files (workers/tidy-sessions.js, on real ones), and how rows are filtered, sorted and
// chosen (public/tidy-sessions-model.js). Its wiring is in scripts/smoke/tidy-sessions.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { createTidySessions } = require('../tidy-sessions');
const { pathsOf, measure } = require('../session-delete');
const { indexPaths, measureSession, goneOf } = require('../workers/tidy-sessions');
const { createModel, monthsBefore, deleteQuestion, resultText, reasons } = require('../public/tidy-sessions-model');

const id = (n) => `${String(n).padStart(8, '0')}-1111-4111-8111-111111111111`;

// --- Main ---

function main({ rows = [1, 2, 3], metas = {}, runs = [], elsewhere = {}, ...db } = {}) {
  const seen = { archived: [], takenBack: [], cameOut: [], changed: 0, workers: [] };
  const meta = new Map(Object.entries(metas).map(([n, one]) => [id(n), one]));
  const tidy = createTidySessions({
    claudeDir: '/c', projectsDir: '/c/projects', log: { error() {} },
    runsHere: (one) => runs.map(id).includes(one), elsewhere: () => Object.fromEntries(Object.keys(elsewhere).map((n) => [id(n), {}])),
    archivedNow: (one, is) => { if (is) seen.takenBack.push(one); else seen.cameOut.push(one); }, changed: () => { seen.changed++; },
    createWorker(data) {
      const worker = new EventEmitter();
      Object.assign(worker, { data, asked: [], ended: false, postMessage: (msg) => worker.asked.push(msg), terminate() { worker.ended = true; } });
      seen.workers.push(worker);
      return worker;
    },
    db: {
      getAllMeta: () => meta, getMeta: (one) => meta.get(one) || null,
      getAllCached: () => rows.map((n) => (typeof n === 'number' ? { sessionId: id(n), projectPath: '/w', modified: '2026-01-02T00:00:00Z', messageCount: n, summary: `s${n}` } : n)),
      getCachedFolder: (one) => (rows.some((n) => id(n) === one) ? 'f' : null),
      setArchived: (one, value) => { seen.archived.push([one, value]); meta.set(one, { ...meta.get(one), archived: value }); },
      listProjects: () => [{ id: 'p' }], listPlanLinks: () => [], listSchedules: () => [], listScheduleRuns: () => [], ...db,
    },
  });
  return { tidy, seen, page: new EventEmitter() };
}

test('the list: a name, what the row shows, and none that runs here or in another program', async () => {
  const { tidy, page } = main({
    rows: [1, 2, 3, { sessionId: id(4), summary: 'sum', aiTitle: 'ai', scripted: 1, fileMtime: '2026-01-03T00:00:00Z' }], runs: [2], elsewhere: { 3: true }, metas: { 1: { name: 'Mine', archived: 1, scheduleId: 's' } },
  });
  const { sessions, running } = await tidy.open(page);
  assert.deepEqual(sessions, [
    { id: id(1), name: 'Mine', folder: '/w', used: Date.parse('2026-01-02T00:00:00Z'), messages: 1, archived: true, byProgram: true, marks: [], fileMs: 0 },
    { id: id(4), name: 'ai', folder: '', used: 0, messages: 0, archived: false, byProgram: true, marks: [], fileMs: Date.parse('2026-01-03T00:00:00Z') },
  ]);
  assert.deepEqual(running, [id(2), id(3)], 'what their histories name still counts');
});

test('the marks: pinned, a label, a project that is there, a plan, a schedule and its last runs', async () => {
  const { tidy, page } = main({
    rows: [1, 2, 3, 4, 5, 6, 7, 8],
    metas: { 1: { starred: 1 }, 2: { labels: '["later"]' }, 3: { projectId: 'p' }, 4: { projectId: 'deleted', labels: '[]' }, 8: { labels: '{broken' } },
    listPlanLinks: (project) => (project === 'p' ? [{ sessionId: id(5) }] : []),
    listSchedules: () => [{ lastSessionId: id(6) }, { lastSessionId: null }], listScheduleRuns: () => [{ sessionId: id(6) }, { sessionId: id(7) }],
  });
  const { sessions } = await tidy.open(page);
  assert.deepEqual(sessions.map((one) => one.marks.join()), ['pinned', 'label', 'project', '', 'project', 'schedule', 'schedule', 'label']);
});

test('archive: those that can be, and why the others not; one that is so already is in neither list', () => {
  const { tidy, seen } = main({ rows: [1, 2, 3, 4], metas: { 2: { archived: 1 } }, runs: [3], elsewhere: { 4: true } });
  assert.deepEqual(tidy.archive([id(1), id(2), id(3), id(4), id(9), { bad: 1 }], true), {
    done: [id(1)],
    left: [{ id: id(3), why: 'It is running.' }, { id: id(4), why: 'It is open in another program.' }, { id: id(9), why: 'It is not in the list any more.' }, { id: { bad: 1 }, why: 'It is not in the list any more.' }],
  });
  assert.deepEqual([seen.archived, seen.takenBack, seen.changed], [[[id(1), 1]], [id(1)], 1]);
  assert.deepEqual(tidy.archive([id(1)], false).done, [id(1)]);
  assert.deepEqual([seen.archived.at(-1), seen.takenBack.length, seen.changed], [[id(1), 0], 1, 2]);
  assert.deepEqual(seen.cameOut, [id(1)], 'one that was set aside is so again');
  assert.deepEqual(tidy.archive('all', true), { done: [], left: [] });
});

test('one that runs again can be taken out of the archive: Undo must not leave it there', () => {
  const { tidy } = main({ metas: { 1: { archived: 1 }, 2: { archived: 1 } }, runs: [1], elsewhere: { 2: true } });
  assert.deepEqual(tidy.archive([id(1), id(2)], false), { done: [id(1), id(2)], left: [] });
});

test('how some are now: marks and archive as they are, and none that runs or is gone', () => {
  const metas = { 1: {}, 2: { starred: 1 } };
  const { tidy } = main({ rows: [1, 2, 3, 4], metas, runs: [3], elsewhere: { 4: true }, listPlanLinks: () => [{ sessionId: id(1) }] });
  metas[1].archived = 1;
  assert.deepEqual(tidy.now([id(1), id(2), id(3), id(4), id(9), {}]), { sessions: [
    { id: id(1), archived: true, marks: ['project'] }, { id: id(2), archived: false, marks: ['pinned'] },
  ] });
  assert.deepEqual(tidy.now('all'), { sessions: [] });
});

test('archive: an error of the database is the reason of one session, and the next is done', () => {
  let first = true;
  const { tidy } = main({ setArchived: () => { if (first) { first = false; throw new Error('database is locked'); } } });
  assert.deepEqual(tidy.archive([id(1), id(2)], true), { done: [id(2)], left: [{ id: id(1), why: 'database is locked' }] });
});

test('the thread is there from the first question until the page closes, reloads or crashes', async () => {
  for (const end of ['close', 'destroyed', 'did-navigate', 'render-process-gone']) {
    const { tidy, seen, page } = main();
    await tidy.open(page);
    assert.equal(seen.workers.length, 0);
    const answer = tidy.measure(page, [id(1)]);
    const more = tidy.measure(page, [id(2)]);
    const [worker] = seen.workers;
    assert.equal(seen.workers.length, 1);
    assert.deepEqual(worker.data.ids, [id(1), id(2), id(3)]);
    worker.emit('message', { ask: worker.asked[0].ask, sizes: ['x'] });
    assert.deepEqual(await answer, { sizes: ['x'] });
    if (end === 'close') tidy.close(page); else page.emit(end);
    assert.equal(worker.ended, true);
    assert.match((await more).error, /closed/);
    assert.match((await tidy.measure(page, [id(1)])).error, /closed/);
    assert.equal(seen.workers.length, 1);
  }
});

test('a thread that ends by itself answers with an error, and a page that was closed meanwhile gets no list', async () => {
  const { tidy, seen, page } = main();
  await tidy.open(page);
  const answer = tidy.folders(page, ['/w']);
  seen.workers[0].emit('error', new Error('no'));
  assert.match((await answer).error, /failed/);
  const late = main({ rows: Array.from({ length: 5000 }, (_, n) => n) });
  // The first slice runs at once; whatever is left of it finds the page closed.
  const list = late.tidy.open(late.page);
  late.tidy.close(late.page);
  assert.equal(await list, null);
});

// --- The files ---

function files(t) {
  const claudeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-tidy-'));
  t.after(() => fs.rmSync(claudeDir, { recursive: true, force: true }));
  const write = (text, ...names) => {
    const file = path.join(claudeDir, ...names);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    return file;
  };
  return { claudeDir, projectsDir: path.join(claudeDir, 'projects'), write };
}

test('the size is that of exactly what session-delete.js would move', async (t) => {
  const s = files(t);
  for (const n of [1, 2]) {
    s.write('x'.repeat(10 * n), 'projects', 'one', `${id(n)}.jsonl`);
    s.write('x', 'projects', 'one', id(n), 'subagents', 'a', 'agent-1.jsonl');
    s.write('xx', 'projects', 'two', id(n), 'tool-results', '1.txt');
    s.write('xxx', 'file-history', id(n), 'a@v1');
    s.write('x', 'tasks', id(n), '1.json');
    s.write('x', 'session-env', id(n), 'e');
    s.write('x', 'debug', `${id(n)}.txt`);
    s.write('x', 'todos', `${id(n)}-agent-${id(n)}.json`);
    s.write('x', 'todos', `${id(n)}.json`);
  }
  s.write('x', 'projects', 'one', 'memory', 'MEMORY.md');
  s.write('x', 'todos', `${id(1)}x.json`);
  // A folder and a link to it hold the same files: they are counted once.
  fs.symlinkSync(path.join(s.projectsDir, 'one'), path.join(s.projectsDir, 'a link'), 'junction');
  const index = indexPaths({ ...s, ids: [id(1), id(2), id(3)] });
  for (const n of [1, 2]) {
    const theirs = await pathsOf(id(n), s);
    const mine = index.get(id(n));
    assert.deepEqual(mine.transcripts.sort(), theirs.transcripts.sort());
    assert.deepEqual(mine.rest.sort(), theirs.rest.sort());
    const sizes = await Promise.all([...theirs.transcripts, ...theirs.rest].map(measure));
    const { bytes, usedMs } = measureSession(id(n), index);
    assert.equal(bytes, sizes.reduce((sum, one) => sum + one.bytes, 0));
    assert.equal(usedMs, sizes[0].mtimeMs, 'the time session-delete.js compares');
  }
  assert.deepEqual(measureSession(id(3), index), { id: id(3), bytes: 0, usedMs: null, points: [] });
});

test('a history names other sessions of the list, not itself and not any id', (t) => {
  const s = files(t);
  s.write(JSON.stringify({ sessionId: id(1), uuid: id(77), forkedFrom: { sessionId: id(2) }, text: `see ${id(3)}` }), 'projects', 'one', `${id(1)}.jsonl`);
  s.write('', 'projects', 'one', `${id(2)}.jsonl`);
  const index = indexPaths({ ...s, ids: [id(1), id(2), id(3)] });
  assert.deepEqual(measureSession(id(1), index).points, [id(2), id(3)]);
  assert.deepEqual(measureSession(id(2), index).points, []);
});

test('a folder is gone only when that is certain', async (t) => {
  const s = files(t);
  const file = s.write('x', 'here', 'file');
  const share = '//nobody/share';
  assert.deepEqual(await goneOf([path.dirname(file), path.join(s.claudeDir, 'no'), path.join(file, 'in'), share, 'relative']), [path.join(s.claudeDir, 'no'), path.join(file, 'in')]);
});

// --- What is shown and chosen ---

const NOW = new Date(2026, 11, 22, 12).getTime();
const DAY = 86400000;
const session = (name, more = {}) => ({ id: name, name, folder: '/w', where: 'w', used: NOW - DAY, messages: 9, archived: false, byProgram: false, marks: [], ...more });
function model(list, running = []) {
  const m = createModel();
  m.load(list, running, NOW);
  return m;
}
const names = (m) => m.shown.map((one) => one.name).join(' ');
const chosen = (m) => m.choice().list.map((one) => one.name).sort().join(' ');
const readAll = (m, bytes = 1) => m.addSizes(m.shown.map((one) => ({ id: one.id, bytes, usedMs: 5, points: [] })));

test('every filter alone, and all together', () => {
  const m = model([session('Old Boat', { used: NOW - 200 * DAY }), session('new boat', { archived: true, messages: 2 }), session('lamp', { byProgram: true, folder: '/gone' })]);
  const only = (change) => { m.setFilter({ words: '', state: 'all', months: 0, few: false, gone: false, byProgram: false, ...change }); return names(m); };
  assert.equal(only({}), 'Old Boat lamp new boat');
  assert.equal(only({ words: ' BOAT  ol' }), 'Old Boat');
  assert.equal(only({ state: 'archived' }), 'new boat');
  assert.equal(only({ state: 'listed' }), 'Old Boat lamp');
  assert.equal(only({ months: 6 }), 'Old Boat');
  assert.equal(only({ months: 12 }), '');
  assert.equal(only({ few: true }), 'new boat');
  assert.equal(only({ byProgram: true }), 'lamp');
  assert.equal(only({ gone: true }), '', 'not known yet');
  m.setGone(['/gone']);
  assert.equal(names(m), 'lamp');
  assert.equal(only({ gone: true, words: 'boat' }), '');
});

test('months go by the calendar, also from a day the other month does not have', () => {
  const day = (ms) => new Date(ms).toDateString();
  assert.equal(day(monthsBefore(new Date(2026, 4, 31).getTime(), 3)), new Date(2026, 1, 28).toDateString());
  assert.equal(day(monthsBefore(new Date(2026, 0, 15).getTime(), 1)), new Date(2025, 11, 15).toDateString());
});

test('sorted by any column, turned round by the second press, with what is not known last', () => {
  const m = model([session('b', { messages: 2, used: 3 }), session('a10', { messages: 3, used: 2, where: 'z' }), session('a9', { messages: 1, used: 1 })]);
  assert.equal(names(m), 'a9 a10 b', 'the oldest first');
  const by = (column) => { m.sortBy(column); return names(m); };
  assert.equal(by('name'), 'a9 a10 b');
  assert.equal(by('name'), 'b a10 a9');
  assert.equal(by('folder'), 'a9 b a10');
  assert.equal(by('messages'), 'a9 b a10');
  m.addSizes([{ id: 'b', bytes: 5, usedMs: 1 }, { id: 'a9', bytes: 7, usedMs: 1 }]);
  assert.equal(by('size'), 'a9 b a10');
  assert.equal(by('size'), 'b a9 a10');
});

test('Ctrl+A and Shift leave out what has a mark; its own row chooses it, and both keep it then', () => {
  const m = model([session('a', { used: 1 }), session('b', { used: 2, marks: ['pinned'] }), session('c', { used: 3 }), session('d', { used: 4 })]);
  assert.equal(m.chooseAll(), 1);
  assert.equal(chosen(m), 'a c d');
  m.chooseNone();
  assert.equal(m.chooseRange(2, 1), 1, 'also when it is the row that was pressed');
  assert.equal(chosen(m), 'c');
  m.toggle('b');
  assert.equal(m.chooseAll(), 0);
  assert.equal(chosen(m), 'a b c d');
  m.toggle('b');
  assert.equal(chosen(m), 'a c d');
});

test('a mark that comes later takes a session out of what was swept up, and not out of a choice by hand', () => {
  const m = model([session('a'), session('b'), session('c')], ['runs']);
  m.toggle('a');
  m.chooseAll();
  assert.equal(m.choice().marksWait, true, 'nothing is done to them until all histories are read');
  m.addSizes([{ id: 'c', bytes: 1, usedMs: 1, points: ['a', 'b', 'unknown'] }]);
  assert.equal(chosen(m), 'a c');
  readAll(m);
  assert.equal(m.choice().marksWait, true, 'the history of one that runs counts too');
  m.addSizes([{ id: 'runs', bytes: 1, usedMs: 1, points: [] }]);
  assert.equal(m.choice().marksWait, false);
  const alone = model([session('a'), session('b')]);
  alone.toggle('a');
  assert.equal(alone.choice().marksWait, false, 'one chosen by hand waits for nobody');
});

test('one that got a mark, left the archive or is gone since it was chosen is not chosen any more', () => {
  const m = model(['a', 'b', 'c', 'd', 'e'].map((name) => session(name, { archived: true })));
  m.setFilter({ state: 'archived' });
  m.toggle('a');
  m.chooseAll();
  const now = (name, more) => ({ id: name, archived: true, marks: [], ...more });
  m.update(['a', 'b', 'c', 'd', 'e'], [now('a', { marks: ['pinned'] }), now('b', { marks: ['label'] }), now('c', { archived: false }), now('d')]);
  assert.equal(chosen(m), 'd', 'also the one that was chosen by hand: its row did not show the mark');
  assert.equal(names(m), 'a b d');
  assert.equal(m.total, 4);
  m.toggle('a');
  m.update(['a'], [now('a', { marks: ['pinned'] })]);
  assert.equal(chosen(m), 'a d', 'chosen with the mark in view');
});

test('one that leaves the list before it was read is still waited for', () => {
  const m = model([session('a'), session('b'), session('c')]);
  m.update(['a'], []);
  m.addSizes([{ id: 'a', bytes: 1, usedMs: 1 }, { id: 'b', bytes: 1, usedMs: 1 }]);
  assert.equal(m.reading().isDone, false, 'c is not read');
  m.addSizes([{ id: 'c', bytes: 1, usedMs: 1 }]);
  assert.equal(m.reading().isDone, true);
});

test('one that was used after the list was read shows that, and leaves a filter for old ones', () => {
  const old = NOW - 400 * DAY;
  const m = model([session('a', { used: old, fileMs: old }), session('b', { used: old, fileMs: old })]);
  m.setFilter({ months: 12 });
  m.chooseAll();
  m.addSizes([{ id: 'a', bytes: 1, usedMs: NOW, points: [] }, { id: 'b', bytes: 1, usedMs: old + 0.4, points: [] }]);
  assert.equal(names(m), 'a b', 'no row moves while others are read');
  m.settle();
  assert.deepEqual([names(m), chosen(m), m.get('a').used], ['b', 'b', NOW]);
});

test('one without a transcript is not among those that are deleted', () => {
  const m = model([session('a', { archived: true }), session('b', { archived: true })]);
  m.chooseAll();
  m.addSizes([{ id: 'a', bytes: 1, usedMs: 1 }, { id: 'b', bytes: 0, usedMs: null }]);
  const { toDelete, archived } = m.choice();
  assert.deepEqual([toDelete.map((one) => one.id), archived.length], [['a'], 2]);
});

test('what a filter hides is not chosen any more', () => {
  const m = model([session('a'), session('b')]);
  m.chooseAll();
  m.setFilter({ words: 'a' });
  m.setFilter({ words: '' });
  assert.equal(chosen(m), 'a');
});

test('what is chosen: its size, and what each button works on', () => {
  const m = model([session('a', { archived: true }), session('b'), session('c')]);
  m.chooseAll();
  m.addSizes([{ id: 'b', bytes: 10, usedMs: 1 }]);
  let choice = m.choice();
  assert.deepEqual([choice.bytes, choice.sizesKnown, choice.archived.length, choice.listed.length, choice.deleteWaits], [10, false, 1, 2, true]);
  readAll(m, 10);
  choice = m.choice();
  assert.deepEqual([choice.bytes, choice.sizesKnown, choice.deleteWaits], [30, true, false]);
  m.remove(['a']);
  m.refresh();
  assert.deepEqual([names(m), m.total, m.reading()], ['b c', 2, { done: 2, of: 2, isDone: true }]);
});

test('10,000 sessions are filtered, sorted and chosen in a moment', () => {
  const m = model(Array.from({ length: 10000 }, (_, n) => session(`Session ${n * 7919 % 10000}`, { id: String(n), used: n })));
  const from = performance.now();
  m.sortBy('name');
  m.setFilter({ words: 'sess' });
  m.chooseAll();
  assert.equal(m.choice().list.length, 10000);
  assert.ok(performance.now() - from < 1500); // some 60 ms; a runner can be slow
});

// --- The words ---

test('the question names the number, the size and the newest, and what does not go', () => {
  const list = [session('x', { used: 1, bytes: 10, usedMs: 99 }), session('y', { used: 3, bytes: 5, marks: ['pinned'] })];
  const ask = (some, more) => deleteQuestion(some, { sizeText: (n) => `${n} B`, timeText: (ms) => `day ${ms}`, bin: 'Trash', ...more });
  const { title, message } = ask(list, { notArchived: 2 });
  assert.equal(title, 'Delete 2 sessions?');
  assert.match(message, /^15 B\. The newest of them is “y”, last used day 3\.\n1 of them has a mark.*\n2 sessions you chose are not archived and will stay\.\nThey go to the Trash\.$/);
  assert.match(ask([list[0]], { missing: 1 }).message, /\n1 session you chose has no transcript any more and will stay\.\n/);
  assert.deepEqual(ask([list[0]]), { title: 'Delete 1 session?', message: '10 B. It is “x”, last used day 1.\nIt goes to the Trash.' });
});

test('the end says what was done, what was not, and what was not tried', () => {
  assert.equal(resultText('archive', { done: 1 }), 'Archived 1 session.');
  assert.equal(resultText('unarchive', { done: 3, left: 1 }), 'Unarchived 3 sessions. 1 could not be unarchived.');
  assert.equal(resultText('delete', { done: 3, bytes: 7, left: 2, partly: 1, stopped: 4, sizeText: (n) => `${n} B`, bin: 'Trash' }),
    'Deleted 3 sessions, 7 B. They are in the Trash. Of 1 a part is still there. 2 could not be deleted. Stopped: 4 not tried.');
  assert.equal(resultText('delete', { done: 0, left: 2, bin: 'Trash' }), 'Nothing was changed. 2 could not be deleted.');
  assert.deepEqual(reasons([{ name: 'a', why: 'x' }, { name: 'b', why: 'y' }, { name: 'c', why: 'y' }]), [{ why: 'y', names: ['b', 'c'] }, { why: 'x', names: ['a'] }]);
});
