'use strict';
// What session-cache.js writes when a transcript changes: which project path it uses, when a
// title typed in the CLI becomes the saved name, and what happens to folders with no project path.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const sessionCache = require('../session-cache');

const line = (o) => JSON.stringify(o) + '\n';
const user = (cwd, extra = {}) => line({ type: 'user', cwd, message: { role: 'user', content: 'hello' }, ...extra });
const title = (customTitle) => line({ type: 'custom-title', customTitle });

/** session-cache.js on a temporary projects folder and a small working copy of the tables it uses. */
function boot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-refresh-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const cache = new Map(), meta = new Map(), names = new Map(), search = new Map(), settings = new Map();
  const searchDeletes = [], nameWrites = [], said = [];
  let onBroadcast = () => {}, onSearchWrite = () => {};
  const context = () => ({
    PROJECTS_DIR: root, activeSessions: new Map(), log: { info() {}, error() {} },
    broadcast(channel, text) { if (channel === 'status-update') said.push(text); onBroadcast(channel, text); },
    db: {
      deleteCachedFolder(folder) { for (const [id, s] of cache) if (s.folder === folder) cache.delete(id); meta.delete(folder); },
      getCachedByFolder: (folder) => [...cache.values()].filter((s) => s.folder === folder),
      getCachedSession: (id) => cache.get(id) || null,
      upsertCachedSessions(list) { for (const s of list) cache.set(s.sessionId, s); },
      deleteCachedSession: (id) => cache.delete(id),
      deleteSearchFolder() {}, deleteSearchSession: (id) => searchDeletes.push(id),
      upsertSearchEntries(list) { onSearchWrite(); for (const e of list) search.set(e.id, e); },
      setFolderMeta: (folder, projectPath, indexMtimeMs, emptyPaths = []) => meta.set(folder, { folder, projectPath, indexMtimeMs, emptyPaths }),
      getFolderMeta: (folder) => meta.get(folder) || null,
      getAllFolderMeta: () => meta, getAllCached: () => [...cache.values()],
      getAllMeta: () => new Map([...names].map(([id, name]) => [id, { sessionId: id, name }])),
      getSetting: (key) => settings.get(key) || null, setSetting: (key, value) => settings.set(key, value), deleteSetting: (key) => settings.delete(key), getMeta: (id) => (names.has(id) ? { name: names.get(id) } : null),
      setName(id, name) { names.set(id, name); nameWrites.push(name); }, getWriteCount: () => performance.now(),
    },
  });
  sessionCache.init(context());
  let tick = 0;
  return {
    root, context, cache, meta, names, search, settings, searchDeletes, nameWrites, said,
    onBroadcast: (listen) => { onBroadcast = listen; },
    onSearchWrite: (listen) => { onSearchWrite = listen; },
    /** Adds text to a transcript and gives it a modification time no earlier write had. */
    append(folder, id, text) {
      const file = path.join(root, folder, id + '.jsonl');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.appendFileSync(file, text);
      const at = Date.now() / 1000 + 60 * ++tick;
      fs.utimesSync(file, at, at);
    },
    refresh: (folder) => sessionCache.refreshFolder(folder),
    listed: () => sessionCache.buildProjectsFromCache(false).map((p) => p.projectPath),
    /** The next time the windows are told of a change. */
    announced: () => new Promise((resolve) => {
      onBroadcast = (channel) => { if (channel === 'projects-changed') resolve(); };
    }),
    fullScan() {
      const done = this.announced();
      sessionCache.populateCacheViaWorker();
      return done;
    },
  };
}

test('a rename made in the app stays when the session goes on, and a newly typed title replaces it', (t) => {
  const h = boot(t);
  h.append('F', 's1', user('/p') + title('First'));
  h.refresh('F');
  assert.equal(h.names.get('s1'), 'First', 'a typed title becomes the name when there is none');

  h.names.set('s1', 'Mine');
  h.append('F', 's1', user('/p'));
  h.refresh('F');
  assert.equal(h.names.get('s1'), 'Mine');
  h.append('F', 's1', title('First'));   // the CLI writes the same title again
  h.refresh('F');
  assert.equal(h.names.get('s1'), 'Mine');
  assert.equal(h.search.get('s1').title, 'Mine hello');

  h.append('F', 's1', title('Second'));
  h.refresh('F');
  assert.equal(h.names.get('s1'), 'Second');
  assert.equal(h.search.get('s1').title, 'Second hello', 'the search row has the new name at once');
  assert.deepEqual(h.nameWrites, ['First', 'Second']);

  h.names.set('s1', null);
  h.append('F', 's1', user('/p'));
  h.refresh('F');
  assert.equal(h.names.get('s1'), 'Second', 'a cleared name goes back to the typed title');
});

test('a saved name stays when there is no cached title to compare with', (t) => {
  const h = boot(t);
  h.append('F', 's1', user('/p') + title('Typed'));
  h.names.set('s1', 'Mine');
  h.refresh('F');
  assert.equal(h.names.get('s1'), 'Mine', 'no cached row');

  // A row from before the title was cached: no title, and no head hash either.
  h.cache.set('s1', { ...h.cache.get('s1'), customTitle: null, headHash: null });
  h.append('F', 's1', user('/p'));
  h.refresh('F');
  assert.equal(h.names.get('s1'), 'Mine', 'a row that never held a title');
});

test('the full scan follows the same rule for names', async (t) => {
  const h = boot(t);
  h.append('F', 'renamed', user('/p') + title('Typed'));
  h.append('F', 'unnamed', user('/p') + title('Typed'));
  h.append('F', 'retitled', user('/p') + title('New'));
  h.names.set('renamed', 'Mine');
  h.names.set('retitled', 'Old');
  h.cache.set('retitled', { sessionId: 'retitled', folder: 'F', customTitle: 'Old', headHash: 'x' });
  await h.fullScan();
  assert.deepEqual(Object.fromEntries(h.names), { renamed: 'Mine', unnamed: 'Typed', retitled: 'New' });
  assert.equal(h.search.get('renamed').title, 'Mine hello');
  assert.equal(h.search.get('retitled').title, 'New hello');
});

test('a changed session\'s search row is not deleted first: the database compares it', (t) => {
  const h = boot(t);
  h.append('F', 's1', user('/p'));
  h.append('F', 's2', user('/p'));
  h.refresh('F');
  assert.deepEqual(h.searchDeletes, []);
  assert.equal(h.search.get('s1').body, 'hello\n');
  fs.rmSync(path.join(h.root, 'F', 's1.jsonl'));
  h.refresh('F');
  assert.deepEqual(h.searchDeletes, ['s1'], 'a deleted transcript still loses its row');
});

test('a folder keeps the project path it has while that directory exists, and is read again when it does not', (t) => {
  const h = boot(t);
  const project = path.join(h.root, 'work');
  fs.mkdirSync(project);
  h.append('F', 's1', user('/from-the-transcript'));
  h.meta.set('F', { folder: 'F', projectPath: project, indexMtimeMs: 0 });
  h.refresh('F');
  assert.equal(h.cache.get('s1').projectPath, project);

  fs.rmdirSync(project);
  h.append('F', 's1', user('/from-the-transcript'));
  h.refresh('F');
  assert.equal(h.cache.get('s1').projectPath, '/from-the-transcript');
  assert.equal(h.meta.get('F').projectPath, '/from-the-transcript');
});

test('a folder with no project path is looked at once, and again when a transcript in it changes', (t) => {
  const h = boot(t);
  h.append('F', 's1', line({ type: 'summary' }));
  assert.deepEqual(h.listed(), []);
  assert.equal(h.meta.get('F').projectPath, null, 'the answer is kept');

  h.append('F', 's1', user('/p'));
  assert.deepEqual(h.listed(), [], 'building the list does not read the folder again');
  sessionCache.reconcileCacheFromFilesystem();
  assert.deepEqual(h.listed(), ['/p'], 'the folder check does');
});

// --- Refreshing only what the watcher reported ---

/** One indexed folder with two sessions, checked whole, and a count of the files looked at. */
function bootChecked(t) {
  const h = boot(t);
  h.append('F', 's1', user('/p', { timestamp: '2026-01-01T00:00:00Z' }));
  h.append('F', 's2', user('/p', { timestamp: '2026-01-01T00:00:00Z' }));
  h.refresh('F');
  h.report = (...ids) => sessionCache.refreshFolder('F', new Set(ids));
  h.later = (extra) => user('/p', { timestamp: '2026-01-02T00:00:00Z', ...extra });
  return h;
}

test('only the reported transcripts are looked at', (t) => {
  const h = bootChecked(t);
  h.append('F', 's1', h.later());
  h.append('F', 's2', h.later());
  assert.equal(h.report('s1'), true);
  assert.deepEqual([h.cache.get('s1').messageCount, h.cache.get('s2').messageCount], [2, 1]);
  assert.equal(h.report('s1'), false, 'the same report again: the file has not changed');
  assert.equal(h.report('s2', 'never-there'), true);
  assert.equal(h.cache.get('s2').messageCount, 2);
});

test('a reported transcript can be new or gone', (t) => {
  const h = bootChecked(t);
  h.append('F', 's3', h.later());
  assert.equal(h.report('s3'), true);
  assert.equal(h.cache.get('s3').projectPath, '/p');
  fs.rmSync(path.join(h.root, 'F', 's3.jsonl'));
  assert.equal(h.report('s3'), true);
  assert.deepEqual([...h.cache.keys()], ['s1', 's2']);
  assert.deepEqual(h.searchDeletes, ['s3']);
  assert.equal(h.report('s3'), false);
});

test('a refresh says the list is unchanged when a transcript got lines the list does not show', (t) => {
  const h = bootChecked(t);
  h.append('F', 's1', line({ type: 'mode', mode: 'plan' }));
  assert.equal(h.report('s1'), false);
  const file = fs.statSync(path.join(h.root, 'F', 's1.jsonl'));
  assert.equal(h.cache.get('s1').fileMtime, file.mtime.toISOString(), 'the row is current all the same');
  h.append('F', 's1', title('Typed'));
  assert.equal(h.report('s1'), true, 'a typed title is shown');
});

test('a folder not checked whole in this run is, whatever was reported', (t) => {
  const h = bootChecked(t);
  h.append('F', 's1', h.later());
  h.append('F', 's2', h.later());
  const { cache, meta } = h;
  const fresh = boot(t);   // the next run of the app: the same tables, nothing checked yet
  fs.cpSync(path.join(h.root, 'F'), path.join(fresh.root, 'F'), { recursive: true, preserveTimestamps: true });
  for (const [id, row] of cache) fresh.cache.set(id, row);
  for (const [folder, row] of meta) fresh.meta.set(folder, row);
  sessionCache.refreshFolder('F', new Set(['s1']));
  assert.equal(fresh.cache.get('s2').messageCount, 2);
});

test('a change nobody reported is found by a recheck and by the next start, not hidden by later reports', (t) => {
  const h = bootChecked(t);
  h.append('F', 's2', h.later());
  h.append('F', 's1', h.later());
  const stored = h.meta.get('F').indexMtimeMs;
  h.report('s1');
  assert.equal(h.meta.get('F').indexMtimeMs, stored, 'the stored time still says: look again');
  assert.equal(sessionCache.reconcileCacheFromFilesystem(), false, 'an ordinary check trusts the reports');
  assert.equal(h.cache.get('s2').messageCount, 1);
  assert.equal(sessionCache.reconcileCacheFromFilesystem({ recheck: true }), true);
  assert.equal(h.cache.get('s2').messageCount, 2);
});

test('a folder whose rows were removed is indexed again at the next check', (t) => {
  const h = bootChecked(t);
  h.cache.clear();   // what remove-project does
  h.meta.delete('F');
  assert.deepEqual(h.listed(), ['/p']);   // gives the folder a row again, with no index time
  sessionCache.reconcileCacheFromFilesystem();
  assert.deepEqual([...h.cache.keys()], ['s1', 's2']);
});

test('a recheck drops a folder that is gone', (t) => {
  const h = bootChecked(t);
  fs.rmSync(path.join(h.root, 'F'), { recursive: true });
  assert.equal(sessionCache.reconcileCacheFromFilesystem({ recheck: true }), true);
  assert.equal(h.cache.size, 0);
});

test('a change one window\'s list request picked up is still announced to the others', (t) => {
  const h = bootChecked(t);
  h.append('F', 's1', h.later());
  sessionCache.reconcileCacheFromFilesystem();   // what a list request does at times
  assert.equal(h.cache.get('s1').messageCount, 2);
  assert.equal(h.report('s1'), true, 'the watcher\'s event for it comes after that');
  assert.equal(h.report('s1'), false);
});

test('a new project folder without sessions counts as a change once, also when a list request saw it first', (t) => {
  const h = boot(t);
  h.append('E', 'seed', line({ type: 'project-seed', cwd: '/e' }));
  assert.deepEqual(h.listed(), ['/e']);
  assert.equal(sessionCache.refreshFolder('E'), true);
  assert.equal(sessionCache.refreshFolder('E'), false);
  fs.rmSync(path.join(h.root, 'E'), { recursive: true });
  assert.equal(sessionCache.refreshFolder('E'), true);
  assert.equal(sessionCache.refreshFolder('E'), false);
});

// --- Two projects in one folder ("my app" and "my-app" have the same folder name) ---

const seed = (cwd) => line({ type: 'project-seed', cwd });

/** The shared folder, checked whole, with one session of the first project. */
function bootShared(t) {
  const h = boot(t);
  h.append('-w-my-app', 'a1', user('/w/my app', { timestamp: '2026-01-01T00:00:00Z' }));
  h.refresh('-w-my-app');
  h.report = (...ids) => sessionCache.refreshFolder('-w-my-app', new Set(ids));
  return h;
}

test('a reported session of the other project in a folder gets the path of its own project', (t) => {
  const h = bootShared(t);
  h.append('-w-my-app', 'b1', user('/w/my-app'));
  assert.equal(h.report('b1'), true);
  assert.equal(h.cache.get('b1').projectPath, '/w/my-app');
  assert.equal(h.cache.get('a1').projectPath, '/w/my app');
  h.append('-w-my-app', 'a1', user('/w/my app'));
  h.report('a1');
  assert.equal(h.cache.get('a1').projectPath, '/w/my app');
  assert.deepEqual(h.listed().sort(), ['/w/my app', '/w/my-app']);
});

test('a project without a session stays listed when another transcript of its folder is reported', (t) => {
  const h = bootShared(t);
  h.append('-w-my-app', 'seed', seed('/w/my-app'));
  assert.equal(h.report('seed'), true, 'a new project is news for the list');
  assert.deepEqual(h.listed().sort(), ['/w/my app', '/w/my-app']);
  h.append('-w-my-app', 'a1', line({ type: 'mode', mode: 'plan' }));
  assert.equal(h.report('a1'), false);
  assert.deepEqual(h.listed().sort(), ['/w/my app', '/w/my-app']);
});

test('a project whose only transcript, without a conversation, is deleted leaves the list', (t) => {
  const h = bootShared(t);
  h.append('-w-my-app', 'seed', seed('/w/my-app'));
  h.report('seed');
  fs.rmSync(path.join(h.root, '-w-my-app', 'seed.jsonl'));
  assert.equal(h.report('seed'), true);
  assert.deepEqual(h.listed(), ['/w/my app']);
});

test('a transcript that gets its first message no longer stands for an empty project', (t) => {
  const h = bootShared(t);
  h.append('-w-my-app', 'b1', seed('/w/my-app'));
  h.report('b1');
  h.append('-w-my-app', 'b1', user('/w/my-app'));
  h.report('b1');
  assert.deepEqual(h.meta.get('-w-my-app').emptyPaths, []);
  fs.rmSync(path.join(h.root, '-w-my-app', 'b1.jsonl'));
  h.report('b1');
  assert.deepEqual(h.listed(), ['/w/my app']);
});

test('a project leaves the list with its last transcript, also when its directory is still there', (t) => {
  const h = boot(t);
  const project = path.join(h.root, 'work');
  fs.mkdirSync(project);
  h.append('F', 's1', user(project));
  h.refresh('F');
  assert.deepEqual(h.listed(), [project]);
  fs.rmSync(path.join(h.root, 'F', 's1.jsonl'));
  assert.equal(sessionCache.refreshFolder('F', new Set(['s1'])), true);
  assert.deepEqual(h.listed(), []);
});

test('one changed transcript is the only one opened, whatever else is in its folder', (t) => {
  const h = boot(t);
  const project = path.join(h.root, 'work');
  fs.mkdirSync(project);
  for (let i = 0; i < 20; i++) h.append('F', 's' + i, user(project));
  h.append('F', 'empty', seed(project));
  h.refresh('F');
  h.append('F', 's7', user(project));
  const opened = new Set();
  const { openSync } = fs;
  t.mock.method(fs, 'openSync', (file, ...rest) => { opened.add(path.basename(String(file))); return openSync(file, ...rest); });
  assert.equal(sessionCache.refreshFolder('F', new Set(['s7'])), true);
  assert.deepEqual([...opened], ['s7.jsonl']);
  opened.clear();
  sessionCache.reconcileCacheFromFilesystem();
  assert.equal(opened.size, 0, 'and a check of an unchanged folder opens none');
});

test('what is reported while the whole folder is being scanned is found right after the scan', async (t) => {
  const h = boot(t);
  h.append('F', 's1', user('/p'));
  const scanned = h.fullScan();
  assert.equal(h.refresh('F'), false, 'left to the scan');
  assert.equal(h.cache.size, 0);
  h.append('G', 's2', user('/q'));
  await scanned;
  assert.deepEqual([...h.cache.keys()].sort(), ['s1', 's2']);
});

// --- A computer without any session ---

/** The list request as main.js wires it, on this cache. Counts the scans. */
function bootLists(h) {
  const { createProjectLists } = require('../project-lists');
  const src = require('../test-support/source-cut').cut('main.js', "const projectLists = require('./project-lists').createProjectLists({", '});\nipcMain.handle(\'get-project-lists\'') + '});';
  const count = { scans: 0 };
  const lists = new Function('require', 'log', 'isCachePopulated', 'isSearchIndexPopulated', 'populateCacheViaWorker',
    'reconcileCacheFromFilesystem', 'projectsWatcher', 'sessionCache', 'projects', src + '\nreturn projectLists;')(
    () => ({ createProjectLists }), { error: (...a) => assert.fail(a.join(' ')) }, () => h.cache.size > 0, () => h.search.size > 0,
    () => { count.scans++; sessionCache.populateCacheViaWorker(); }, sessionCache.reconcileCacheFromFilesystem, { running: () => true },
    sessionCache, { buildProjectTrees: (all) => all.map(() => ({ projects: [] })) });
  return { count, read: async () => (await lists.read()).projects.map((p) => p.projectPath) };
}

test('a computer without a session is scanned once, and a project added there is listed', { timeout: 10000 }, async (t) => {
  const h = boot(t);
  const lists = bootLists(h);
  const scanned = h.announced();
  assert.deepEqual(await lists.read(), []);
  await scanned;
  h.append('-w-app', 'seed', seed('/w/app'));
  sessionCache.refreshFolder('-w-app');
  assert.deepEqual(await lists.read(), ['/w/app']);
  assert.equal(lists.count.scans, 1);
});

test('a projects folder that does not exist yet is an empty one, not a failed scan', { timeout: 10000 }, async (t) => {
  const h = boot(t);
  fs.rmdirSync(h.root);
  const lists = bootLists(h);
  const scanned = h.announced();
  assert.deepEqual(await lists.read(), []);
  await scanned;
  assert.deepEqual(await lists.read(), []);
  assert.equal(lists.count.scans, 1);
  h.append('-w-app', 's1', user('/w/app'));
  assert.equal(sessionCache.reconcileCacheFromFilesystem({ recheck: true }), true);
  assert.deepEqual(await lists.read(), ['/w/app']);
});

// --- The scan and the check in worker threads (folder-scan.js) ---

const waitFor = async (done, what) => {
  for (let i = 0; i < 500; i++) {
    if (done()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail('waited 5 s for ' + what);
};
const tables = (h) => JSON.parse(JSON.stringify([h.cache, h.meta, h.search].map((map) => [...map].sort(([a], [b]) => (a < b ? -1 : 1)))));

test('the scan in several threads keeps what reading one folder after the other keeps', async (t) => {
  const fill = (h) => {
    for (let i = 0; i < 90; i++) h.append(i % 3 ? 'big' : 'F' + (i % 9), 's' + i, user(i % 3 ? '/big' : '/f' + (i % 9)) + (i % 7 ? '' : title('T' + i)));
    h.append('empty', 'seed', seed('/empty'));
    fs.mkdirSync(path.join(h.root, 'memory-only'));
    return h;
  };
  const one = fill(boot(t));
  sessionCache.reconcileCacheFromFilesystem();
  const { root } = one;
  const before = tables(one);
  for (const map of [one.cache, one.meta, one.search]) map.clear();
  await one.fullScan();
  await waitFor(() => !one.settings.size, 'the search entries');
  assert.equal(one.root, root);
  assert.equal(one.cache.size, 90);
  const bare = (rows) => JSON.parse(JSON.stringify(rows), (key, value) => (key === 'bytesRead' ? undefined : value));
  assert.deepEqual(bare(tables(one)), bare(before));
  assert.equal(sessionCache.reconcileCacheFromFilesystem(), false, 'and nothing is left to read');
});

test('the windows get the list before the search entries are written, the newest sessions come first', async (t) => {
  const h = boot(t);
  for (let i = 0; i < 30; i++) h.append('F', 's' + i, user('/p', { timestamp: new Date(Date.UTC(2026, 0, 1 + i)).toISOString() }));
  await h.fullScan();
  assert.deepEqual([h.listed(), h.cache.size], [['/p'], 30]);
  assert.ok(h.search.size < 30, 'not all of them yet');
  await waitFor(() => h.search.size === 30 && !h.settings.size, 'the search entries');
  assert.deepEqual([...h.search.keys()].slice(0, 2), ['s29', 's28']);
});

test('a quit in the middle: the next start goes on with the search entries, or scans again', async (t) => {
  const h = boot(t);
  for (let i = 0; i < 30; i++) h.append('F', 's' + i, user('/p'));
  await h.fullScan();
  sessionCache.close();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(h.search.size < 30, 'nothing is written after the close');
  assert.equal(h.settings.size, 1);
  await sessionCache.startIndexing({ empty: false });
  await waitFor(() => !h.settings.size, 'the search entries');
  assert.equal(h.search.size, 30);

  const scan = sessionCache.startIndexing({ empty: true });
  assert.equal(sessionCache.indexed(() => true), false, 'half a list is not shown');
  sessionCache.close();
  await scan;
  h.cache.delete('s3');
  const done = h.announced();
  sessionCache.init(h.context());
  sessionCache.startIndexing({ empty: false });
  await done;
  assert.equal(h.cache.size, 30, 'the scan was made again');
});

test('what is written on during the scan is found, also when a later change in the folder was read by it', async (t) => {
  const h = boot(t);
  for (let i = 0; i < 300; i++) h.append('F', 's' + String(i).padStart(3, '0'), user('/p').repeat(20));
  let changed = false;
  const done = new Promise((resolve) => h.onBroadcast((channel, text) => {
    if (channel === 'projects-changed') resolve();
    // The first files are read, the last ones are not.
    if (changed || !/\(\d+\/300\)/.test(text)) return;
    changed = true;
    h.append('F', 's000', user('/p'));
    h.append('F', 'new', user('/p'));
    h.append('F', 's299', user('/p'));
  }));
  sessionCache.populateCacheViaWorker();
  await done;
  assert.ok(changed);
  assert.deepEqual(['s000', 'new', 's299'].map((id) => h.cache.get(id)?.messageCount), [21, 1, 21]);
});

test('the status line says that the search is being prepared, also when a start goes on with it, and how it ended', async (t) => {
  const h = boot(t);
  for (let i = 0; i < 30; i++) h.append('F', 's' + i, user('/p'));
  await h.fullScan();
  await waitFor(() => /^Preparing the search/.test(h.said.at(-1)), 'the first word of it');
  await waitFor(() => !h.settings.size, 'the search entries');
  await waitFor(() => /^Indexed 30 sessions/.test(h.said.at(-1)), 'the end');

  h.settings.set('indexUnfinished', 'search');
  h.said.length = 0;
  await sessionCache.startIndexing({ empty: false });
  await waitFor(() => !h.settings.size, 'the search entries');
  assert.match(h.said[0], /^Preparing the search \(0\/30\)/);
  await waitFor(() => h.said.at(-1) === 'The search is ready', 'the end');

  for (const start of [() => sessionCache.populateCacheViaWorker(), () => sessionCache.startIndexing({ empty: false })]) {
    h.settings.set('indexUnfinished', 'search');
    h.said.length = 0;
    let writes = 0;
    h.onSearchWrite(() => { if (++writes === 2) throw new Error('disk is full'); });
    await start();
    await waitFor(() => /disk is full/.test(h.said.at(-1)), 'the failure');
    assert.equal(h.settings.get('indexUnfinished'), 'search', 'the next start goes on');
  }
});

test('the check in a worker finds what the one on the main thread finds, and who asks meanwhile shares it', async (t) => {
  const h = boot(t);
  h.append('F', 's1', user('/p'));
  h.append('G', 's2', user('/q'));
  assert.equal(await sessionCache.checkFolders(), true);
  assert.deepEqual([...h.cache.keys()].sort(), ['s1', 's2']);
  assert.equal(await sessionCache.checkFolders(), false);
  h.append('G', 's2', user('/q', { slug: 'new' }));
  fs.rmSync(path.join(h.root, 'F'), { recursive: true });
  const one = sessionCache.checkFolders();
  assert.equal(sessionCache.checkFolders(), one);
  assert.equal(await one, true);
  assert.deepEqual([...h.cache.values()].map((s) => [s.sessionId, s.slug]), [['s2', 'new']]);
  assert.ok(sessionCache.checkedAt() > 0);
});

test('at a start the watch comes first, then the check, then the window', () => {
  const start = require('../test-support/source-cut').cut('main.js', '    log.info(`[startup] Switchboard', '    // Token store: opened 3 s later');
  const at = ['startProjectsWatcher();', 'sessionCache.startIndexing(', 'createWindow('].map((step) => start.indexOf(step));
  assert.ok(at[0] > 0 && at[0] < at[1] && at[1] < at[2], String(at));
});
