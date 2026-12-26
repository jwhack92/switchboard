'use strict';
// What session-cache.js writes when a transcript changes: which project path it uses, when a
// title typed in the CLI becomes the saved name, and what happens to folders with no project path.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const sessionCache = require('../session-cache');
const { listFolder, sharedScan, readShared, folderResult } = require('../folder-projects');
const { heldTimers } = require('../test-support/git-repo');

const line = (o) => JSON.stringify(o) + '\n';
const user = (cwd, extra = {}) => line({ type: 'user', cwd, message: { role: 'user', content: 'hello' }, ...extra });
const title = (customTitle) => line({ type: 'custom-title', customTitle });
/** Work that takes a while on the main thread, so that the slices of a scan end after it. */
const busy = (ms = 10) => { for (const end = performance.now() + ms; performance.now() < end;); };
const waitFor = async (done, what) => {
  for (let i = 0; i < 3000; i++) {
    if (done()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail('waited 30 s for ' + what);
};

/** session-cache.js on a temporary projects folder and a small working copy of the tables it uses. */
function boot(t, more = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-refresh-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const cache = new Map(), meta = new Map(), names = new Map(), search = new Map(), settings = new Map([['global', {}]]);
  const searchDeletes = [], nameWrites = [], statuses = [];
  let onBroadcast = () => {}, onSearchRows = () => {}, onRows = () => {};
  const start = () => sessionCache.init({
    PROJECTS_DIR: root, activeSessions: new Map(), log: { info() {}, warn() {}, error() {} },
    broadcast: (channel, text, ...rest) => { if (channel === 'status-update' && text) statuses.push(text); onBroadcast(channel, text, ...rest); },
    ...more,
    db: {
      deleteCachedFolder(folder) { for (const [id, s] of cache) if (s.folder === folder) cache.delete(id); meta.delete(folder); for (const [id, e] of search) if (e.folder === folder) search.delete(id); },
      getCachedByFolder: (folder) => [...cache.values()].filter((s) => s.folder === folder),
      getCachedSession: (id) => cache.get(id) || null,
      upsertCachedSessions(list) { onRows(list); for (const s of list) cache.set(s.sessionId, s); },
      deleteCachedSession: (id) => cache.delete(id),
      deleteSearchFolder() {}, deleteSearchSession: (id) => searchDeletes.push(id),
      upsertSearchEntries(list) { onSearchRows(); for (const e of list) search.set(e.id, e); },
      setFolderMeta: (folder, projectPath, indexMtimeMs, emptyPaths = []) => meta.set(folder, { folder, projectPath, indexMtimeMs, emptyPaths }),
      getFolderMeta: (folder) => meta.get(folder) || null,
      getAllFolderMeta: () => meta, getAllCached: () => [...cache.values()],
      getAllMeta: () => new Map([...names].map(([id, name]) => [id, { sessionId: id, name }])),
      keepSearchEntries(_type, ids) { for (const id of search.keys()) if (!ids.includes(id)) search.delete(id); },
      getSetting: (key) => settings.get(key) ?? null, setSetting: (key, value) => settings.set(key, value), getMeta: (id) => (names.has(id) ? { name: names.get(id) } : null),
      setName(id, name) { names.set(id, name); nameWrites.push(name); }, getWriteCount: () => performance.now(),
    },
  });
  start();
  let tick = 0;
  return {
    /** The next start of the app, on the same tables. */
    restart: start,
    root, cache, meta, names, search, searchDeletes, nameWrites, settings, statuses,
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
    slowSearch(fn) { onSearchRows = fn; },
    slowRows(fn) { onRows = fn; },
    wanted: () => settings.get('sessionScanWanted'),
    onBroadcast(fn) { onBroadcast = (...args) => fn(args.filter((a) => a !== undefined)); },
    onlyIfTold(fn) { onBroadcast = (channel) => { if (channel === 'projects-changed') fn(); }; },
    /** The next time the windows are told of a change. */
    announced: () => new Promise((resolve) => {
      onBroadcast = (channel) => { if (channel === 'projects-changed') resolve(); };
    }),
    /** The next time the status line says this. */
    onStatus: (what) => new Promise((resolve) => {
      const { push } = statuses;
      statuses.push = (text) => { if (what.test(text)) resolve(); return push.call(statuses, text); };
    }),
    /** To its very end: the list, what changed meanwhile, the search. */
    async fullScan() {
      const listed = this.announced();
      sessionCache.populateCacheViaWorker();
      await listed;
      this.listed(); // as the window that was told does
      await sessionCache.checkFolders();
      await waitFor(() => this.wanted() === false, 'the search entries');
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
  assert.equal(h.search.get('s1').body, '', 'the text is in the row of the session');
  assert.equal(h.cache.get('s1').textContent, 'hello\n');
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

test('a project on a share that does not answer keeps its path, and main does not look there', (t) => {
  const h = boot(t);
  const share = '\\\\server\\share\\work';
  t.mock.method(require('../folder-access'), 'mayLook', (p) => p !== share);
  const looked = t.mock.method(fs, 'existsSync');
  h.append('F', 's1', user('/from-the-transcript'));
  h.meta.set('F', { folder: 'F', projectPath: share, indexMtimeMs: 0 });
  h.refresh('F');
  assert.equal(h.cache.get('s1').projectPath, share);
  assert.equal(looked.mock.calls.some((c) => c.arguments[0] === share), false);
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
  assert.equal(h.report('s1'), 'activity');
  assert.deepEqual([h.cache.get('s1').messageCount, h.cache.get('s2').messageCount], [2, 1]);
  assert.equal(h.report('s1'), false, 'the same report again: the file has not changed');
  assert.equal(h.report('s2', 'never-there'), 'activity');
  assert.equal(h.cache.get('s2').messageCount, 2);
});

test('sessions that were only used are told by themselves, the latest of each, and not after the lists were', (t) => {
  const h = bootChecked(t);
  const told = [];
  h.onBroadcast((args) => told.push(args));
  h.append('F', 's1', h.later());
  h.report('s1');
  h.append('F', 's1', h.later({ timestamp: '2026-01-03T00:00:00Z' }));
  h.append('F', 's2', h.later());
  h.report('s1', 's2');
  sessionCache.notifyActivity();
  sessionCache.notifyActivity();
  const row = (id) => { const { sessionId, modified, messageCount } = h.cache.get(id); return { sessionId, modified, messageCount }; };
  assert.deepEqual(told, [['projects-changed', 'activity', [row('s1'), row('s2')]]]);
  assert.equal(told[0][2][0].messageCount, 3);
  h.append('F', 's1', h.later());
  h.report('s1');
  sessionCache.notifyRendererProjectsChanged('sessions');
  sessionCache.notifyActivity();
  assert.deepEqual(told.slice(1), [['projects-changed', 'sessions']]);
});

test('a title beside the activity is more than activity', (t) => {
  const h = bootChecked(t);
  h.append('F', 's1', h.later() + line({ type: 'ai-title', aiTitle: 'Harbor', sessionId: 's1' }));
  assert.equal(h.report('s1'), true);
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

/** Opening this transcript fails as it does on Windows while another program holds it. */
function lock(t, id) {
  const { openSync } = fs;
  const free = () => { fs.openSync = openSync; };
  fs.openSync = (file, ...rest) => {
    if (String(file).endsWith(id + '.jsonl')) throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
    return openSync(file, ...rest);
  };
  t.after(free);
  return free;
}

test('a transcript that was locked when it was looked at is read later, though nothing in its folder changes', (t) => {
  for (const reported of [false, true]) {
    const h = bootChecked(t);
    h.append('F', 's3', h.later());
    const free = lock(t, 's3');
    if (reported) h.report('s3'); else h.refresh('F');
    assert.equal(h.cache.has('s3'), false);
    free();
    sessionCache.reconcileCacheFromFilesystem();
    assert.equal(h.cache.has('s3'), true, reported ? 'reported by the watcher' : 'found by a look at the folder');
    assert.equal(sessionCache.reconcileCacheFromFilesystem(), false, 'and then it is known');
  }
});

test('the full scan says of a folder with a locked transcript that it is not indexed up to there', (t) => {
  const h = boot(t);
  h.append('F', 's1', user('/p'));
  h.append('F', 's2', user('/p'));
  const free = lock(t, 's2');
  const folder = listFolder(h.root, 'F');
  const shared = { projectsDir: h.root, files: folder.files.map((file) => ({ folder: 'F', file })), ...sharedScan(folder.files.length) };
  const { sessions, indexMtimeMs } = folderResult(folder, [...shared.times], [...readShared(shared)].map(([, transcript]) => transcript));
  free();
  assert.deepEqual(sessions.map((s) => s.sessionId), ['s1']);
  assert.ok(indexMtimeMs < fs.statSync(path.join(h.root, 'F', 's2.jsonl')).mtimeMs);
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
  fs.rmSync(path.join(h.root, 'F'), { recursive: true, maxRetries: 10, retryDelay: 200 });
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
  fs.rmSync(path.join(h.root, 'E'), { recursive: true, maxRetries: 10, retryDelay: 200 });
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
  assert.equal(sessionCache.refreshFolder('F', new Set(['s7'])), 'activity');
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
  const src = require('../test-support/source-cut').cut('main.js', "const projectLists = require('./project-lists').createProjectLists({", '});\n// As text: the bridge') + '});';
  const count = { scans: 0 };
  const lists = new Function('require', 'log', 'isCachePopulated', 'isSearchIndexPopulated', 'populateCacheViaWorker',
    'reconcileCacheFromFilesystem', 'projectsWatcher', 'sessionCache', 'projects', 'const isDbClosed = false;\n' + src + '\nreturn projectLists;')(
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

test('the drive goes away while a folder is being read: its sessions are not taken for deleted', (t) => {
  const h = boot(t);
  const project = path.dirname(h.root); // one that is still there
  h.append('F', 's1', user(project));
  h.append('F', 's2', user(project));
  h.refresh('F');
  const real = fs.readdirSync;
  t.after(() => fs.renameSync(h.root + '-away', h.root));
  t.mock.method(fs, 'readdirSync', (dir, ...rest) => {
    const names = real(dir, ...rest);
    if (dir === path.join(h.root, 'F') && fs.existsSync(h.root)) fs.renameSync(h.root, h.root + '-away');
    return names;
  });
  assert.equal(h.refresh('F'), false);
  assert.deepEqual([...h.cache.keys()], ['s1', 's2']);
});

test('the check in the background finds a change nobody reported and tells the windows', async (t) => {
  const h = bootChecked(t);
  h.append('G', 'new', user('/g'));   // a folder no event came for
  const told = h.announced();
  await sessionCache.reconcileInBackground();
  await told;
  assert.deepEqual(h.listed().sort(), ['/g', '/p']);
  assert.equal(h.report('s1'), false, 'the windows know: the next report says nothing new');

  h.onlyIfTold(() => assert.fail('told without a change'));
  await sessionCache.reconcileInBackground();
});

test('a recheck in the background trusts no report, and one that is asked for meanwhile comes after', async (t) => {
  const h = bootChecked(t);
  h.append('F', 's2', user('/p'));     // nobody reports this one
  h.append('F', 's1', user('/p'));
  h.report('s1');                      // and this is newer
  await sessionCache.reconcileInBackground();
  assert.equal(h.cache.get('s2')?.messageCount, 1, 'an ordinary check trusts the reports');
  const told = h.announced();
  const first = sessionCache.recheckInBackground();
  h.append('G', 'late', user('/g'));   // while the first one looks
  await Promise.all([first, sessionCache.recheckInBackground(), told]);
  assert.equal(h.cache.get('s2')?.messageCount, 2);
  assert.ok(h.cache.has('late'));
});

test('no half of a first list is shown, not while it is written and not after a quit then', async (t) => {
  const h = boot(t);
  for (let i = 0; i < 90; i++) h.append('F', 's' + i, user('/p') + title('Name ' + i));
  let first;
  const written = new Promise((resolve) => { first = resolve; });
  h.slowRows(() => { first(); busy(); });
  h.onlyIfTold(() => assert.fail('told of a list that is not there'));
  sessionCache.populateCacheViaWorker();
  await written;
  await new Promise(setImmediate);
  assert.ok(h.cache.size > 0 && h.cache.size < 90, String(h.cache.size));
  assert.equal(sessionCache.indexed(() => true), false);
  assert.equal(sessionCache.refreshFolder('F'), false, 'the scan is not over');
  sessionCache.close();
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.ok(h.cache.size < 90 && h.search.size === 0, 'nothing is written after the close');

  h.restart();
  const listed = h.announced();
  sessionCache.startIndexing({ empty: false });
  assert.equal(sessionCache.indexed(() => true), false);
  await listed;
  assert.equal(h.cache.size, 90);
  assert.equal(sessionCache.indexed(() => false), true);
});

test('the copies are told when a full scan has filled the list', async (t) => {
  let there = null;
  const h = boot(t, { onScanned: () => { there = h.cache.size; } });
  h.append('F', 'a', user('/p'));
  await h.fullScan();
  assert.equal(there, 1);
});

test('a full scan written in slices gives every session its row, its search row and its typed name', async (t) => {
  const h = boot(t);
  const ids = Array.from({ length: 23 }, (_, i) => 's' + i);
  for (const id of ids) h.append(id < 's15' ? 'F' : 'G', id, user('/p') + (id === 's7' ? title('Typed') : ''));
  h.slowSearch(busy);
  await h.fullScan();
  assert.deepEqual([...h.cache.keys()].sort(), [...ids].sort());
  assert.deepEqual([...h.search.keys()].sort(), [...ids].sort());
  assert.equal(h.names.get('s7'), 'Typed');
  assert.equal(h.search.get('s7').title, 'Typed hello');
});

test('several threads keep what reading one folder after the other keeps', async (t) => {
  const h = boot(t);
  for (let i = 0; i < 90; i++) h.append(i % 3 ? 'big' : 'F' + (i % 9), 's' + i, user(i % 3 ? '/big' : '/f' + (i % 9)) + (i % 7 ? '' : title('T' + i)));
  h.append('empty', 'seed', line({ type: 'project-seed', cwd: '/empty' }));
  fs.mkdirSync(path.join(h.root, 'memory-only'));
  const tables = () => JSON.parse(JSON.stringify([h.cache, h.meta, h.search].map((map) => [...map].sort(([a], [b]) => (a < b ? -1 : 1)))));
  sessionCache.reconcileCacheFromFilesystem();
  const before = tables();
  for (const map of [h.cache, h.meta, h.search]) map.clear();
  await h.fullScan();
  assert.equal(h.cache.size, 90);
  assert.deepEqual(tables(), before);
  assert.equal(sessionCache.reconcileCacheFromFilesystem(), false, 'and nothing is left to read');
});

test('the windows get the list before the search entries are written, and those of the newest sessions come first', async (t) => {
  const h = boot(t);
  for (let i = 0; i < 30; i++) h.append('F', 's' + i, user('/p', { timestamp: new Date(Date.UTC(2026, 0, 1 + i)).toISOString() }));
  h.slowSearch(busy);
  const listed = h.announced();
  sessionCache.populateCacheViaWorker();
  await listed;
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(h.search.size, 0, 'they wait for a window to have the list: its page would load slowly');
  assert.deepEqual([h.listed(), h.cache.size], [['/p'], 30]);
  await waitFor(() => h.wanted() === false, 'the search entries');
  assert.equal(h.search.size, 30);
  assert.deepEqual([...h.search.keys()].slice(0, 2), ['s29', 's28']);
  const said = h.statuses.slice(h.statuses.findIndex((text) => /^Preparing the search \(0\/30\)/.test(text)));
  assert.match(said.at(-1), /^Indexed 30 sessions in 1 folder$/);
});

test('rows that are on screen stay there while a full scan runs and is written, and nobody waits meanwhile', async (t) => {
  const h = bootChecked(t);
  h.search.set('gone', { id: 'gone' });
  const before = [...h.cache.keys()];
  let turns = 0;
  const look = () => {
    busy();
    assert.ok(before.every((id) => h.cache.has(id)));
    assert.equal(sessionCache.indexed(() => true), true);
    setImmediate(() => { turns++; });
  };
  h.slowRows(look);
  h.slowSearch(look);
  for (let i = 0; i < 90; i++) h.append('F', 'more' + i, user('/p'));
  await h.fullScan();
  assert.equal(h.cache.size, before.length + 90);
  assert.ok(turns > 10, `other work came ${turns} times`);
  assert.deepEqual([...h.search.keys()].sort(), [...h.cache.keys()].sort(), 'the search has them all, and forgets a session that is not there');
});

test('what a quit cuts off goes on at the next start: the scan over old rows, or only the search entries', async (t) => {
  const h = bootChecked(t);
  for (let i = 0; i < 30; i++) h.append('F', 'more' + i, user('/p'));
  const cutOff = async (what) => {
    const begun = new Promise((resolve) => what(() => { resolve(); busy(); }));
    h.onlyIfTold(() => h.listed());
    sessionCache.populateCacheViaWorker();
    await begun;
    sessionCache.close();
    await new Promise((resolve) => setTimeout(resolve, 50));
    what(() => {});
    h.restart();
  };
  await cutOff(h.slowRows);
  assert.equal(h.wanted(), true);
  assert.equal(sessionCache.indexed(() => true), true, 'old rows are shown');

  await cutOff(h.slowSearch);
  assert.equal(h.wanted(), 'search');
  assert.equal(h.cache.size, 32);
  assert.ok(h.search.size < 32);
  h.search.clear();
  assert.equal(sessionCache.indexed(() => false), true, 'the list is whole, also when no session is in the search yet');
  h.statuses.length = 0;
  sessionCache.startIndexing({ empty: false });
  h.listed();
  await waitFor(() => h.wanted() === false, 'the search entries');
  assert.equal(h.search.size, 32);
  assert.match(h.statuses[0], /^Preparing the search \(0\/32\)/);
  assert.equal(h.statuses.at(-1), 'The search is ready');
});

test('what is written on during the scan is found, also when a later change in the folder was read by it', async (t) => {
  const h = boot(t);
  for (let i = 0; i < 300; i++) h.append('F', 's' + String(i).padStart(3, '0'), user('/p').repeat(20));
  // The first files are read, the last ones are not.
  const begun = h.onStatus(/\(\d+\/300\)/).then(() => {
    h.append('F', 's000', user('/p'));
    h.append('F', 'new', user('/p'));
    h.append('F', 's299', user('/p'));
  });
  await h.fullScan();
  await begun;
  assert.deepEqual(['s000', 'new', 's299'].map((id) => h.cache.get(id)?.messageCount), [21, 1, 21]);
});

test('a check at the start is shared by all who ask meanwhile', async (t) => {
  const h = boot(t);
  h.append('F', 's1', user('/p'));
  assert.equal(sessionCache.checkedAt(), -Infinity);
  const one = sessionCache.checkFolders();
  assert.equal(sessionCache.checkFolders(), one);
  assert.equal(await one, true);
  assert.ok(sessionCache.checkedAt() > 0);
  assert.equal(await sessionCache.checkFolders(), false);
});

test('at a start the watch comes first, then the check, then the window', () => {
  const start = require('../test-support/source-cut').cut('main.js', '    log.info(`[startup] Switchboard', '    // Token store: opened 3 s later');
  const at = ['startProjectsWatcher();', 'sessionCache.startIndexing(', 'createWindow('].map((step) => start.indexOf(step));
  assert.ok(at[0] > 0 && at[0] < at[1] && at[1] < at[2], String(at));
});

test('the folders are stored in their own order, whichever a thread has read first', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-scan-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const scanWorker = path.join(dir, 'scan.js');
  fs.writeFileSync(scanWorker, `
    const { parentPort } = require('worker_threads');
    const result = (folder) => ({ folder, projectPath: '/' + folder, sessions: [], indexMtimeMs: 1, emptyPaths: [], unread: [] });
    for (const n of [2, 0, 1]) parentPort.postMessage({ type: 'folder', n, result: result('F' + n) });
    parentPort.postMessage({ ok: true });`);
  const h = boot(t, { scanWorker });
  const stored = [];
  const { set } = h.meta;
  h.meta.set = (folder, row) => { stored.push(folder); return set.call(h.meta, folder, row); };
  await h.fullScan();
  assert.deepEqual([...new Set(stored)], ['F0', 'F1', 'F2']);
});

test('a scan that hangs, dies or throws is said and made again, and the list is filled then', async (t) => {
  const broken = {
    hangs: 'setInterval(() => {}, 1000)',
    dies: 'process.exit(3)',
    'ends without a word': '',
    throws: "throw new Error('broken')",
    'says it failed': "require('worker_threads').parentPort.postMessage({ ok: false, error: 'broken' })",
  };
  t.mock.method(console, 'error', () => {});
  const awake = setInterval(() => {}, 1000); // the module's own timers do not keep the test alive
  t.after(() => clearInterval(awake));
  // Only the one that hangs runs out of time, and at once: the others may be slow to start.
  const SILENT_MS = 60_001;
  const timeIsUp = heldTimers(t, SILENT_MS);
  for (const [what, code] of Object.entries(broken)) {
    const worker = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-scan-')), 'scan.js');
    t.after(() => fs.rmSync(path.dirname(worker), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
    fs.writeFileSync(worker, code);
    const h = boot(t, { scanWorker: worker, scanSilentMs: SILENT_MS, scanAgainMs: 20 });
    h.append('F', 's1', user('/p'));
    const listed = h.announced();
    const said = h.onStatus(/could not be read .* Trying again in a minute/);
    sessionCache.populateCacheViaWorker();
    if (what === 'hangs') assert.equal(timeIsUp(), 1);
    await said;
    fs.writeFileSync(worker, `require(${JSON.stringify(path.join(__dirname, '..', 'workers', 'scan-projects.js'))})`);
    await listed;
    assert.deepEqual(h.listed(), ['/p'], what);
    assert.equal(h.statuses.filter((s) => /could not be read/.test(s)).length, 1, what);
    await sessionCache.checkFolders(); // what follows the list ends here and not in the next run
    await waitFor(() => h.wanted() === false, 'the search entries');
  }
});

test('when the first scan keeps failing, the list is whole once a session was written, and is not lost to the next scan', async (t) => {
  t.mock.method(console, 'error', () => {});
  const AGAIN_MS = 60_003;
  const minuteIsOver = heldTimers(t, AGAIN_MS);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-scan-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const worker = path.join(dir, 'scan.js');
  fs.writeFileSync(worker, 'process.exit(1)');
  const h = boot(t, { scanWorker: worker, scanAgainMs: AGAIN_MS });
  const lists = bootLists(h);
  const scans = () => h.statuses.filter((text) => /^Scanning sessions/.test(text)).length;
  const older = ['/o0', '/o1', '/o2', '/o3', '/o4'];
  for (const cwd of older) h.append(cwd.slice(1), 'in-' + cwd.slice(1), user(cwd));

  const failed = h.onStatus(/could not be read/);
  assert.deepEqual(await lists.read(), []);
  await failed;

  h.append('N', 'n0', user('/new'));
  h.refresh('N');
  let early;
  h.slowRows(() => { early ??= [minuteIsOver(), scans()]; }); // the next scan is due while the folders are being read
  assert.deepEqual((await lists.read()).sort(), ['/new', ...older]);
  assert.deepEqual([early, h.search.size], [[1, 1], 6], 'it waits for them');
  h.slowRows(() => {});
  await waitFor(() => scans() === 2, 'the scan that was due');
  assert.equal((await lists.read()).length, 6, 'the list stays while it runs');
  await waitFor(() => h.statuses.some((text) => /Trying again in 2 minutes/.test(text)), 'its end');

  for (let i = 1; i < 6; i++) {
    h.append('N', 'n' + i, user('/new'));
    h.refresh('N');
    assert.equal((await lists.read()).length, 6);
  }
  assert.equal(h.cache.size, 11);
  assert.equal(scans(), 2, 'a change begins no scan before its time');

  sessionCache.close();
  h.restart();
  const failedAgain = h.onStatus(/could not be read/);
  sessionCache.startIndexing({ empty: false });
  assert.equal((await lists.read()).length, 6, 'nor is it empty at the next start');
  await failedAgain;
  await sessionCache.checkFolders(); // the one that follows a failed scan ends here and not in the next test
});

test('a scan whose result cannot be stored is made again, each time later, and never after the close', async (t) => {
  t.mock.method(console, 'error', () => {});
  const awake = setInterval(() => {}, 1000);
  t.after(() => clearInterval(awake));
  const h = boot(t, { scanAgainMs: 20 });
  h.append('F', 's1', user('/p'));
  h.slowRows(() => { throw new Error('database or disk is full'); });
  h.onlyIfTold(() => assert.fail('told of a list that is not there'));
  const twice = h.onStatus(/projects could not be read .*disk is full\)\. Trying again in 2 minutes\./);
  sessionCache.populateCacheViaWorker();
  await twice;
  assert.equal(sessionCache.indexed(() => true), false);
  sessionCache.close();
  const { length } = h.statuses;
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(h.statuses.length, length);
});

test('search entries that cannot be written are said and written later, without another scan', async (t) => {
  const awake = setInterval(() => {}, 1000);
  t.after(() => clearInterval(awake));
  const h = boot(t, { scanAgainMs: 20 });
  for (let i = 0; i < 12; i++) h.append('F', 's' + i, user('/p'));
  let writes = 0;
  h.slowSearch(() => { if (++writes === 2) throw new Error('disk is full'); });
  const said = h.onStatus(/search could not be prepared \(disk is full\)\. Trying again in a minute\./);
  const listed = h.announced();
  sessionCache.populateCacheViaWorker();
  await listed;
  h.listed();
  await said;
  assert.equal(h.wanted(), 'search', 'a start before then goes on with it');
  await waitFor(() => h.wanted() === false, 'the search entries');
  assert.equal(h.search.size, 12);
  assert.equal(h.statuses.filter((text) => /^Scanning sessions\u2026$/.test(text)).length, 1);
});

test('a full scan that ends during the quit writes nothing, also over rows that are on screen', async (t) => {
  const h = bootChecked(t);
  h.append('F', 'late', user('/p'));
  const before = [...h.cache.keys()];
  const ended = new Promise((resolve) => { process.once('worker', (worker) => worker.once('exit', resolve)); });
  sessionCache.populateCacheViaWorker();
  sessionCache.close();
  await ended;
  await new Promise(setImmediate);
  assert.deepEqual([...h.cache.keys()], before);
  assert.equal(h.search.has('late'), false);
});
