'use strict';
// The knowledge folders and handoffs of the Notes page (knowledge-index.js) on real files: what is
// listed, which files a pass reads and writes, what may be read, and what a removed folder leaves.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { execFileSync } = require('child_process');
const { createKnowledgeIndex } = require('../knowledge-index');
const { createLinkIndex } = require('../link-index');
const { goneName } = require('../test-support/folder-gone');

function setup(t, overrides = {}) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-know-')));
  const at = (...parts) => path.join(root, ...parts);
  const write = (rel, text = 'x', time) => {
    const file = at(rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    if (time) fs.utimesSync(file, time, time);
    return file;
  };
  const h = {
    at, write, folders: [at('kb')], rows: new Map(), written: [], told: [], errors: [], watched: new Map(),
    links: createLinkIndex({ projectsDir: at('claude/projects') }),
  };
  fs.mkdirSync(at('kb'));
  const index = createKnowledgeIndex({
    links: h.links,
    handoffsDir: at('claude/handoffs'), plansDir: at('claude/plans'),
    folders: () => h.folders,
    projectName: (slug) => `name of ${slug}`,
    entryIds: (type) => [...h.rows.values()].filter((r) => r.type === type).map((r) => r.id),
    deleteRows: (type, ids) => { for (const id of ids) h.rows.delete(id); },
    writeRows: (rows) => { for (const r of rows) { h.rows.set(r.id, r); h.written.push(r.id); } },
    changed: (what) => h.told.push(what),
    log: { info() {}, warn: (...a) => h.errors.push(a), error: (...a) => h.errors.push(a) },
    watch: (dir, options, cb) => {
      h.watched.set(dir, cb);
      return Object.assign(new EventEmitter(), { close: () => h.watched.delete(dir) });
    },
    ...overrides,
  });
  t.after(() => { index.close(); fs.rmSync(root, { recursive: true, force: true }); });
  h.pass = async () => { h.written = []; h.told = []; await index.refresh(); return [...h.written].sort(); };
  return { h, index };
}

/**
 * The clock stands still until a test moves it, but not for the rests of the writer after a write that took
 * a while: on a slow computer the test would wait for ever for one of those. They are the only ones as short.
 */
function stopClock(t) {
  const real = setTimeout;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const still = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (run, ms, ...rest) => (ms < 1000 ? real : still)(run, ms, ...rest));
}

test('a pass lists and indexes the notes; the next one touches only what changed', async (t) => {
  const { h, index } = setup(t);
  const a = h.write('kb/a.md', '# Alpha\n[[beta]] [[none]]');
  const b = h.write('kb/sub/b.md', '---\nname: beta\n---\ntext');
  h.write('claude/plans/p.md', 'plan');
  assert.deepEqual(index.list().folders.map((f) => f.state), ['loading']);
  assert.deepEqual(await h.pass(), [a, b, 'p.md'].sort());
  h.rows.delete('p.md');
  const { folders: [folder], dead, reading } = index.list();
  assert.equal(reading, false);
  assert.deepEqual([folder.path, folder.name, folder.state], [h.at('kb'), 'kb', 'ok']);
  assert.deepEqual(folder.files.map((f) => [f.rel, f.title, f.path]), [['a.md', 'Alpha', a], ['sub/b.md', 'beta', b]]);
  assert.deepEqual(dead, [[a, 1]]);
  assert.deepEqual(h.rows.get(a), { id: a, type: 'kb', folder: null, title: 'Alpha a.md', body: '# Alpha\n[[beta]] [[none]]' });
  assert.deepEqual(h.links.resolve(a, 'n:beta').map((n) => [n.path, n.where]), [[b, 'kb/sub']]);
  assert.equal(h.links.resolve(a, 'n:p')[0].kind, 'plan');

  assert.deepEqual(await h.pass(), []);
  assert.deepEqual(h.told, [], 'nothing changed, so no window is told');
  h.write('kb/sub/b.md', 'other text, no name', new Date(1e12));
  assert.deepEqual(await h.pass(), [b]);
  assert.ok(h.told.length > 0);
  assert.deepEqual(index.list().dead, [[a, 2]]);
  fs.unlinkSync(b);
  assert.deepEqual(await h.pass(), []);
  assert.deepEqual([...h.rows.keys()], [a]);
  assert.equal(h.links.get(b), null);
});

test('a folder taken out of the setting is gone from the list and the links at once, and from the index', async (t) => {
  const { h, index } = setup(t);
  const a = h.write('kb/a.md');
  h.folders.push(h.at('two'));
  const c = h.write('two/c.md');
  await h.pass();
  assert.equal(h.rows.size, 2);
  h.told = [];
  h.folders = [h.at('two')];
  const done = index.foldersChanged();
  assert.deepEqual(index.list().folders.map((f) => f.path), [h.at('two')]);
  assert.equal(h.links.get(a), null);
  assert.equal(h.told.length, 1);
  assert.equal((await index.read(a)).ok, false);
  await done;
  assert.deepEqual([...h.rows.keys()], [c]);
  h.folders = [h.at('two'), h.at('kb')];
  const back = index.foldersChanged();
  assert.deepEqual(index.list().folders.map((f) => f.state), ['ok', 'loading']);
  await back;
  assert.equal(h.rows.size, 2, 'and it comes back');
});

test('a pass that runs while a folder is removed does not bring it back', async (t) => {
  let release;
  const { h, index } = setup(t, { projectName: () => '' });
  h.write('kb/a.md');
  const real = fs.promises.readdir;
  t.mock.method(fs.promises, 'readdir', async (...args) => {
    const answer = await real.apply(fs.promises, args);
    if (args[0] === h.at('kb')) await new Promise((r) => { release = r; });
    return answer;
  });
  const running = index.refresh();
  while (!release) await new Promise(setImmediate);
  h.folders = [];
  const after = index.foldersChanged();
  release();
  await Promise.all([running, after]);
  assert.deepEqual(index.list().folders, []);
  assert.equal(h.rows.size, 0);
  assert.equal(h.links.paths('kb').length, 0);
});

test('read: only a file the last scan found, and only while it is still that file', async (t) => {
  const { h, index } = setup(t);
  const a = h.write('kb/a.md', '\ufeff# Alpha');
  const latin = h.write('kb/latin.md', Buffer.from([0x63, 0xe9]));
  const secret = h.write('secret.md', 'secret');
  await h.pass();
  const read = await index.read(a);
  assert.deepEqual([read.ok, read.content, read.title, read.where, read.kind], [true, '\ufeff# Alpha', 'Alpha', 'kb', 'kb']);
  assert.equal((await index.read(latin)).notUtf8, true);
  h.write('kb/new.md');
  for (const bad of [secret, h.at('kb/new.md'), h.at('kb'), h.at('kb/../secret.md'), h.at('kb/a.md/../../secret.md'), '', null, 7, {}, 'kb/a.md', a + '\0']) {
    assert.equal((await index.read(bad)).ok, false, String(bad));
  }
  if (process.platform !== 'win32') {
    fs.unlinkSync(a);
    fs.symlinkSync(secret, a);
    assert.deepEqual((await index.read(a)).content, undefined, 'a link was put in its place');
    fs.unlinkSync(a);
    fs.mkdirSync(a);
    assert.equal((await index.read(a)).ok, false);
    fs.rmdirSync(a);
  } else fs.unlinkSync(a);
  assert.match((await index.read(a)).error, /no longer there/);
});

test('missing, unreadable and nested folders', async (t) => {
  const { h, index } = setup(t);
  h.folders = [h.at('kb'), h.at('gone'), h.at('kb/inner')];
  h.write('kb/a.md');
  const inner = h.write('kb/inner/b.md');
  await h.pass();
  assert.deepEqual(index.list().folders.map((f) => [f.state, f.files.map((x) => x.rel)]), [['ok', ['a.md']], ['missing', []], ['ok', ['b.md']]]);
  fs.rmSync(h.at('kb/inner'), { recursive: true });
  await h.pass();
  assert.equal(index.list().folders[2].state, 'missing');
  assert.ok(!h.rows.has(inner));
  fs.rmSync(h.at('kb'), { recursive: true });
  await h.pass();
  assert.equal(h.rows.size, 0);
  assert.deepEqual(h.errors, []);
});

test('handoffs: the title, the project, the date, and search rows of their own type', async (t) => {
  const { h, index } = setup(t);
  const one = h.write('claude/handoffs/one.md', '# First one');
  const two = h.write('claude/handoffs/two.md', 'no heading');
  h.write('claude/handoffs/latest/-w-app.json', JSON.stringify({ entries: [
    { session_id: 's1', path: one, written_at: '2026-01-01T00:00:00Z', consumed_by: 's2' },
    { session_id: 's2', path: two, written_at: '2026-01-02T00:00:00Z' }] }));
  await h.pass();
  assert.deepEqual(index.list().handoffs.files, [
    { path: two, rel: 'two.md', title: 'two.md', project: 'name of -w-app', modified: '2026-01-02T00:00:00.000Z' },
    { path: one, rel: 'one.md', title: 'First one', project: 'name of -w-app', modified: '2026-01-01T00:00:00.000Z' }]);
  assert.deepEqual([...index.followedHandoffs()], [one], 'which the graph leaves out');
  assert.equal(h.rows.get(two).type, 'handoff');
  assert.equal((await index.read(two)).kind, 'handoff');
  assert.equal((await index.read(one)).content, '# First one');
});

test('a long note is in the index in parts that overlap, and a shorter text takes the extra parts away', async (t) => {
  const { h } = setup(t);
  const text = Array.from({ length: 30000 }, (_, i) => `word${i}`).join(' ');
  const a = h.write('kb/a.md', text);
  await h.pass();
  assert.ok(h.rows.size > 2);
  for (const r of h.rows.values()) assert.ok(r.body.length <= 70000 && r.id.startsWith(a));
  for (let i = 100; i < text.length; i += 997) assert.ok([...h.rows.values()].some((r) => r.body.includes(text.slice(i, i + 60))), String(i));
  h.write('kb/a.md', 'short');
  await h.pass();
  assert.deepEqual([...h.rows.keys()], [a]);
});

test('rows left by the run before go, and one file or a database that fails costs only itself', async (t) => {
  let broken = false;
  const { h, index } = setup(t);
  const { h: h2, index: index2 } = setup(t, { writeRows: () => { if (broken) throw new Error('database is locked'); } });
  h.rows.set('/old.md', { id: '/old.md', type: 'kb' });
  h.rows.set('/m.md', { id: '/m.md', type: 'memory' });
  h.write('kb/a.md');
  await h.pass();
  assert.deepEqual([...h.rows.keys()].sort(), ['/m.md', h.at('kb/a.md')].sort());

  broken = true;
  h2.write('kb/a.md', '# Title');
  await index2.refresh();
  assert.equal(index2.list().folders[0].files[0].title, 'Title');
  assert.match(String(h2.errors), /database is locked/);
  broken = false;
  let reads = 0;
  t.mock.method(fs.promises, 'open', ((real) => (...args) => { reads++; return real.apply(fs.promises, args); })(fs.promises.open));
  await index2.refresh();
  assert.equal(reads, 1, 'it is tried again');
  await index2.refresh();
  assert.equal(reads, 1);
  assert.equal(index.list().folders.length, 1);
});

test('memory notes take part in the links, and a change of theirs is told', async (t) => {
  const { h, index } = setup(t);
  const a = h.write('kb/a.md', '[[note]]');
  await h.pass();
  h.told = [];
  const note = h.at('claude/projects/-w-app/memory/note.md');
  index.memoryRows([{ id: note, title: 'w/app note.md', body: '[[a]]' }]);
  await index.memoryPassed();
  assert.deepEqual(h.links.resolve(a, 'n:note').map((n) => [n.title, n.where]), [['note.md', 'w/app']]);
  assert.deepEqual(h.told, [{ memory: true }]);
  assert.deepEqual(index.list().dead, []);
  index.keepMemory([note]);
  await index.memoryPassed();
  assert.equal(h.told.length, 1, 'a pass without a change tells nobody');
  index.keepMemory([]);
  await index.memoryPassed();
  assert.equal(h.links.get(note), null);
  assert.equal(h.told.length, 2);
});

test('the watch: a note, a list of handoffs or a folder starts a pass; other files do not', async (t) => {
  stopClock(t);
  const { h, index } = setup(t);
  await h.pass();
  h.write('kb/new.md');
  const poke = h.watched.get(h.at('kb'));
  assert.ok(poke);
  poke('change', 'x.png');
  t.mock.timers.tick(20000);
  await index.settled();
  assert.equal(h.rows.size, 0);
  poke('rename', 'new.md');
  t.mock.timers.tick(2000);
  await index.settled();
  assert.equal(h.rows.size, 1);
  h.folders = [];
  await index.foldersChanged();
  assert.ok(!h.watched.has(h.at('kb')), 'a folder that was taken out is no longer watched');
});

test('the watch: a folder with a dot in its name counts too, also the watched one itself', async (t) => {
  stopClock(t);
  const { h, index } = setup(t, { platform: 'linux' });
  h.folders = [h.at('v1.2')];
  const a = h.write('v1.2/a.md');
  await index.foldersChanged();
  const event = async (dir, type, name) => {
    h.watched.get(dir)(type, name);
    for (let i = 0; i < 5; i++) await new Promise((r) => { fs.stat(a, r); }); // it may look at the disk first
    await new Promise(setImmediate);
    t.mock.timers.tick(2000);
    await index.settled();
    return index.list().folders[0].files.map((f) => f.rel);
  };
  h.write('v1.2/2024.01/b.md');
  assert.deepEqual(await event(h.at('v1.2'), 'rename', '2024.01'), ['a.md', '2024.01/b.md']);
  fs.renameSync(h.at('v1.2/2024.01'), h.at('elsewhere'));
  assert.deepEqual(await event(h.at('v1.2'), 'rename', '2024.01'), ['a.md']);
  h.write('v1.2/c.md');
  h.write('v1.2/x.png');
  assert.deepEqual(await event(h.at('v1.2'), 'rename', 'x.png'), ['a.md'], 'a file that is no note starts no pass');
  fs.renameSync(h.at('v1.2'), h.at('v1.3'));
  assert.deepEqual(await event(h.at('v1.2'), 'rename', 'v1.2'), []);
  assert.equal(index.list().folders[0].state, 'missing');
});

test('the watch: a folder that is deleted is no longer watched, and is again when it is back', async (t) => {
  stopClock(t);
  const { h, index } = setup(t);
  const kb = h.at('kb');
  h.write('kb/a.md');
  await h.pass();
  const say = h.watched.get(kb);
  fs.rmSync(kb, { recursive: true });
  for (let i = 0; i < 100; i++) say('rename', goneName(kb));
  assert.ok(!h.watched.has(kb));
  t.mock.timers.tick(2000);
  await index.settled();
  assert.equal(index.list().folders[0].state, 'missing');
  t.mock.timers.tick(60000);
  await index.settled();
  assert.ok(!h.watched.has(kb), 'nothing to watch');
  h.write('kb/b.md');
  t.mock.timers.tick(60000);
  await index.settled();
  assert.deepEqual(index.list().folders[0].files.map((f) => f.rel), ['b.md']);
  assert.ok(h.watched.has(kb));
});

test('a file that could not be read is tried again, and nobody is told while nothing is different', async (t) => {
  const { h, index } = setup(t);
  const a = h.write('kb/a.md', '# Title');
  let isLocked = true;
  const real = fs.promises.open;
  t.mock.method(fs.promises, 'open', async (...args) => {
    if (isLocked) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
    return real.apply(fs.promises, args);
  });
  await h.pass();
  assert.equal(index.list().folders[0].files[0].error, 'EBUSY');
  await h.pass();
  assert.deepEqual(h.told, []);
  isLocked = false;
  assert.deepEqual(await h.pass(), [a]);
  const [file] = index.list().folders[0].files;
  assert.deepEqual([file.title, file.error], ['Title', undefined]);
  assert.ok(h.told.length > 0);
});

test('one changed file is told once, so the page draws its list once', async (t) => {
  const { h } = setup(t);
  for (let i = 0; i < 60; i++) h.write(`kb/${i}.md`);
  await h.pass();
  assert.ok(h.told.length > 1, 'of many files the page hears before the search has all of them');
  h.write('kb/3.md', '# Other title');
  await h.pass();
  assert.equal(h.told.length, 1);
});

const slowly = (h, ms) => (rows) => {
  const from = performance.now();
  while (performance.now() - from < ms);
  for (const r of rows) { h.rows.set(r.id, r); h.written.push(r.id); }
};
const until = async (is) => { for (let i = 0; i < 2000 && !is(); i++) await new Promise((r) => { setTimeout(r, 2); }); assert.ok(is(), String(is)); };

test('while the search is brought up to date for the first time, what is new is on the page at once', async (t) => {
  let writeRows;
  const { h, index } = setup(t, { writeRows: (rows) => writeRows(rows) });
  writeRows = slowly(h, 8);
  for (let i = 0; i < 80; i++) h.write(`claude/handoffs/${i}.md`, `# Handoff ${i}`, new Date(1.7e12 + i));
  const done = index.refresh();
  await until(() => h.written.length > 1);
  assert.equal(h.written[0], h.at('claude/handoffs/79.md'), 'the newest is written first');
  assert.ok(index.list().handoffs.files.every((f) => f.title.startsWith('Handoff ')), 'all have their titles');
  assert.deepEqual([index.isReading(), index.isListing()], [true, false], 'the search has not all of them, and the links have');

  h.told = [];
  index.memoryRows([{ id: '/m/CLAUDE.md', title: 'app CLAUDE.md', body: 'x' }]);
  await index.memoryPassed();
  assert.deepEqual(h.told, [{ memory: true }]);
  const late = h.write('claude/handoffs/late.md', '# Late one');
  h.told = [];
  index.refresh();
  await until(() => h.told.length);
  assert.equal(index.list().handoffs.files[0].title, 'Late one');
  await until(() => h.rows.has(late));
  assert.ok(h.written.length < 60, `${h.written.length} of 81 are written`);
  assert.equal(index.isReading(), true);
  await done;
  await index.settled();
  assert.deepEqual([h.rows.size, h.written.length, index.isReading()], [81, 81, false], 'each once');
});

test('texts that are too many to be held are read again when their turn comes', async (t) => {
  const { h, index } = setup(t);
  for (let i = 0; i < 6; i++) h.write(`kb/${i}.md`, `# Long ${i}\n${'word '.repeat(370000)}end${i}`);
  await h.pass();
  assert.equal(index.isReading(), false);
  for (let i = 0; i < 6; i++) assert.ok([...h.rows.values()].some((r) => r.id.startsWith(h.at(`kb/${i}.md`)) && r.body.endsWith(`end${i}`)), String(i));
});

test('a knowledge folder that is slow holds up neither the handoffs nor the plans', async (t) => {
  let answer;
  const { h, index } = setup(t, { reachable: (paths) => new Promise((resolve) => { answer = () => resolve(paths); }) });
  h.write('kb/a.md', '# Alpha');
  h.write('claude/handoffs/one.md', '# First one');
  h.write('claude/plans/p.md', '# Pier');
  const done = index.refresh();
  await until(() => h.told.length && h.rows.size === 2);
  const { handoffs, folders: [folder] } = index.list();
  assert.deepEqual([handoffs.state, handoffs.files[0].title, folder.state], ['ok', 'First one', 'loading']);
  assert.deepEqual([h.told[0].plans, index.isReading(), index.isListing()], [true, true, true]);
  answer();
  await done;
  assert.deepEqual([index.list().folders[0].files[0].title, index.isReading()], ['Alpha', false]);
});

test('plans that come, change and go are told, also when their folder is made later', async (t) => {
  stopClock(t);
  const { h, index } = setup(t, { watch: (dir, options, cb) => {
    if (!fs.existsSync(dir)) throw Object.assign(new Error('none'), { code: 'ENOENT' });
    h.watched.set(dir, cb);
    return Object.assign(new EventEmitter(), { close: () => h.watched.delete(dir) });
  } });
  const plans = h.at('claude/plans');
  await h.pass();
  assert.ok(!h.watched.has(plans));
  h.write('claude/plans/a.md', '# One');
  h.told = [];
  t.mock.timers.tick(60000);
  await index.settled();
  assert.ok(h.watched.has(plans));
  assert.deepEqual([h.told, h.rows.get('a.md').title], [[{ memory: false, plans: true }], 'One']);
  const event = async (type, name) => { h.told = []; h.watched.get(plans)(type, name); t.mock.timers.tick(2000); await index.settled(); return h.told; };
  h.write('claude/plans/a.md', '# Other');
  assert.deepEqual(await event('change', 'a.md'), [{ memory: false, plans: true }]);
  assert.deepEqual([(await index.plans()).map((p) => p.title), h.rows.get('a.md').title], [['Other'], 'Other']);
  assert.deepEqual(await event('change', 'a.md'), [], 'nothing is different');
  fs.rmSync(h.at('claude/plans/a.md'));
  assert.deepEqual(await event('rename', 'a.md'), [{ memory: false, plans: true }]);
  assert.deepEqual([await index.plans(), h.rows.size], [[], 0]);
});

/** Until it is so, with the clock standing still. */
// By the clock, not by how many turns: a busy computer needs many more of them to read the long notes.
const turns = async (is) => { for (const from = performance.now(); performance.now() - from < 30000 && !is();) await new Promise(setImmediate); assert.ok(is(), String(is)); };

/** Six notes of which the texts are too many to be held, so that the writer reads some again: those are for `again` (path) => nothing, or what the disk says. */
async function readAgain(t, h, again, count = 6) {
  const real = fs.promises.open;
  const seen = new Set();
  t.mock.method(fs.promises, 'open', async (file, ...rest) => {
    const answer = seen.has(file) ? again(file) : undefined;
    seen.add(file);
    return answer ? answer : real.call(fs.promises, file, ...rest);
  });
  for (let i = 0; i < count; i++) h.write(`kb/${i}.md`, `# Long ${i}\n${'word '.repeat(370000)}`, new Date(1.7e12 + i));
}
const isIn = (h, i) => h.rows.has(h.at(`kb/${i}.md`));
const LONG = [0, 1, 2, 3, 4, 5];

test('a note that is locked when its search rows are written is said to be missing, and is there a minute later', async (t) => {
  stopClock(t);
  const { h, index } = setup(t);
  let isLocked = true;
  await readAgain(t, h, () => isLocked && Promise.reject(Object.assign(new Error('busy'), { code: 'EBUSY' })));
  const minute = async () => { h.told = []; t.mock.timers.tick(60000); await index.settled(); await turns(() => true); };
  index.refresh();
  await turns(() => LONG.filter((i) => isIn(h, i)).length === 4 && h.errors.length === 2);
  await index.settled();
  assert.deepEqual([index.isReading(), index.list().reading, index.isListing()], [true, true, false], 'the search does not have all');
  await minute();
  assert.deepEqual([h.told, index.isReading()], [[], true], 'still locked: no page asks again for that');
  isLocked = false;
  await minute();
  await index.settled();
  assert.deepEqual([LONG.filter((i) => isIn(h, i)), h.told, index.isReading()], [LONG, [{ memory: false }], false]);
});

for (const [how, overrides] of [['is known not to answer', { answers: async () => false }], ['hangs in the middle', {}]]) {
  test(`a share that ${how} when a note of it is read again does not hold up the others`, async (t) => {
    stopClock(t);
    const { h, index } = setup(t, overrides);
    let asked = 0;
    await readAgain(t, h, () => { asked++; return new Promise(() => {}); }, 10);
    index.refresh();
    await turns(() => [...LONG, 6, 7, 8, 9].filter((i) => isIn(h, i)).length === 4);
    for (let i = 0; i < 50; i++) await new Promise(setImmediate); // the writer is at one of the other six
    h.write('claude/handoffs/old.md', '# Old one', new Date(1e12));
    index.refresh();
    // From when it is asked, and under a minute in all: after that minute it is tried once more, however few passes there were.
    let ticks = 0;
    await turns(() => { if (asked && ticks++ < 500) t.mock.timers.tick(100); return h.rows.has(h.at('claude/handoffs/old.md')); });
    // The second pass is one more try, when the first one was over before it.
    assert.ok(overrides.answers ? asked === 0 : asked === 1 || asked === 2, `a look at it for each pass, not for each of its notes: ${asked}`);
    assert.equal(index.isReading(), true);
  });
}

test('plans whose search rows cannot be written do not make the page ask in a circle', async (t) => {
  let fails = true;
  const { h, index } = setup(t, { writeRows: (rows) => {
    const from = performance.now();
    while (performance.now() - from < 150);
    if (fails) throw new Error('database is locked');
    for (const r of rows) h.rows.set(r.id, r);
  } });
  await h.pass();
  h.write('claude/plans/a.md', '# One');
  h.write('claude/plans/b.md', '# Two');
  h.told = [];
  assert.equal(await index.plansReady(), false);
  await new Promise((r) => { setTimeout(r, 1500); }); // the write ends 0.7 s after the answer
  await index.settled();
  assert.deepEqual([h.told, index.isReading()], [[], true]);
  fails = false;
  h.write('claude/plans/c.md', '# Three');
  assert.equal(await index.plansReady(), false, 'it takes longer than a search waits');
  await until(() => h.told.length);
  assert.deepEqual([h.rows.size, h.told, await index.plansReady()], [3, [{ memory: false }], true]);
});

test('plans that failed to be written are tried again by themselves, and then the page is told', async (t) => {
  stopClock(t);
  let fails = true;
  const { h, index } = setup(t, { writeRows: (rows) => { if (fails) throw new Error('disk is full'); for (const r of rows) h.rows.set(r.id, r); } });
  h.write('claude/plans/a.md', '# One');
  await h.pass();
  assert.deepEqual([await index.plansReady(), index.isReading()], [false, true]);
  fails = false;
  h.told = [];
  t.mock.timers.tick(60000);
  await index.settled();
  await turns(() => h.told.length);
  assert.deepEqual([h.rows.size, h.told, index.isReading()], [1, [{ memory: false }], false]);
});

test('memory rows that cannot be written are told of once, not at each look', async (t) => {
  const { h, index } = setup(t);
  await h.pass();
  const rows = [{ id: '/m/CLAUDE.md', title: 'app CLAUDE.md', body: 'x' }];
  h.told = [];
  for (let i = 0; i < 3; i++) { index.memoryRows(rows); await index.memoryPassed(); } // what memory-index.js does when the database refuses them
  assert.deepEqual(h.told, [{ memory: true }]);
  index.memoryRows([{ ...rows[0], body: 'other' }]);
  await index.memoryPassed();
  assert.equal(h.told.length, 2);
});

test('the search does not say that it has all while a folder chosen during the cleaning is still read', async (t) => {
  let answer = () => {};
  const { h, index } = setup(t, { reachable: async (paths) => (paths.some((p) => p.endsWith('slow')) ? new Promise((resolve) => { answer = () => resolve(paths); }) : paths) });
  for (let i = 0; i < 1500; i++) h.rows.set(`old${i}`, { id: `old${i}`, type: 'kb' });
  h.write('slow/late.md', '# Late');
  const deleteRows = h.rows.delete.bind(h.rows);
  let isChosen = false;
  h.rows.delete = (id) => { // the first of the old rows goes: just then the user chooses another folder
    if (!isChosen) { isChosen = true; h.folders = [h.at('slow')]; index.foldersChanged(); }
    return deleteRows(id);
  };
  index.refresh();
  await until(() => isChosen && ![...h.rows.keys()].some((id) => id.startsWith('old')));
  await new Promise((r) => { setTimeout(r, 100); });
  assert.deepEqual([index.isListing(), index.isReading()], [true, true]);
  answer();
  await until(() => !index.isReading());
  assert.ok(h.rows.has(h.at('slow/late.md')));
});

test('a few notes that are long are listed before the search has them, and it says that they are missing', async (t) => {
  let isSlow = false;
  const { h, index } = setup(t, { writeRows: (rows) => { const from = performance.now(); while (isSlow && performance.now() - from < 20); for (const r of rows) h.rows.set(r.id, r); } });
  await h.pass();
  isSlow = true;
  for (let i = 0; i < 3; i++) h.write(`claude/handoffs/${i}.md`, `# Long ${i}\n${'word '.repeat(60000)}`);
  h.told = [];
  const done = index.refresh();
  await until(() => h.told.length);
  assert.deepEqual([h.rows.size < 3, index.isReading(), index.list().handoffs.files.length], [true, true, 3]);
  await done;
  assert.equal(index.isReading(), false);
});

test('nothing is written or told after close', async (t) => {
  const { h, index } = setup(t);
  h.write('kb/a.md');
  const running = index.refresh();
  index.close();
  await running;
  assert.deepEqual([h.written, h.told, h.errors, h.watched.size], [[], [], [], 0]);
});

test('thousands of files: the main thread is free in between', async (t) => {
  // A busy computer can hold a process up once. What the app itself does is there each time.
  const each = [];
  while (each.length < 3 && !(each.at(-1) < 200)) each.push(await longestHold(t));
  assert.ok(each.at(-1) < 200, `${each.join(', ')} ms`);
});

/** The longest time in which nothing else had a turn, while thousands of notes are read for the first time. */
async function longestHold(t) {
  const { h, index } = setup(t);
  for (let i = 0; i < 3000; i++) h.write(`kb/${i % 30}/n${i}.md`, `# Note ${i}\n[[n${i + 1}]] [x](n${i + 30}.md)\n${'text '.repeat(200)}`);
  let longest = 0;
  let last = performance.now();
  const tick = setInterval(() => { const now = performance.now(); longest = Math.max(longest, now - last); last = now; }, 1);
  await h.pass();
  clearInterval(tick);
  assert.equal(index.list().folders[0].files.length, 3000);
  return Math.round(longest);
}

test('a folder on a share that does not answer is not looked at, says so, and is read once it answers', async (t) => {
  let isThere = false;
  const { h, index } = setup(t, { reachable: async (paths) => (isThere ? paths : []), answers: async () => isThere });
  const a = h.write('kb/a.md', '# Alpha');
  assert.deepEqual(await h.pass(), []);
  assert.deepEqual([index.list().folders[0].state, index.list().folders[0].error], ['failed', 'its drive or share does not answer']);
  isThere = true;
  assert.deepEqual(await h.pass(), [a]);
  isThere = false;
  assert.match((await index.read(a)).error, /does not answer/);
});

test('a file that became a link, or lies in a folder that became one, is not read by a pass', { skip: process.platform === 'win32' && 'links need a right there' }, async (t) => {
  const { h, index } = setup(t);
  h.write('outside/a.md', '# Secret');
  const a = h.write('kb/a.md', '# Mine');
  const b = h.write('kb/sub/a.md', '# Mine too');
  // Between the look at the folder and the read of its files.
  const real = fs.promises.open;
  t.mock.method(fs.promises, 'open', async (...args) => {
    if (args[0] === a) { fs.rmSync(a, { force: true }); fs.symlinkSync(h.at('outside/a.md'), a); }
    if (args[0] === b) { fs.rmSync(h.at('kb/sub'), { recursive: true, force: true }); fs.symlinkSync(h.at('outside'), h.at('kb/sub')); }
    return real.apply(fs.promises, args);
  });
  assert.deepEqual(await h.pass(), []);
  assert.deepEqual(index.list().folders[0].files.map((f) => f.error), ['ENOENT', 'ENOENT']);
  assert.equal((await index.read(b)).ok, false);
});

test('a pipe in the place of a note holds nothing up', { skip: process.platform === 'win32' && 'no such files there', timeout: 10000 }, async (t) => {
  const { h, index } = setup(t);
  const a = h.write('kb/a.md', '# Mine');
  await h.pass();
  fs.unlinkSync(a);
  execFileSync('mkfifo', [a]);
  assert.deepEqual(await index.read(a), { ok: false, error: 'This file is no longer there.' });
});

test('a file that grows while it is read is not read past the limit', async (t) => {
  const { h, index } = setup(t);
  h.write('kb/a.md', '# Small');
  const real = fs.promises.open;
  t.mock.method(fs.promises, 'open', async (...args) => {
    const handle = await real.apply(fs.promises, args);
    const { stat } = handle;
    handle.stat = async () => { const was = await stat.call(handle); fs.truncateSync(args[0], 0); fs.appendFileSync(args[0], Buffer.alloc(3 * 2 ** 20, 'x')); return was; };
    return handle;
  });
  assert.deepEqual(await h.pass(), []);
  assert.equal(index.list().folders[0].files[0].error, 'over 2 MB');
});

test('while many notes are read for the first time, the app has most of the time for itself', async (t) => {
  const writes = [];
  const { h } = setup(t, { writeRows: () => { const from = performance.now(); while (performance.now() - from < 15); writes.push([from, performance.now()]); } });
  for (let i = 0; i < 12; i++) h.write(`kb/${i}.md`);
  await h.pass();
  assert.equal(writes.length, 12);
  for (let i = 1; i < writes.length; i++) {
    const [from, to] = writes[i - 1], free = writes[i][0] - to;
    assert.ok(free > 2 * (to - from), `${free} ms free after a write of ${to - from} ms`);
  }
});

test('a file that is no text is listed with the reason, and not indexed', async (t) => {
  const { h, index } = setup(t);
  const a = h.write('kb/a.md', Buffer.from([0x89, 0x50, 0, 1, 2, 0xff]));
  h.write('kb/latin.md', Buffer.from('# Caf\xe9', 'latin1'));
  assert.deepEqual(await h.pass(), [h.at('kb/latin.md')]);
  assert.deepEqual(index.list().folders[0].files.map((f) => f.error), ['not a text file', undefined]);
  assert.deepEqual(await index.read(a), { ok: false, error: 'This file could not be read: not a text file.' });
});

test('while a folder is missing, the others are left alone until it is back', async (t) => {
  stopClock(t);
  const { h, index } = setup(t);
  h.write('kb/a.md');
  h.folders.push(h.at('usb'));
  await h.pass();
  const stats = t.mock.method(fs.promises, 'stat');
  const minute = async () => { t.mock.timers.tick(60000); await index.settled(); };
  await minute();
  await minute();
  assert.equal(stats.mock.callCount(), 0);
  h.write('usb/b.md');
  await minute();
  assert.deepEqual(index.list().folders.map((f) => [f.state, f.files.length]), [['ok', 1], ['ok', 1]]);
});

test('a folder that could not be watched is, once it can be, and is looked at then', async (t) => {
  stopClock(t);
  let isFull = true;
  const { h, index } = setup(t, { watch: () => { if (isFull) throw Object.assign(new Error('full'), { code: 'ENOSPC' }); return { on() {}, close() {} }; } });
  await h.pass();
  const a = h.write('kb/a.md');
  const minute = async () => { t.mock.timers.tick(60000); await index.settled(); };
  await minute();
  assert.equal(h.rows.size, 0);
  isFull = false;
  await minute();
  assert.deepEqual([...h.rows.keys()], [a]);
});
