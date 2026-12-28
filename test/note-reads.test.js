'use strict';
// A note that an earlier run of the app read is not read again (knowledge-index.js, note-reads.js,
// note-reads-db.js), and what else the start of the app leaves for later or does once.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createKnowledgeIndex } = require('../knowledge-index');
const { createLinkIndex } = require('../link-index');
const { noteReads } = require('../note-reads');
const { useCompileCache, tidy } = require('../compile-cache');
const { createThreadHost } = require('../test-support/thread-host');

const APP_DIR = path.join(__dirname, '..');

/** Knowledge folders on real files; run() is a start of the app on what the one before left. */
function setup(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-reads-')));
  const at = (...parts) => path.join(root, ...parts);
  const rows = new Map(), kept = new Map();
  const h = { at, rows, kept, code: 'one' };
  h.write = (rel, text, time = new Date(1.7e12)) => {
    const file = at(rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    fs.utimesSync(file, time, time);
    return file;
  };
  const db = {
    listNoteReads: (readAs) => [...kept.values()].filter((r) => r.readAs === readAs),
    putNoteRead: (r, readAs) => { kept.set(r.path, { ...r, readAs }); },
    keepNoteReads: (isKept) => { for (const r of [...kept.values()]) if (!isKept(r.kind, r.path)) kept.delete(r.path); },
  };
  h.run = async () => {
    const written = [], opened = [];
    const links = createLinkIndex({ projectsDir: at('claude/projects') });
    const index = createKnowledgeIndex({
      links, handoffsDir: at('claude/handoffs'), plansDir: at('claude/plans'), folders: () => [at('kb')], projectName: (slug) => slug,
      entryIds: (type) => [...rows.values()].filter((r) => r.type === type).map((r) => r.id),
      deleteRows: (_type, ids) => { for (const id of ids) rows.delete(id); },
      writeRows: (list) => { for (const r of list) { rows.set(r.id, r); written.push(r.id); } },
      changed() {}, log: { info() {}, warn: (...a) => assert.fail(a.join(' ')), error: (...a) => assert.fail(a.join(' ')) },
      watch: () => ({ on() {}, close() {} }), reads: noteReads(db, { code: () => h.code }),
    });
    const { open } = fs.promises;
    fs.promises.open = (file, ...rest) => { opened.push(file); return open.call(fs.promises, file, ...rest); };
    try { await index.refresh(); } finally { fs.promises.open = open; }
    const { folders: [folder], dead, reading } = index.list();
    index.close();
    return { opened: opened.sort(), written: written.sort(), links, dead, reading, titles: folder.files.map((f) => f.title) };
  };
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return h;
}

test('the next start reads no note again, and knows the same titles and links', async (t) => {
  const h = setup(t);
  const a = h.write('kb/a.md', '# Alpha\n[[beta]] [[none]]');
  const b = h.write('kb/sub/b.md', `---\nname: beta\n---\n${'long '.repeat(30000)}`);
  const first = await h.run();
  assert.deepEqual(first.opened, [a, b]);
  const again = await h.run();
  assert.deepEqual([again.opened, again.written], [[], []]);
  assert.deepEqual([again.titles, again.dead, again.reading], [first.titles, first.dead, false]);
  assert.deepEqual(again.dead, [[a, 1]]);
  assert.deepEqual(again.links.resolve(a, 'n:beta'), first.links.resolve(a, 'n:beta'));
  assert.deepEqual((await again.links.backlinks(b)).map((n) => n.path), [a]);
});

test('one that changed while the app was closed is read, and one that went is forgotten', async (t) => {
  const h = setup(t);
  const a = h.write('kb/a.md', '# Alpha');
  const b = h.write('kb/b.md', '# Beta');
  const c = h.write('kb/c.md', '# Gone');
  await h.run();
  h.write('kb/b.md', '# Bets', new Date(1.71e12)); // as long as before
  fs.unlinkSync(c);
  const again = await h.run();
  assert.deepEqual([again.opened, again.titles], [[b], ['Alpha', 'Bets']]);
  assert.deepEqual([...h.kept.keys()].sort(), [a, b]);
  assert.deepEqual([...h.rows.keys()].sort(), [a, b]);
});

test('one that got new text and kept its time and size, as a copy or a sync leaves it, is read', async (t) => {
  const h = setup(t);
  h.write('kb/a.md', '# Alpha');
  const b = h.write('kb/b.md', '# Beta');
  await h.run();
  await new Promise((resolve) => setTimeout(resolve, 20)); // a disk counts in steps of some ms
  h.write('kb/b.md', '# Bets');
  const again = await h.run();
  assert.deepEqual([again.opened, again.titles], [[b], ['Alpha', 'Bets']]);
});

test('a note without all its search rows, and all of them after a change of the code that reads, are read again', async (t) => {
  const h = setup(t);
  const a = h.write('kb/a.md', '# Alpha');
  const b = h.write('kb/b.md', 'long '.repeat(30000));
  await h.run();
  h.rows.delete(`${b}\u001f1`);
  assert.deepEqual((await h.run()).opened, [b]);
  assert.ok(h.rows.has(`${b}\u001f1`));
  h.code = 'two';
  assert.deepEqual((await h.run()).opened, [a, b]);
  assert.deepEqual((await h.run()).opened, []);
});

test('the real tables: what was read of a note, and the repository of a worktree', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-reads-db-'));
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', SWITCHBOARD_DATA_DIR: dir };
  const host = createThreadHost({ execPath: require('electron'), cwd: APP_DIR, env });
  try {
    const r = await host.run({ env, code: `const db = require(${JSON.stringify(path.join(APP_DIR, 'db.js'))});
      const note = (path) => ({ path, kind: 'kb', mtimeMs: 1700000000000.123, ctimeMs: 1700000000001.5, size: 3, title: 'T', name: '', parts: 1, keys: '["n:x"]' });
      db.putNoteRead(note('/a'), 'one'); db.putNoteRead(note('/b'), 'one'); db.putNoteRead(note('/c'), 'other');
      db.keepNoteReads((kind, path) => kind === 'kb' && path !== '/b');
      db.upsertProjectFolder({ projectId: 'p', path: '/repo', mode: 'in-place' });
      db.upsertProjectFolder({ projectId: 'p', path: '/tree', mode: 'worktree', sourcePath: '/repo' });
      console.log(JSON.stringify([db.listNoteReads('one'), db.listNoteReads('other').length, ['/repo', '/tree', '/none'].map(db.worktreeSourceOf)]));
      db.closeDb();` });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout.trim().split('\n').pop()), [
      [{ path: '/a', kind: 'kb', mtimeMs: 1700000000000.123, ctimeMs: 1700000000001.5, size: 3, title: 'T', name: '', parts: 1, keys: '["n:x"]' }], 1, [null, '/repo', null]]);
  } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
});

test('what V8 compiled is kept in the folder of the data, and a start without that goes on', () => {
  const asked = [];
  let later;
  const node = { enableCompileCache: (dir) => { asked.push(dir); return { status: 1 }; }, getCompileCacheDir: () => { asked.push('tidied'); throw new Error('no'); }, flushCompileCache: () => { asked.push('written'); }, constants: { compileCacheStatus: { ENABLED: 1 } } };
  assert.equal(useCompileCache('/data', { node, setTimer: (fn) => { later = fn; } }), true);
  later();
  assert.deepEqual(asked, [path.join('/data', 'compiled'), 'tidied'], 'the end of the process writes them: that is one piece in which everything stands still');
  assert.equal(useCompileCache('/data', { node: { ...node, enableCompileCache: () => ({ status: 0 }) } }), false);
  assert.equal(useCompileCache('/data', { node: { enableCompileCache() { throw new Error('no'); } } }), false);
  assert.equal(useCompileCache('/data', { node: {} }), false);
});

test('main asks for the compiled files before it loads its own, and reads the agent files after the list', () => {
  const src = fs.readFileSync(path.join(APP_DIR, 'main.js'), 'utf8');
  const at = src.indexOf("require('./compile-cache')");
  assert.ok(src.indexOf("app.setPath('userData'") < at, 'the place of the data is known');
  assert.ok(at < src.indexOf("require('electron-log')") && at < src.indexOf("require('./mcp-bridge')"));
  assert.match(src, /did-finish-load', \(\) => sessionCache\.whenListed\(\)\.then\(\(\) => \{ setTimeout\(memoryIndex\.refresh,/);
});

test('a change of the notes that reaches a window whose scripts still load is no error, and a later one is shown', () => {
  const { cut, load } = require('../test-support/source-cut');
  const done = [];
  let tell;
  const globals = {
    window: { api: { onNotesChanged: (fn) => { tell = fn; } } },
    loadMemoryFiles: () => done.push('files'), loadNotes: () => done.push('notes'), loadPlans: () => done.push('plans'), memorySearch: null, notesChanges: 0, refreshOpenNote: () => done.push('open'),
  };
  const page = load(cut('public/plans-memory-view.js', 'window.api.onNotesChanged?.(', '/** The whole list; the search is over. */'), { file: 'public/plans-memory-view.js', globals });
  tell({ memory: true });
  assert.deepEqual(done, []);
  page.activeTab = 'memory';
  tell({ memory: true });
  assert.deepEqual(done, ['files', 'notes', 'open']);
  done.length = 0;
  tell({ memory: false, plans: true });
  assert.deepEqual(done, ['plans', 'notes', 'open']);
});

test('a table of the first days, without the time of the last change, gets it, and its notes are read again', async () => {
  const code = `const Database = require('better-sqlite3'); const db = new Database(':memory:');
    db.exec("CREATE TABLE note_reads (path TEXT NOT NULL, kind TEXT NOT NULL, mtimeMs REAL NOT NULL, size INTEGER NOT NULL, title TEXT NOT NULL, name TEXT NOT NULL, parts INTEGER NOT NULL, keys TEXT NOT NULL, readAs TEXT NOT NULL, PRIMARY KEY (kind, path))");
    db.exec("INSERT INTO note_reads VALUES ('/a', 'kb', 5, 3, 'T', '', 1, '[]', 'one')");
    const store = () => require(${JSON.stringify(path.join(APP_DIR, 'note-reads-db.js'))}).noteReadsStore(db, { writing: (act) => act });
    store(); console.log(JSON.stringify(store().listNoteReads('one').map((r) => r.ctimeMs)));`;
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
  const r = await createThreadHost({ execPath: require('electron'), cwd: APP_DIR, env }).run({ env, code });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), '[0]');
});

test('what V8 compiled does not grow: other versions, halves of files and too many of them go', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-compiled-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const now = path.join(root, 'v24-now');
  const put = (...names) => { const file = path.join(root, ...names); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, 'x'); return file; };
  put('v22-older', '1a2b3c4d');
  put('v24-now', '1a2b3c4d');
  put('v24-now', '2a2b3c4d.fresh1'); // another one may be writing it
  fs.utimesSync(put('v24-now', '3a2b3c4d.Xy12Zz'), 1e9, 1e9);
  await tidy(root, now);
  assert.deepEqual([fs.readdirSync(root), fs.readdirSync(now).sort()], [['v24-now'], ['1a2b3c4d', '2a2b3c4d.fresh1']]);
  await tidy(root, now, { most: 1 });
  assert.deepEqual(fs.readdirSync(now), []);
  await tidy(root, path.join(root, '..')); // it answers another folder than one in there
  await tidy(root, undefined);
  assert.deepEqual(fs.readdirSync(root), ['v24-now']);
});

test('an AppImage, which is at another place at each start, keeps nothing that no start would find', () => {
  const node = { enableCompileCache: () => ({ status: 1 }), constants: { compileCacheStatus: { ENABLED: 1 } } };
  const start = (env, appDir) => useCompileCache('/data', { node, setTimer() {}, env, appDir });
  const env = { APPIMAGE: '/home/me/Switchboard.AppImage', APPDIR: '/tmp/.mount_SwitchAb12' };
  assert.equal(start(env, '/tmp/.mount_SwitchAb12/resources/app.asar'), false);
  assert.equal(start(env, '/opt/Switchboard/resources/app.asar'), true, 'only started from a terminal of one');
  assert.equal(start({}, '/tmp/.mount_SwitchAb12/resources/app.asar'), true);
});
