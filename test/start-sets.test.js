'use strict';
// Sets of sessions that start together: what is kept (start-sets.js), and how one is
// started over several windows (start-sets-run.js). In the real app: scripts/smoke/start-sets.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createStartSets, cleanSets, partsAfter, newestPart, SETS_KEY, MOST } = require('../start-sets');
const { createStartSetsRun, placeWindows } = require('../start-sets-run');
const { cut, load } = require('../test-support/source-cut');

const settle = async (n = 40) => { for (let i = 0; i < n; i++) await new Promise((resolve) => setImmediate(resolve)); };
const at = (x) => ({ x, y: 0, width: 100, height: 100 });
const session = (sessionId, more = {}) => ({ sessionId, projectPath: '/w/' + sessionId, projectFolder: '-w-' + sessionId, name: 'Name ' + sessionId, options: null, ...more });

function makeStore({ links = [], made = {} } = {}) {
  const settings = new Map();
  let n = 0;
  const told = [];
  const store = createStartSets({
    getSetting: (key) => structuredClone(settings.get(key)), setSetting: (key, value) => settings.set(key, structuredClone(value)),
    links: typeof links === 'function' ? links : () => links, madeAt: (id) => made[id] ?? null, changed: () => told.push(1), newId: () => 'n' + (++n),
  });
  const ids = (id) => store.current().find((set) => set.id === id)?.entries.map((entry) => entry.sessionId || entry.projectPath);
  return { store, settings, told, ids };
}

const two = (name = 'Morning') => ({ name, windows: [
  { bounds: at(0), grid: true, activeSessionId: 'b', sessions: [session('a'), session('b')] },
  { bounds: at(500), grid: false, activeSessionId: null, sessions: [] },
  { bounds: at(1000), grid: false, activeSessionId: 'c', sessions: [session('c', { options: { model: 'opus', nonsense: 1 } })] },
] });

// --- What is kept ---

test('a set keeps each session with its folder, options, name, window and order, and no empty window', () => {
  const { store } = makeStore();
  const { id } = store.save(two(' My\nmorning '));
  const [set] = store.list();
  assert.deepEqual([set.id, set.name, set.windows.length], [id, 'My morning', 2]);
  assert.deepEqual(set.entries.map((e) => [e.sessionId, e.window, e.name, e.projectPath]), [['a', 0, 'Name a', '/w/a'], ['b', 0, 'Name b', '/w/b'], ['c', 1, 'Name c', '/w/c']]);
  assert.deepEqual(set.entries[2].options, { model: 'opus' });
  assert.deepEqual(set.windows.map((w) => [w.bounds.x, w.grid, set.entries.find((e) => e.id === w.active)?.sessionId]), [[0, true, 'b'], [1000, false, 'c']]);
});

test('a name is needed, and one that is taken is only replaced when that was said; the id stays, and Undo brings the old one back', () => {
  const { store, ids } = makeStore();
  assert.throws(() => store.save(two('  ')), /name/);
  assert.throws(() => store.save({ name: 'x', windows: [{ bounds: null, sessions: [] }] }), /No Claude session/);
  const { id } = store.save(two());
  const other = { name: 'morning', windows: [{ bounds: at(0), sessions: [session('z')] }] };
  assert.deepEqual(store.save(other), { taken: true });
  assert.deepEqual(ids(id), ['a', 'b', 'c']);
  const reply = store.save({ ...other, replace: true });
  assert.equal(reply.id, id);
  assert.deepEqual(ids(id), ['z']);
  store.undo(reply.undo);
  assert.deepEqual(ids(id), ['a', 'b', 'c']);
  assert.equal(store.list().length, 1);
});

test('Undo of a replaced set leaves it alone when it was changed since', () => {
  const { store, ids } = makeStore();
  const { id } = store.save(two());
  const reply = store.save({ name: 'morning', windows: [{ bounds: at(0), sessions: [session('y'), session('z')] }], replace: true });
  store.removeEntry(id, store.list()[0].entries[0].id);
  assert.throws(() => store.undo(reply.undo), /changed again/);
  assert.deepEqual(ids(id), ['z']);
});

test('rename, delete and take out, with Undo in the same place', () => {
  const { store, ids } = makeStore();
  const first = store.save(two('One')).id;
  const second = store.save(two('Two')).id;
  assert.throws(() => store.rename(second, 'one'), /Another set/);
  store.rename(second, 'Evening');
  const gone = store.remove(first);
  assert.deepEqual([gone.name, store.list().map((s) => s.name)], ['One', ['Evening']]);
  assert.throws(() => store.rename(first, 'x'), /deleted/);
  store.undo(gone.undo);
  assert.deepEqual(store.list().map((s) => s.name), ['One', 'Evening']);
  assert.throws(() => store.undo(gone.undo), /brought back/);
  const out = store.removeEntry(first, store.list()[0].entries[1].id);
  assert.deepEqual(ids(first), ['a', 'c']);
  store.undo(out.undo);
  assert.deepEqual(ids(first), ['a', 'b', 'c']);
});

test('moving goes by one place, and past the end of a window into the next', () => {
  const { store } = makeStore();
  const { id } = store.save(two());
  const now = () => store.list()[0].entries.map((e) => e.sessionId + e.window).join(' ');
  const move = (sessionId, by) => store.moveEntry(id, store.list()[0].entries.find((e) => e.sessionId === sessionId).id, by).moved;
  assert.equal(move('a', 1), true);
  assert.equal(now(), 'b0 a0 c1');
  move('a', 1);
  assert.equal(now(), 'b0 a1 c1');
  move('a', 1);
  assert.equal(now(), 'b0 c1 a1');
  assert.equal(move('a', 1), false);
  move('c', -1);
  assert.equal(now(), 'b0 c0 a1');
  assert.equal(move('b', -1), false);
});

test('a session that went on under another id is followed, over parts that are gone, to the newest', () => {
  const links = [{ sessionId: 'b', continues: 'a', kind: 'clear' }, { sessionId: 'c', continues: 'b', kind: 'handoff' }, { sessionId: 'd', continues: 'b', kind: 'handoff' }, { sessionId: 'f', continues: null, kind: 'fork' }];
  const newest = (id, made) => newestPart(id, partsAfter(links), (one) => made[one] ?? null);
  assert.equal(newest('a', { a: 1 }), 'a', 'the later ones are deleted');
  assert.equal(newest('a', { a: 1, c: 3, d: 4 }), 'd');
  assert.equal(newest('a', { a: 1, b: 2 }), 'b');
  assert.equal(newestPart('x', partsAfter([{ sessionId: 'x', continues: 'y' }, { sessionId: 'y', continues: 'x' }]), () => 1), 'y', 'a circle ends');
  const { store, ids } = makeStore({ links, made: { a: 1, d: 4, c: 3 } });
  const { id } = store.save(two());
  assert.deepEqual(ids(id), ['d', 'd', 'c']);
  assert.throws(() => store.addSession(id, session('d'), null), /already/);
});

test('a session that got another id without a link, taken over from the cloud, stays in its set', () => {
  const { store, ids, told } = makeStore();
  const { id } = store.save(two());
  const before = told.length;
  store.rekey('nobody', 'x');
  assert.equal(told.length, before, 'nothing is written for one that is in no set');
  store.rekey('b', 'real');
  assert.deepEqual(ids(id), ['a', 'real', 'c']);
});

test('one that is added goes to the window that stands nearest; a new one has a folder and can have a prompt', () => {
  const { store } = makeStore();
  const { id } = store.save(two());
  store.addSession(id, session('x'), at(900));
  assert.equal(store.list()[0].entries.at(-1).window, 1);
  assert.throws(() => store.addNew(id, {}), /folder/);
  const { entryId } = store.addNew(id, { projectPath: '/w/new' });
  store.setEntry(id, entryId, { promptId: 'p1' });
  const made = store.list()[0].entries.find((e) => e.id === entryId);
  assert.deepEqual([made.kind, made.promptId, made.sessionId], ['new', 'p1', null]);
  assert.throws(() => store.setEntry(id, entryId, { kind: 'session' }), /no session/);
  const [first] = store.list()[0].entries;
  store.setEntry(id, first.id, { kind: 'new', promptId: 'p2' });
  store.setEntry(id, first.id, { kind: 'session' });
  assert.deepEqual([store.list()[0].entries[0].kind, store.list()[0].entries[0].promptId], ['session', null]);
});

test('what is damaged on disk is passed over', () => {
  for (const bad of [null, 5, 'x', {}, { v: 2, sets: [] }, { v: 1, sets: 'x' }]) assert.deepEqual(cleanSets(bad), []);
  const [set, ...rest] = cleanSets({ v: 1, sets: [null, { id: 'a' }, { id: 's', name: 'S', entries: [null, { id: 1 }, { id: 'e', projectPath: '/w' }, { id: 'f', sessionId: 'x', projectPath: '/w', window: 9, options: 'x' }] }, { id: 's', name: 'again', entries: [] }] });
  assert.equal(rest.length, 0);
  assert.deepEqual(set.entries.map((e) => [e.id, e.window, e.options]), [['f', 0, {}]]);
  const { store } = makeStore();
  assert.throws(() => store.save({ name: 'x', windows: [{ bounds: null, sessions: Array.from({ length: MOST.entries + 1 }, (_, i) => session('s' + i)) }] }), /60/);
});

test('the new sessions of a set go along with a folder that was moved; one that ran there stays', () => {
  const { folderMovedStore } = require('../folder-moved');
  const own = { id: 's', name: 'S', windows: [{}], entries: [{ id: 'a', kind: 'new', projectPath: '/w/old/in' }, { id: 'b', kind: 'session', sessionId: 'x', projectPath: '/w/old' }] };
  let written = null;
  const db = { prepare: (sql) => ({
    all: () => [], run: (key, value) => { if (key === SETS_KEY) written = JSON.parse(value); return { changes: 0 }; },
    get: (key) => (/SELECT value/.test(sql) && key === SETS_KEY ? { value: JSON.stringify({ v: 1, sets: [own] }) } : undefined),
  }) };
  folderMovedStore(db, { writing: (fn) => fn, platform: 'linux' }).moveFolderData('/w/old', '/w/new');
  assert.deepEqual(written.sets[0].entries.map((e) => e.projectPath), ['/w/new/in', '/w/old']);
});

// --- Which window gets what ---

test('the windows of a set go to those that are open, the nearest first; only what is left over is made', () => {
  const wanted = [{ index: 0, bounds: at(0) }, { index: 1, bounds: at(1000) }, { index: 2, bounds: at(2000) }];
  const go = (open, more) => Object.fromEntries(placeWindows({ wanted, open: open.map(([id, x]) => ({ id, bounds: at(x) })), ...more }));
  assert.deepEqual(go([[7, 1990], [8, 10], [9, 1100]]), { 0: 8, 1: 9, 2: 7 });
  assert.deepEqual(go([[7, 1010]]), { 1: 7 });
  assert.deepEqual(go([[7, 0], [8, 1000], [9, 2000]], { shownIn: new Map([[0, 9]]) }), { 0: 9, 1: 8, 2: 7 }, 'where a part of it runs already');
  const one = (more) => Object.fromEntries(placeWindows({ wanted: [{ index: 0, bounds: at(0) }], open: [{ id: 7, bounds: at(0) }, { id: 8, bounds: at(900) }], ...more }));
  assert.deepEqual(one({ from: 8 }), { 0: 8 }, 'a set of one window opens where it was clicked');
  assert.deepEqual(Object.fromEntries(placeWindows({ wanted: [{ index: 0, bounds: null }], open: [{ id: 7, bounds: at(0) }] })), { 0: 7 });
});

// --- Starting ---

/** Main with windows whose pages answer by `page(windowId, what, data)`. live: id -> window id, or null for one no window shows. */
function makeMain(t, { windows = [1], live = {}, wrong = {}, noConversation = [], page = () => ({}), atLaunch, ready = true, links, made } = {}) {
  t.mock.method(console, 'warn', () => {});
  const { store, settings } = makeStore({ links, made });
  const running = new Map(Object.entries(live));
  const open = new Map(windows.map((id) => [id, { id, bounds: at((id - 1) * 1000) }]));
  const log = [];
  const sent = [];
  let ending = false;
  let n = 0;
  const main = createStartSetsRun({
    store, atLaunch, newId: () => 'r' + (++n), wait: async (ms) => { log.push('wait ' + ms); },
    log: { info() {}, warn() {}, error: (...args) => assert.fail(args.join(' ')) },
    registry: {
      allWindows: () => [...open.values()], windowById: (id) => open.get(id) || null, ownerId: (id) => running.get(id) ?? null,
      focusSession: (id) => log.push('focus ' + id), broadcast: (_channel, state) => sent.push(structuredClone(state)), windowIdOf: (event) => event.windowId,
      sendTo(id, _channel, askId, what, data) {
        if (!open.has(id)) return false;
        if (what !== 'place') log.push(`${what} ${data.sessionId || data.projectPath}${data.kind === 'session' || !data.kind ? '' : ' ' + data.kind} in ${id}`);
        Promise.resolve(page(id, what, data)).then((reply) => {
          if (what === 'open' && !reply?.error) running.set(reply?.sessionId || data.sessionId, id);
          main.actions.answer(id, askId, reply);
        });
        return true;
      },
    },
    makeWindow: (bounds) => { const id = open.size + 1; open.set(id, { id, bounds }); log.push(`make ${id} at ${bounds.x}`); main.actions.ready(id); return { id }; },
    boundsOf: (win) => win.bounds, activeIn: () => null, ending: () => ending,
    liveSessions: () => [...running].map(([id, ownerWindowId]) => ({ id, ownerWindowId, projectPath: '/w/' + id, projectFolder: '-w-' + id })),
    findLive: (id) => (running.has(id) ? { id } : null), infoOf: (id) => ({ name: 'Name ' + id, options: null }),
    whatIsWrong: async (folder) => wrong[folder] || null, hasConversation: async (_folder, id) => !noConversation.includes(id),
  });
  if (ready) for (const id of windows) main.actions.ready(id);
  return { main, store, settings, log, sent, running, open, quit: () => { ending = true; }, last: () => sent.at(-1), save: (spec = two()) => store.save(spec).id };
}

test('the sessions open one after the other with the pause of the restore, each in its window, and each window shows its own at the end', async (t) => {
  const { main, log, last, save, sent } = makeMain(t);
  main.start(1, save());
  await main.done();
  assert.deepEqual(log, ['open a in 1', 'wait 500', 'open b in 1', 'wait 500', 'make 2 at 1000', 'open c in 2', 'show b in 1', 'show c in 2']);
  assert.deepEqual(sent.filter((s) => !s.over).map((s) => s.at), [0, 1, 2, 3]);
  assert.deepEqual([last().over, last().open, last().total, last().problems], [true, 3, 3, []]);
});

test('a window whose shown session was moved to another one shows the first it still has', async (t) => {
  const { main, log, save, store } = makeMain(t);
  const id = save();
  const b = store.list()[0].entries[1];
  store.moveEntry(id, b.id, 1);
  assert.equal(store.list()[0].entries.find((entry) => entry.id === b.id).window, 1);
  main.start(1, id);
  await main.done();
  assert.deepEqual(log.filter((line) => line.startsWith('show')), ['show a in 1', 'show c in 2']);
});

test('the list of all sets reads the links once, however many sessions are in them', (t) => {
  let reads = 0;
  const { main, save } = makeMain(t, { links: () => { reads++; return [{ sessionId: 'b2', continues: 'b', kind: 'clear' }]; }, made: { b2: 5 }, live: { b2: 1 } });
  save(two('One'));
  save(two('Two'));
  reads = 0;
  assert.deepEqual(main.actions.list().map((set) => set.entries.map((entry) => [entry.sessionId, entry.running])), Array(2).fill([['a', false], ['b2', true], ['c', false]]));
  assert.equal(reads, 1);
});

test('what runs is only shown: it is not opened again and not moved, and costs no pause', async (t) => {
  const { main, log, last, save } = makeMain(t, { windows: [1, 2, 3], live: { a: 3, b: 3, c: 1 } });
  const id = save();
  main.start(2, id);
  await main.done();
  assert.deepEqual(log, ['focus b']);
  assert.equal(last().open, 3);
});

test('one that runs without a window is attached to, not started', async (t) => {
  const { main, log, save } = makeMain(t, { live: { a: null } });
  main.start(1, save({ name: 'x', windows: [{ bounds: at(0), sessions: [session('a')] }] }));
  await main.done();
  assert.equal(log[0], 'open a running in 1');
});

test('a folder or a conversation that is gone is named and passed over, without a window for it', async (t) => {
  const { main, log, last, save } = makeMain(t, { wrong: { '/w/c': 'This folder no longer exists: /w/c' }, noConversation: ['a'] });
  main.start(1, save());
  await main.done();
  assert.deepEqual(log, ['open b in 1', 'wait 500', 'show b in 1']);
  assert.deepEqual([last().open, last().problems.map((p) => [p.name, p.why])],
    [1, [['Name a', 'Its conversation is not there any more.'], ['Name c', 'This folder no longer exists: /w/c']]]);
});

test('Stop: the one that is opening is opened, and no further one', async (t) => {
  let answer;
  const { main, log, last, save } = makeMain(t, { page: (_id, what) => (what === 'open' ? new Promise((resolve) => { answer = resolve; }) : {}) });
  main.start(1, save());
  await settle();
  main.actions.stop(1);
  assert.equal(last().stopping, true);
  answer({});
  await main.done();
  assert.deepEqual(log, ['open a in 1', 'show a in 1']);
  assert.deepEqual([last().over, last().open, last().stopping], [true, 1, true]);
});

test('Stop also ends the wait for a window that is not ready', async (t) => {
  const { main, log, last, save } = makeMain(t, { ready: false });
  main.start(1, save());
  await settle();
  main.actions.stop(1);
  await main.done();
  assert.deepEqual([log, last().open], [[], 0]);
});

test('one set at a time, and none that is empty or deleted', async (t) => {
  const { main, save, store } = makeMain(t, { page: () => new Promise(() => {}), ready: false });
  const id = save();
  main.start(1, id);
  assert.throws(() => main.start(1, id), /still being started/);
  main.stop();
  await main.done();
  assert.throws(() => main.start(1, 'nothing'), /deleted/);
  for (const entry of store.list()[0].entries) store.removeEntry(id, entry.id);
  assert.throws(() => main.start(1, id), /no session/);
});

test('a page that refuses, and a window that is closed on the way: the rest goes on in one that is there', async (t) => {
  const made = makeMain(t, { windows: [1, 2], page: (id, what, data) => {
    if (data.sessionId === 'a') return { error: 'no luck' };
    if (data.sessionId === 'c') { made.open.delete(2); made.main.windowClosed(2); return new Promise(() => {}); }
    return {};
  } });
  const spec = two();
  spec.windows[2].sessions.push(session('d'));
  made.main.start(1, made.save(spec));
  await made.main.done();
  assert.deepEqual(made.log, ['open a in 1', 'open b in 1', 'wait 500', 'open c in 2', 'open d in 1', 'show b in 1', 'show d in 1']);
  assert.deepEqual(made.last().problems.map((p) => p.why), ['no luck', 'Its window was closed.']);
});

test('a new session starts each time, but not while the one of the last time still runs', async (t) => {
  let n = 0;
  const { main, save, store, log, running } = makeMain(t, { page: (_id, what) => (what === 'open' ? { sessionId: 'fresh' + (++n), note: n === 1 ? 'no message' : '' } : {}) });
  const id = save({ name: 'x', windows: [{ bounds: at(0), sessions: [session('a')] }] });
  store.setEntry(id, store.list()[0].entries[0].id, { kind: 'new' });
  main.start(1, id);
  await main.done();
  assert.deepEqual(main.state().problems.map((p) => p.why), ['no message']);
  assert.equal(main.state().open, 1);
  main.start(1, id);
  await main.done();
  assert.deepEqual([n, log.at(-1)], [1, 'focus fresh1']);
  running.delete('fresh1');
  main.start(1, id);
  await main.done();
  assert.equal(n, 2);
});

test('a program that ends at once is told, also after the end, and once', async (t) => {
  const { main, save, last } = makeMain(t);
  main.start(1, save());
  await main.done();
  const { runId } = last();
  const entryId = main.actions.list()[0].entries[0].id;
  main.actions['not-started'](1, runId, entryId, 'claude not found');
  main.actions['not-started'](1, runId, entryId, 'claude not found');
  main.actions['not-started'](1, 'old run', entryId, 'x');
  assert.deepEqual([last().open, last().problems.map((p) => p.why)], [2, ['claude not found']]);
});

test('two entries that lead to one session by now are one', async (t) => {
  const { main, log, last, save } = makeMain(t, { links: [{ sessionId: 'b', continues: 'a', kind: 'handoff' }], made: { a: 1, b: 2, c: 3 } });
  main.start(1, save());
  await main.done();
  assert.deepEqual([log.filter((l) => l.startsWith('open')), last().total], [['open b in 1', 'open c in 2'], 2]);
});

test('with the app: once, after every window has its sessions of the last run back; off is off', async (t) => {
  let id = '';
  const { main, log, save, last } = makeMain(t, { windows: [1, 2], ready: false, atLaunch: () => id });
  id = save();
  main.actions.ready(1);
  await settle();
  assert.deepEqual(log, [], 'the second window still reopens');
  main.actions.ready(2);
  await settle();
  await main.done();
  assert.equal(log.filter((l) => l.startsWith('open')).length, 3);
  const runs = last().runId;
  main.actions.loads(1);
  main.actions.ready(1);
  await settle();
  assert.equal(last().runId, runs, 'a page that is loaded again starts nothing');
  const off = makeMain(t, { atLaunch: () => '' });
  off.save();
  await settle();
  assert.equal(off.main.state(), null);
});

test('nothing starts, and no window is made, once the app quits', async (t) => {
  const made = makeMain(t, { page: (_id, what) => { if (what === 'open') made.quit(); return {}; } });
  made.main.start(1, made.save());
  await made.main.done();
  assert.deepEqual(made.log.filter((l) => !l.startsWith('wait')), ['open a in 1']);
});

test('saving asks each page how its sessions stand; one that does not say leaves them as they were started', async (t) => {
  const { main, store } = makeMain(t, { windows: [1, 2], live: { a: 1, b: 1, c: 2, d: null }, page: (id, what) => (what === 'place' && id === 1 ? { grid: true, order: ['b', 'a'] } : {}) });
  assert.deepEqual(main.actions.counts(1), { here: 2, all: 3, windows: 2 });
  await main.actions.save(1, { name: 'All', all: true });
  await main.actions.save(2, { name: 'Here' });
  const [all, here] = store.list();
  assert.deepEqual(all.entries.map((e) => e.sessionId + e.window), ['b0', 'a0', 'c1']);
  assert.deepEqual(all.windows.map((w) => w.grid), [true, false]);
  assert.deepEqual(here.entries.map((e) => e.sessionId), ['c']);
});

test('the channel answers a refusal in words, and nothing to a page that is no window', async (t) => {
  const { main } = makeMain(t);
  let handler;
  main.registerIpc({ handle: (_channel, fn) => { handler = fn; } });
  assert.match((await handler({ windowId: 1 }, 'rename', 'x', 'y')).error, /deleted/);
  assert.ok((await handler({ windowId: null }, 'list')).error);
  assert.ok((await handler({ windowId: 1 }, 'constructor')).error);
});

test('main.js: a session is running under an id it had before, but not one that its terminal left with /resume', () => {
  let given;
  const active = new Map([['b', { priorIds: ['a', 'a2'], leftByResume: ['a', 'a2'] }], ['d', { priorIds: ['c'] }], ['e', { priorIds: ['f'], leftByResume: ['f', 'e'] }], ['g', { exited: true }]]);
  load(cut('main.js', "require('./start-sets-run').registerStartSets({", '\n// Which Switchboard this is'), { file: 'main.js', globals: {
    require: () => ({ registerStartSets: (options) => { given = options; } }), app: {}, ipcMain: {}, registry: {}, log: {}, getSetting() {}, setSetting() {},
    dbModule: {}, sessionRestore: {}, activeSessions: active, sessionHasTranscript() {},
    resolveLiveSession: (id) => { const [at, session] = [...active].find(([key, one]) => key === id || one.priorIds?.includes(id)) || [id, null]; return { id: at, session }; },
  } });
  assert.deepEqual(['a', 'a2', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((id) => given.findLive(id)?.id ?? null), [null, null, 'b', 'd', 'd', 'e', null, null, null]);
});
