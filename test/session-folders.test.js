'use strict';
// session-folders.js: which folders a relative reference is looked up in, and
// the two lookups it leans on in projects.js and main.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createSessionFolders } = require('../session-folders');
const { needsFolders } = require('../terminal-file-links');
const { load, cut } = require('../test-support/source-cut');

const outer = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-folders-')));
test.after(() => fs.rmSync(outer, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

function dir(...parts) {
  const full = path.join(outer, ...parts);
  fs.mkdirSync(full, { recursive: true });
  return full;
}

const projectsDir = dir('claude', 'projects');
const plansDir = dir('claude', 'plans');

function transcript(folder, id, lines) {
  const file = path.join(projectsDir, folder, `${id}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, lines.join(''));
  return file;
}

const entry = (cwd, extra = {}) => JSON.stringify({ type: 'user', ...extra, ...(cwd ? { cwd } : {}) }) + '\n';
// One line without a cwd, `bytes` long with its newline.
const filler = (bytes) => entry(null, { pad: 'x'.repeat(bytes - entry(null, { pad: '' }).length) });

function countingFs() {
  const counts = { opens: 0 };
  return { counts, fsp: { ...fs.promises, open: (...args) => { counts.opens++; return fs.promises.open(...args); } } };
}

function make(overrides = {}) {
  return createSessionFolders({
    projectsDir,
    plansDir,
    getCachedFolder: () => null,
    resolveLiveSession: (id) => ({ id, session: null }),
    ...overrides,
  });
}

const cached = (folder) => ({ getCachedFolder: () => folder });
const paths = (list) => list.map(item => item.path);

// --- latestCwd ---

test('latestCwd takes the last cwd and skips sidechain entries', async () => {
  const [a, b, c, side] = ['a', 'b', 'c', 'side'].map(name => path.join(outer, 'cwd', name));
  transcript('f1', 's1', [entry(a), entry(b), entry(c), entry(side, { isSidechain: true }), entry(null), 'not json\n']);
  assert.equal(await make(cached('f1')).latestCwd('s1'), c);
});

test('latestCwd reads further back when the tail has no cwd', async () => {
  const early = path.join(outer, 'cwd', 'early');
  transcript('f2', 's2', [entry(early), filler(150 * 1024)]);
  const { counts, fsp } = countingFs();
  assert.equal(await make({ ...cached('f2'), fsp }).latestCwd('s2'), early);
  assert.equal(counts.opens, 1);
});

test('latestCwd ignores the first, cut line of a tail', async () => {
  const real = path.join(outer, 'cwd', 'real');
  const cut = path.join(outer, 'cwd', 'cut');
  // One long line whose last bytes read as a whole entry, placed so that the
  // 64 KB tail starts exactly at it.
  const inner = entry(cut);
  const long = 'junk' + inner;
  const rest = filler(64 * 1024 - inner.length);
  transcript('f3', 's3', [entry(real), long, rest]);
  assert.equal(await make(cached('f3')).latestCwd('s3'), real);
});

test('latestCwd reads again only when the file changed', async () => {
  const [a, b] = ['one', 'two'].map(name => path.join(outer, 'cwd', name));
  const file = transcript('f4', 's4', [entry(a)]);
  const { counts, fsp } = countingFs();
  const folders = make({ ...cached('f4'), fsp });
  assert.equal(await folders.latestCwd('s4'), a);
  assert.equal(await folders.latestCwd('s4'), a);
  assert.equal(counts.opens, 1);
  fs.appendFileSync(file, entry(b));
  assert.equal(await folders.latestCwd('s4'), b);
  assert.equal(counts.opens, 2);
});

test('latestCwd follows a live session to its real id and folder', async () => {
  const where = path.join(outer, 'cwd', 'live');
  transcript('f5', 'real-id', [entry(where)]);
  const folders = make({ resolveLiveSession: () => ({ id: 'moved', session: { realSessionId: 'real-id', projectFolder: 'f5' } }) });
  assert.equal(await folders.latestCwd('old-id'), where);
});

test('latestCwd answers null for no transcript, a bad id and a cwd that is not a local folder', async () => {
  transcript('f6', 's6', [entry('relative/dir'), entry('\\\\srv\\share')]);
  const folders = make(cached('f6'));
  assert.equal(await folders.latestCwd('s6'), null);
  assert.equal(await folders.latestCwd('missing'), null);
  assert.equal(await folders.latestCwd('..\\f1\\s1'), null);
  assert.equal(await folders.latestCwd('../f1/s1'), null);
  assert.equal(await folders.latestCwd(null), null);
});

// --- forContext ---

// repo/.git (a file, as in a worktree) with a subfolder the session cd'd into.
const repo = dir('repo');
fs.writeFileSync(path.join(repo, '.git'), 'gitdir: elsewhere');
const current = dir('repo', 'pkg', 'web');
const launch = dir('launch');
const projectRoot = dir('projects', 'p1');
const attached = dir('attached');

function sessionDeps(extra = {}) {
  transcript('sf', 'sid', [entry(launch), entry(current)]);
  return {
    ...cached('sf'),
    getCachedSession: () => ({ projectPath: launch }),
    getSessionProjectId: () => 'p1',
    sessionProjectFolders: ({ projectId }) => (projectId === 'p1' ? [projectRoot, attached] : []),
    ...extra,
  };
}

test('session folders: latest cwd, launch folder, git root, project root and attached folders', async () => {
  const context = await make(sessionDeps()).forContext({ sessionId: 'sid' });
  assert.deepEqual(paths(context.bases), [current, launch, repo, projectRoot, attached]);
  assert.deepEqual(context.bases.map(base => base.label),
    ['Current folder', 'Launch folder', 'Repository root', 'Project folder', 'Attached folder']);
  assert.deepEqual(context.guesses, []);
  assert.equal(context.fromDir, undefined);
  assert.equal(context.rootDir, repo);
  assert.equal(context.mode, undefined);
});

test('a cwd hint replaces the latest cwd, and a removed one does no harm', async () => {
  const gone = path.join(repo, 'removed', 'worktree');
  const context = await make(sessionDeps()).forContext({ sessionId: 'sid', cwd: gone, mode: 'link' });
  assert.deepEqual(paths(context.bases), [gone, launch, repo, projectRoot, attached]);
  assert.equal(context.mode, 'link');
});

test('at most 8 folders, each once', async () => {
  const many = Array.from({ length: 12 }, (_, i) => path.join(outer, 'many', String(i)));
  const context = await make(sessionDeps({ sessionProjectFolders: () => [launch, ...many] })).forContext({ sessionId: 'sid' });
  assert.equal(context.bases.length, 8);
  assert.equal(new Set(paths(context.bases)).size, 8);
});

test('the project is found by cwd when the session is filed under none', async () => {
  const asked = [];
  await make(sessionDeps({ getSessionProjectId: () => null, sessionProjectFolders: (query) => { asked.push(query); return []; } }))
    .forContext({ sessionId: 'sid' });
  assert.deepEqual(asked, [{ projectId: null, cwd: current }]);
});

test('a note under projects/<folder>/memory/ belongs to that folder', async () => {
  const owner = dir('owner');
  const note = path.join(projectsDir, 'C--owner', 'memory', 'note.md');
  const folders = make({ getFolderProjectPath: (folder) => (folder === 'C--owner' ? owner : null) });
  const context = await folders.forContext({ fromFile: note, mode: 'link' });
  assert.deepEqual(paths(context.bases), [path.dirname(note), owner]);
  assert.equal(context.fromDir, path.dirname(note));
  assert.deepEqual(context.guesses, []);
  assert.equal(context.rootDir, owner);
});

test('a plan whose name is a session slug belongs to that project', async () => {
  const owner = dir('slugged');
  const folders = make({
    getProjectPathsBySlug: (slug) => (slug === 'quiet-green-crab' ? [owner] : []),
    getRecentProjectPaths: () => [launch],
  });
  const context = await folders.forContext({ fromFile: path.join(plansDir, 'quiet-green-crab.md') });
  assert.deepEqual(paths(context.bases), [plansDir, owner]);
  assert.deepEqual(context.guesses, []);
  assert.equal(context.rootDir, owner);
});

test('a plan without a known owner gets guesses and no folder beyond its own', async () => {
  const recent = Array.from({ length: 15 }, (_, i) => path.join(outer, 'recent', String(i)));
  const folders = make({ getProjectPathsBySlug: () => [], getRecentProjectPaths: () => recent });
  const context = await folders.forContext({ fromFile: path.join(plansDir, 'some-plan.md') });
  assert.deepEqual(paths(context.bases), [plansDir]);
  assert.deepEqual(paths(context.guesses), recent.slice(0, 12));
});

test('with a file and a session: the file first, then the session, and no guesses', async () => {
  const from = path.join(repo, 'docs', 'readme.md');
  dir('repo', 'docs');
  const context = await make(sessionDeps({ getRecentProjectPaths: () => [attached] })).forContext({ sessionId: 'sid', fromFile: from });
  assert.deepEqual(paths(context.bases), [path.join(repo, 'docs'), repo, current, launch, projectRoot, attached]);
  assert.deepEqual(context.guesses, []);
  assert.equal(context.fromDir, path.join(repo, 'docs'));
  assert.equal(context.rootDir, repo);
});

test('a context that is not a plain object, or a field that is not a string, is ignored', async () => {
  const folders = make(sessionDeps());
  for (const context of [undefined, null, 'sid', 7, ['sid']]) {
    assert.deepEqual((await folders.forContext(context)).bases, [], JSON.stringify(context));
  }
  const odd = await folders.forContext({ sessionId: ['sid'], fromFile: 9, cwd: { path: launch }, mode: ['link'] });
  assert.deepEqual(odd.bases, []);
  assert.equal(odd.mode, undefined);
  assert.deepEqual((await folders.forContext({ cwd: 'relative', fromFile: 'x.md' })).bases, []);
});

test('on win32, UNC, device and drive-less folders are dropped', async () => {
  const asked = [];
  const folders = make({
    platform: 'win32',
    fsp: { stat: async (file) => { asked.push(file); throw new Error('ENOENT'); } },
    getCachedSession: () => ({ projectPath: '\\\\srv\\share\\app' }),
    getSessionProjectId: () => null,
    sessionProjectFolders: () => ['\\\\?\\C:\\work', '/work/app', '//srv/x', 'C:\\work\\app'],
  });
  const context = await folders.forContext({ sessionId: 'sid', cwd: '\\\\srv\\share', fromFile: '\\\\srv\\share\\x.md' });
  assert.deepEqual(paths(context.bases), ['C:\\work\\app']);
  assert.equal(context.fromDir, undefined);
  assert.ok(asked.every(file => /^C:\\/.test(file)), asked.join());
});

test('the git root search stops after 40 levels', async () => {
  const asked = [];
  const folders = make({ fsp: { stat: async (file) => { asked.push(file); throw new Error('ENOENT'); } }, platform: 'linux' });
  await folders.forContext({ cwd: '/' + Array(60).fill('d').join('/') });
  assert.equal(asked.length, 40);
});

test('a lookup that throws does not lose the other folders', async () => {
  const folders = make(sessionDeps({
    getSessionProjectId: () => { throw new Error('db'); },
    sessionProjectFolders: () => { throw new Error('db'); },
  }));
  assert.deepEqual(paths((await folders.forContext({ sessionId: 'sid' })).bases), [current, launch, repo]);
});

// --- indexRoots ---

const home = dir('home');
const indexed = (deps, context = { sessionId: 'sid' }) =>
  make({ home, ...deps }).forContext(context).then(result => paths(result.indexRoots));

test('index roots: the repository of the current folder, the launch folder and the project folders', async () => {
  const context = await make(sessionDeps({ home })).forContext({ sessionId: 'sid' });
  assert.deepEqual(context.indexRoots, [
    { path: repo, label: 'Repository root' },
    { path: launch, label: 'Launch folder' },
    { path: projectRoot, label: 'Project folder' },
    { path: attached, label: 'Attached folder' },
  ]);
  const plain = dir('plain', 'sub');
  assert.deepEqual(await indexed({}, { cwd: plain }), [plain], 'outside a repository, the folder itself');
});

test('a root inside another is dropped, unless the outer walk would skip it', async () => {
  const inner = dir('repo', 'pkg', 'inner');
  const worktree = dir('repo', '.claude', 'worktrees', 'x');
  const modules = dir('repo', 'node_modules', 'p');
  assert.deepEqual(await indexed(sessionDeps({
    getCachedSession: () => ({ projectPath: inner }),
    sessionProjectFolders: () => [worktree, modules],
  })), [repo, worktree, modules]);
  // An outer folder found later takes the place of the ones it covers. The home
  // folder is elsewhere here, as `outer` holds the usual one.
  assert.deepEqual(await indexed(sessionDeps({
    getCachedSession: () => ({ projectPath: attached }),
    sessionProjectFolders: () => [outer],
    home: path.join(os.tmpdir(), 'sb-nobody'),
  })), [outer]);
});

test('at most 4 index roots', async () => {
  const many = Array.from({ length: 6 }, (_, i) => path.join(outer, 'idx', String(i)));
  assert.deepEqual(await indexed(sessionDeps({ sessionProjectFolders: () => many })), [repo, launch, many[0], many[1]]);
});

test('the home folder, its parent and a drive root are never indexed; the resolver still tries them', async () => {
  for (const folder of [home, path.dirname(home), path.parse(home).root]) {
    const context = await make({ home }).forContext({ cwd: folder });
    assert.deepEqual(context.indexRoots, [], folder);
    assert.deepEqual(paths(context.bases), [folder]);
  }
  assert.deepEqual(await indexed({ platform: 'win32', home: 'C:\\Users\\me', fsp: { stat: async () => { throw new Error('ENOENT'); } } },
    { cwd: 'c:\\users\\ME' }), [], 'case is ignored on win32');
});

test('a repository that is the home folder is not indexed, the folder inside it is', async () => {
  const dotfiles = dir('dothome');
  fs.writeFileSync(path.join(dotfiles, '.git'), 'gitdir: elsewhere');
  const work = dir('dothome', 'work');
  assert.deepEqual(await indexed({ home: dotfiles }, { cwd: work }), [work]);
});

test('a note or a plan indexes its project, not the store it lives in', async () => {
  const owner = dir('noted');
  fs.writeFileSync(path.join(owner, '.git'), 'gitdir: elsewhere');
  const sub = dir('noted', 'app');
  const folders = { getFolderProjectPath: () => sub };
  assert.deepEqual(await indexed(folders, { fromFile: path.join(projectsDir, 'C--noted', 'memory', 'n.md') }), [owner]);
  assert.deepEqual(await indexed({}, { fromFile: path.join(plansDir, 'nobody.md') }), []);
  assert.deepEqual(await indexed({}, { fromFile: path.join(sub, 'readme.md') }), [owner]);
});

// --- rootsFor ---

test('rootsFor lists launch folder, git root, project root and attached folders once each', async () => {
  const folders = make(sessionDeps({ sessionProjectFolders: () => [projectRoot, attached, launch] }));
  assert.deepEqual(await folders.rootsFor('sid'), [
    { path: launch, label: 'Launch folder' },
    { path: repo, label: 'Repository root' },
    { path: projectRoot, label: 'Project folder' },
    { path: attached, label: 'Attached folder' },
  ]);
  assert.deepEqual(await folders.rootsFor(undefined), []);
});

// --- the lookups beside it ---

test('projects.sessionProjectFolders answers by id or by cwd', () => {
  const projects = require('../projects');
  const root = dir('sp', 'root');
  const rows = [{ id: 'p1', root }];
  projects.init({
    db: {
      getProject: (id) => rows.find(row => row.id === id) || null,
      listProjects: () => rows,
      listProjectFolders: (id) => (id === 'p1' ? [{ path: attached }] : []),
    },
    log: {},
  });
  assert.deepEqual(projects.sessionProjectFolders({ projectId: 'p1' }), [root, attached]);
  assert.deepEqual(projects.sessionProjectFolders({ cwd: path.join(root, 'sub') }), [root, attached]);
  assert.deepEqual(projects.sessionProjectFolders({ projectId: 'gone', cwd: launch }), []);
  assert.deepEqual(projects.sessionProjectFolders({}), []);
  assert.deepEqual(projects.sessionProjectFolders(), []);
});

test('main.js wires the two channels to the session folders', async () => {
  const handlers = {};
  const calls = [];
  load(cut('main.js', '// --- IPC: terminal file links ---', '// --- IPC: project file browser + panel previews ---'), {
    file: 'main.js',
    globals: {
      createFileNameIndex: () => 'the index',
      createSessionFolders: (deps) => {
        calls.push(Object.keys(deps).sort());
        return {
          forContext: async (context) => { if (context === 'boom') throw new Error('x'); return { bases: [context] }; },
          rootsFor: async (id) => [id],
        };
      },
      ipcMain: { handle: (channel, fn) => { handlers[channel] = fn; } },
      log: { warn() {} },
      resolveFileReferences: async (references, options) => ({ references, options }),
      needsFolders,
      projects: { sessionProjectFolders() {} },
      PROJECTS_DIR: projectsDir, PLANS_DIR: plansDir,
      getCachedFolder() {}, getCachedSession() {}, getMeta() {}, getFolderMeta() {}, getAllCached: () => [],
      getProjectPathsBySlug() {}, resolveLiveSession() {},
    },
  });
  assert.deepEqual(calls[0], ['getCachedFolder', 'getCachedSession', 'getFolderProjectPath', 'getProjectPathsBySlug',
    'getRecentProjectPaths', 'getSessionProjectId', 'plansDir', 'projectsDir', 'resolveLiveSession', 'sessionProjectFolders']);
  // Objects made inside the vm have its prototypes; compare them by value.
  const resolve = async (...args) => JSON.parse(JSON.stringify(await handlers['resolve-terminal-files'](null, ...args)));
  assert.deepEqual(await resolve(['a'], 'ctx'), { references: ['a'], options: { bases: ['ctx'], names: 'the index' } });
  assert.deepEqual(await resolve(['a'], 'boom'), { references: ['a'], options: { names: 'the index' } });
  const absolute = path.join(outer, 'a.js');
  assert.deepEqual(await resolve([absolute], 'ctx'), { references: [absolute], options: { names: 'the index' } },
    'an absolute path does not wait for the folders');
  assert.deepEqual(await handlers['session-file-roots'](null, 'sid'), ['sid']);
});

test('the recent project folders are the newest sessions first, each folder once', () => {
  const block = cut('main.js', 'function recentProjectPaths()', 'const sessionFolders = createSessionFolders(');
  const rows = [
    { projectPath: '/old', modified: '2026-01-01' }, { projectPath: '/new', modified: '2026-03-01' },
    { projectPath: '/old', modified: '2026-04-01' }, { projectPath: null, modified: '2026-05-01' },
  ];
  const context = load(block, { file: 'main.js', globals: { getAllCached: () => rows } });
  assert.deepEqual([...require('vm').runInContext('recentProjectPaths()', context)], ['/old', '/new']);
});

test('preload passes the context and asks for the roots', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8');
  assert.ok(source.includes("resolveTerminalFiles: (references, context) => ipcRenderer.invoke('resolve-terminal-files', references, context),"));
  assert.ok(source.includes("getSessionFileRoots: (sessionId) => ipcRenderer.invoke('session-file-roots', sessionId),"));
});

test('db.getProjectPathsBySlug reads the distinct project paths of one slug', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'db.js'), 'utf8');
  assert.ok(source.includes("db.prepare('SELECT DISTINCT projectPath FROM session_cache WHERE slug = ?')"));
  assert.match(source, /getCachedSession, getProjectPathsBySlug,/);
});

// --- a disk that does not answer ---

test('a folder on a drive that does not answer holds nothing up, and is asked once', async () => {
  const dead = path.join(outer, 'dead', 'drive');
  const alive = dir('alive');
  let hung = 0;
  const fsp = { ...fs.promises, stat: (file) => {
    if (!file.startsWith(dead)) return fs.promises.stat(file);
    hung++;
    return new Promise(() => {});
  } };
  const folders = make({ fsp, deadlineMs: 60, getCachedSession: () => ({ projectPath: dead }),
    sessionProjectFolders: () => [alive] });
  const started = Date.now();
  const answer = await folders.forContext({ sessionId: 's-dead' });
  assert.deepEqual(paths(answer.bases), [dead, alive], 'what is known without the disk is still used');
  assert.equal(answer.incomplete, true);
  assert.deepEqual(paths(await folders.rootsFor('s-dead')), [dead, alive]);
  await folders.forContext({ sessionId: 's-dead' });
  assert.ok(Date.now() - started < 5000);
  assert.equal(hung, 1, 'a second lookup waits for the first one instead of blocking another thread');
});

test('a transcript that does not answer is given up on; folders found in time are complete', async () => {
  const root = dir('complete');
  const fsp = { ...fs.promises, open: () => new Promise(() => {}) };
  transcript('f-hang', 's-hang', [entry(root)]);
  const base = { getCachedFolder: () => 'f-hang', getCachedSession: () => ({ projectPath: root }), deadlineMs: 60 };
  const stuck = await make({ ...base, fsp }).forContext({ sessionId: 's-hang' });
  assert.deepEqual(paths(stuck.bases), [root]);
  assert.equal(stuck.incomplete, true);
  assert.equal('incomplete' in await make({ ...base, deadlineMs: 5000 }).forContext({ sessionId: 's-hang' }), false);
});

// --- The other worktrees of the repository ---

test('the other worktrees come from the files git keeps, the last used first', async () => {
  const main = dir('trees', 'main');
  const add = (name, folder, minutesAgo) => {
    const own = dir('trees', 'main', '.git', 'worktrees', name);
    const at = dir(...folder);
    fs.writeFileSync(path.join(at, '.git'), `gitdir: ${own}\n`);
    fs.writeFileSync(path.join(own, 'gitdir'), `${path.join(at, '.git')}\n`);
    fs.writeFileSync(path.join(own, 'index'), '');
    const when = new Date(Date.now() - minutesAgo * 60000);
    fs.utimesSync(path.join(own, 'index'), when, when);
    return at;
  };
  const old = add('old', ['trees', 'old'], 60);
  const side = add('side', ['trees', 'main', '.claude', 'worktrees', 'side'], 1);
  dir('trees', 'main', '.git', 'worktrees', 'broken');
  const from = (cwd) => make().forContext({ cwd }).then(({ worktrees }) => worktrees);
  assert.deepEqual(await from(main), [{ path: side, label: 'Worktree side' }, { path: old, label: 'Worktree old' }]);
  assert.deepEqual(await from(side), [{ path: main, label: 'Main worktree' }, { path: old, label: 'Worktree old' }]);
  assert.equal(await from(dir('trees', 'no-repository')), undefined);
});

test('on win32 a worktree whose repository is not on this computer has no others, and that place is not asked', async () => {
  const asked = [];
  const answer = (file, value) => { asked.push(file); return value(file); };
  const from = (link) => make({
    platform: 'win32',
    fsp: {
      stat: async file => answer(file, () => { if (file !== 'C:\\work\\app\\.git') throw new Error('ENOENT'); return { isFile: () => true, mtimeMs: 0 }; }),
      readFile: async file => answer(file, () => (file === 'C:\\work\\app\\.git' ? `gitdir: ${link}\n` : 'D:/side/.git\n')),
      readdir: async file => answer(file, () => ['side']),
    },
  }).forContext({ cwd: 'C:\\work\\app' }).then(({ worktrees }) => worktrees);
  assert.deepEqual(paths(await from('C:/work/main/.git/worktrees/app')), ['C:\\work\\main', 'D:\\side']);
  for (const link of ['//srv/share/.git/worktrees/app', '\\\\srv\\share\\.git\\worktrees\\app']) assert.equal(await from(link), undefined, link);
  assert.ok(asked.every(file => /^[CD]:\\/.test(file)), asked.join());
});
