'use strict';

// A folder that was moved (folder-moved.js): what goes along in the real database,
// which runs in Electron's Node (test-support/thread-host.js), what is refused, and
// the button for it (public/folder-moved.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createThreadHost } = require('../test-support/thread-host');
const { cut, load } = require('../test-support/source-cut');
const { mover, registerFolderMoved } = require('../folder-moved');

const APP_DIR = path.join(__dirname, '..');
const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
const host = createThreadHost({ execPath: require('electron'), cwd: APP_DIR, env });

test('a path moves with its folder, a neighbour with a longer name does not', () => {
  const posix = mover('/w/old', '/w/new', 'linux');
  assert.deepEqual(['/w/old', '/w/old/', '/w/old/a/b', '/w/older', '/w', '/W/old', '', null].map(posix), ['/w/new', '/w/new', '/w/new/a/b', null, null, null, null, null]);
  const win = mover('C:\\Work\\Old\\', 'D:\\New', 'win32');
  assert.deepEqual(['c:/work/old', 'C:\\work\\OLD\\Sub', 'C:\\Work\\Older'].map(win), ['D:\\New', 'D:\\New\\Sub', null]);
});

const SEED = `
  const at = '2026-01-01T00:00:00.000Z';
  const project = (id, root) => db.insertProject({ id, name: id, slug: id, root, created: at, modified: at });
  project('inner', '/w/old/inner'); project('p', '/w/old'); project('other', '/w/else');
  db.updateProject('p', { defaultCwd: '/w/old/app' });
  db.insertTrack({ id: 't', projectId: 'p', name: 't', cwd: '/w/old/app', created: at });
  db.upsertProjectFolder({ projectId: 'other', path: '/w/old/app', mode: 'in-place' });
  db.upsertProjectFolder({ projectId: 'p', path: '/w/old/a' }); db.upsertProjectFolder({ projectId: 'p', path: '/w/new/a' });
  const file = '/w/old/.claude/commands/schedule-x.md';
  const task = { name: 's', prompt: 'Run the scheduled task defined in ' + file + '. Read it.', every: 'daily', created: at };
  db.importLegacySchedule({ id: 's', ...task, cwd: '/w/old', sourceFile: file, sessionConfig: { claude: { addDirs: '/w/old/lib, /w/x' } } });
  db.insertSchedule({ id: 'far', ...task, prompt: 'x', cwd: '/w/older' });
  db.putSavedPrompts([{ id: 'q', projectPath: '/w/old', name: 'n', text: 't', sortOrder: 0, created: at, modified: at }]);
  db.upsertCachedSessions(['a:/w/old', 'b:/w/old/inner/x', 'c:/w/old', 'd:/w/far'].map((s) => s.split(':')).map(([sessionId, projectPath]) => ({ sessionId, folder: 'f', projectPath })));
  db.setSessionAssignment('c', 'other', null);
  db.setSetting('project:/w/old', { chrome: true, addDirs: '/w/old/lib' }); db.setSetting('project:/w/new', { chrome: false }); db.setSetting('project:/w/older', { chrome: true });
  db.setSetting('global', { hiddenProjects: ['/w/old/sub', '/z'], projectBaseDir: '/w/old', look: 'dark' });
  db.setSetting('sidebarProjectOrder', { v: 1, order: ['/z', '/w/old', '/w/new', '/w/older'] });
  db.setSetting('taskTrust', { '/w/old': { build: 'x' } });
`;
const ALL = `(() => {
  const projects = Object.fromEntries(db.listProjects().map((p) => [p.id, [p.root, p.defaultCwd]]));
  return { projects, track: db.getTrack('t').cwd, folders: db.listAllProjectFolders().map((f) => f.projectId + ' ' + f.path).sort(),
    schedule: (({ cwd, prompt, sourceFile, sessionConfig }) => ({ cwd, prompt, sourceFile, sessionConfig }))(db.getSchedule('s')), far: db.getSchedule('far').cwd,
    imports: db.getImportedScheduleFiles().sort(), prompt: db.listSavedPrompts()[0].projectPath,
    sessions: Object.fromEntries(db.getAllCached().map((s) => [s.sessionId, [s.projectPath, db.getMeta(s.sessionId)?.projectId || null]])),
    settings: ['project:/w/old', 'project:/w/new', 'project:/w/older', 'global', 'sidebarProjectOrder', 'taskTrust'].map((key) => db.getSetting(key)) };
})()`;

async function inDb(body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-moved-'));
  try {
    const r = await host.run({ env: { ...env, SWITCHBOARD_DATA_DIR: dir }, code: `
      const db = require(${JSON.stringify(path.join(APP_DIR, 'db.js'))});
      const dir = ${JSON.stringify(dir)};
      ${SEED}
      const out = (() => { ${body} })();
      process.stdout.write('OUT' + JSON.stringify(out) + '\\n');
      db.closeDb();` });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(/^OUT(.*)$/m.exec(r.stdout)[1]);
  } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
}

test('everything that is kept by path goes along, and the sessions stay', { skip: process.platform === 'win32' && 'the paths are those of Linux' }, async () => {
  const { counted, same, moved, after } = await inDb(`
    const before = ${ALL};
    const counted = db.moveFolderData('/w/old', '/w/new', { countOnly: true });
    const same = JSON.stringify(before) === JSON.stringify(${ALL});
    return { counted, same, moved: db.moveFolderData('/w/old', '/w/new'), after: ${ALL} };`);
  assert.equal(same, true, 'counting writes nothing');
  assert.deepEqual(counted, { settings: 1, schedules: 1, prompts: 1, projects: 2, sessions: 2 });
  assert.deepEqual(moved, counted);
  const file = '/w/new/.claude/commands/schedule-x.md';
  assert.deepEqual(after, {
    projects: { inner: ['/w/new/inner', null], p: ['/w/new', '/w/new/app'], other: ['/w/else', null] },
    track: '/w/new/app', folders: ['other /w/new/app', 'p /w/new/a'],
    schedule: { cwd: '/w/new', prompt: `Run the scheduled task defined in ${file}. Read it.`, sourceFile: file, sessionConfig: { claude: { addDirs: '/w/new/lib, /w/x'.replace(', ', ', ') } } },
    far: '/w/older', imports: [file, '/w/old/.claude/commands/schedule-x.md'], prompt: '/w/new',
    sessions: { a: ['/w/old', 'p'], b: ['/w/old/inner/x', 'inner'], c: ['/w/old', 'other'], d: ['/w/far', null] },
    settings: [null, { chrome: false, addDirs: '/w/new/lib' }, { chrome: true },
      { hiddenProjects: ['/w/old/sub', '/w/new/sub', '/z'], projectBaseDir: '/w/new', look: 'dark' },
      { v: 1, order: ['/z', '/w/new', '/w/old', '/w/older'] }, { '/w/old': { build: 'x' } }],
  });
});

test('a session of which only the copy is left stays in its project, like the others that ran in the folder', async () => {
  const filed = await inDb(`
    const keep = (sessionId, projectPath) => db.putKept({ sessionId, folder: 'f', row: JSON.stringify({ sessionId, projectPath }), stamp: '', bytes: 1, copiedAt: 1 });
    keep('k1', '/w/old/app'); keep('k2', '/w/far'); keep('k3', '/w/old'); keep('a', '/w/old');
    db.setSessionAssignment('k3', 'other', null);
    const { sessions } = db.moveFolderData('/w/old', '/w/new');
    return [sessions, ...['k1', 'k2', 'k3', 'a'].map((id) => db.getMeta(id)?.projectId || null)];`);
  assert.deepEqual(filed, [3, 'p', null, 'other', 'p']);
});

test('what the new folder says of permissions stays: the two settings for it are one choice', { skip: process.platform === 'win32' && 'the paths are those of Linux' }, async () => {
  const kept = await inDb(`
    const move = (old, now) => {
      db.setSetting('project:/w/old', old); db.setSetting('project:/w/new', now);
      db.moveFolderData('/w/old', '/w/new');
      return db.getSetting('project:/w/new');
    };
    return [move({ dangerouslySkipPermissions: true, permissionMode: null, chrome: true }, { permissionMode: 'plan' }),
      move({ permissionMode: 'bypassPermissions' }, { dangerouslySkipPermissions: false }),
      move({ dangerouslySkipPermissions: true, permissionMode: null }, { chrome: false })];`);
  assert.deepEqual(kept, [{ permissionMode: 'plan', chrome: true }, { dangerouslySkipPermissions: false },
    { dangerouslySkipPermissions: true, permissionMode: null, chrome: false }]);
});

test('a folder of a group stays in it under its new path, with the old one beside it for its sessions', async () => {
  const { counted, groups } = await inDb(`
    const group = (id, folders) => ({ id, name: id, folders, folded: id === 'a' });
    db.setSetting('folderGroups', { v: 1, groups: [group('a', ['/z', '/w/old', '/w/old/sub']), group('b', ['/w/new', '/w/older']), group('c', ['/w/new/sub'])] });
    const before = JSON.stringify(db.getSetting('folderGroups'));
    db.moveFolderData('/w/old', '/w/new', { countOnly: true });
    const counted = JSON.stringify(db.getSetting('folderGroups')) === before;
    db.moveFolderData('/w/old', '/w/new');
    return { counted, groups: db.getSetting('folderGroups').groups };`);
  assert.equal(counted, true, 'counting writes nothing');
  assert.deepEqual(groups, [
    { id: 'a', name: 'a', folders: ['/z', '/w/new', '/w/old', '/w/new/sub', '/w/old/sub'], folded: true },
    { id: 'b', name: 'b', folders: ['/w/older'], folded: false }]);
});

test('the color of a folder goes along, and one that the new folder has stays', async () => {
  const colors = await inDb(`
    db.setSetting('folderColors', [{ folder: '/w/old', color: 'red' }, { folder: '/w/old/a', color: 'blue' }, { folder: '/w/new/a', color: 'gray' }, { folder: '/w/older', color: 'green' }]);
    db.moveFolderData('/w/old', '/w/new', false);
    return db.getSetting('folderColors').map((one) => one.folder + ' ' + one.color);`);
  assert.deepEqual(colors, ['/w/old red', '/w/old/a blue', '/w/new/a gray', '/w/older green', '/w/new red']);
});

test('a folder with a star keeps it under its new path, with the old one beside it for its sessions', async () => {
  const [stars, none] = await inDb(`
    db.moveFolderData('/w/old', '/w/new');
    const none = db.getSetting('starredProjects');
    db.setSetting('starredProjects', ['/w/older', '/w/old', '/w/new/inner', '/w/old/inner']);
    db.moveFolderData('/w/old', '/w/new');
    return [db.getSetting('starredProjects'), none];`);
  assert.deepEqual(stars, ['/w/older', '/w/new', '/w/old', '/w/new/inner', '/w/old/inner']);
  assert.equal(none, null, 'without a star nothing is written');
});

test('when one part cannot be written, nothing is', { skip: process.platform === 'win32' && 'the paths are those of Linux' }, async () => {
  const { error, same } = await inDb(`
    const Database = require('better-sqlite3');
    const other = new Database(require('path').join(dir, 'switchboard.db'));
    other.exec("CREATE TRIGGER stop BEFORE UPDATE ON settings BEGIN SELECT RAISE(ABORT, 'stopped here'); END; CREATE TRIGGER stop2 BEFORE INSERT ON settings BEGIN SELECT RAISE(ABORT, 'stopped here'); END"); other.close();
    const before = JSON.stringify(${ALL});
    let error = null;
    try { db.moveFolderData('/w/old', '/w/new'); } catch (err) { error = err.message; }
    return { error, same: before === JSON.stringify(${ALL}) };`);
  assert.deepEqual([error, same], ['stopped here', true]);
});

test('refused: a folder that is back, a file, a relative path, a drive that is not there, the folder of another project', async (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-moved-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const gone = path.join(dir, 'gone'), here = path.join(dir, 'here'), file = path.join(dir, 'file');
  fs.mkdirSync(here);
  fs.writeFileSync(file, '');
  const calls = [];
  const handlers = {};
  let projects = [], fails = false;
  registerFolderMoved({
    ipcMain: { handle: (name, run) => { handlers[name] = run; } }, log: { info() {}, error() {} }, listProjects: () => projects,
    moveFolderData: (from, to, { countOnly }) => { calls.push([from, to, countOnly]); return { settings: 0 }; }, done: async () => { calls.push('done'); if (fails) throw new Error('a watcher'); },
  });
  const ask = async (from, to) => (await handlers['folder-moved'](null, from, to)).error;
  assert.match(await ask(here, dir), /is there again/);
  assert.match(await ask(gone, file), /no folder/);
  assert.match(await ask(gone, null), /full path/);
  assert.match(await ask('gone', here), /full path/);
  assert.match(await ask(gone, path.parse(dir).root), /whole drive/);
  projects = [{ name: 'Boats', root: here }, { name: 'Old', root: gone }];
  assert.match(await ask(gone, here), /project Boats already/);
  projects = [{ name: 'Boats', root: path.join(here, 'app') }, { name: 'Old', root: path.join(gone, 'app') }];
  assert.match(await ask(gone, here), /project Boats already/, 'one below it');
  assert.deepEqual(calls, []);
  projects = [];
  assert.equal((await handlers['count-folder-moved'](null, gone, here)).ok, true);
  assert.equal((await handlers['folder-moved'](null, gone, here)).to, here);
  assert.deepEqual(calls, [[gone, here, true], [gone, here, false], 'done']);
  fails = true;
  assert.equal((await handlers['folder-moved'](null, gone, here)).ok, true, 'it has moved, whatever fails after that');
});

test('the button: for a folder that is gone, not for a worktree that was removed', async () => {
  global.WORKTREE_PATH = require('../public/worktree-groups').WORKTREE_PATH;
  global.window = { api: { folderExists: async (p) => p === '/w/there' } };
  const { offer, goneFolder, countText } = require('../public/folder-moved');
  global.window.FolderMoved = null;
  const labels = async (reason) => { const got = []; await offer(reason, (_c, label) => got.push(label)); return got; };
  assert.deepEqual(await labels('This folder no longer exists: /w/old'), ['Choose the folder…']);
  assert.deepEqual(await labels('This folder no longer exists: /w/there/.claude/worktrees/fix'), []);
  assert.deepEqual(await labels('The terminal could not be started: no'), []);
  assert.equal(await goneFolder('/w/old/.claude/worktrees/fix'), '/w/old', 'its project was moved');
  assert.equal(countText({ settings: 1, schedules: 2, prompts: 0, projects: 1, sessions: 1 }),
    'This goes along: its place in the list, its settings, 2 scheduled tasks and the folder of 1 project. The tasks that are on run in the new folder from now on. 1 session of the project stays in it.');
  delete global.window;
});

test('what is told after the move can fail: the folder was changed all the same', async (t) => {
  const here = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-moved-')));
  t.after(() => fs.rmSync(here, { recursive: true, force: true }));
  const handlers = {}, errors = [];
  registerFolderMoved({
    ipcMain: { handle: (name, run) => { handlers[name] = run; } }, log: { info() {}, error: (...args) => errors.push(args) }, listProjects: () => [],
    moveFolderData: () => ({ settings: 1 }), done: async () => { throw new Error('a window is gone'); },
  });
  assert.deepEqual(await handlers['folder-moved'](null, path.join(here, 'gone'), here), { ok: true, to: here, count: { settings: 1 } });
  assert.equal(errors.length, 1);
});

test('after a move every window hears of the saved prompts, the stars and the groups too', async () => {
  const sent = [];
  let wired = null;
  load(cut('main.js', "require('./folder-moved').registerFolderMoved({", '// Asked before a session is started there'), { file: 'main.js', globals: {
    require: (name) => (name === './folder-moved' ? { registerFolderMoved: (deps) => { wired = deps; } } : {}),
    ipcMain: {}, log: {}, projects: { refreshPlanWatchers() {}, syncAllProjectBriefs: async () => {} }, projectOrder: { get: () => ['/w/new'] },
    folderGroups: { get: () => ['groups'] }, projectStars: { get: () => ['/w/new'] }, folderColors: { get: () => ['colors'] }, registry: { broadcast: (...args) => sent.push(args) }, notifyRendererProjectsChanged: () => sent.push(['projects']),
  } });
  await wired.done('/w/old', '/w/new');
  assert.deepEqual(sent, [['project-order', ['/w/new']], ['saved-prompts-changed'], ['start-sets-changed'], ['project-stars', ['/w/new']], ['folder-colors', ['colors']], ['folder-groups', ['groups']], ['projects']]);
});

test('the question says that the sessions still need the old folder, and that there is no way back', () => {
  const { questionText } = require('../public/folder-moved');
  const text = questionText('/w/old "one"', '/w/new \u{1F6A2}', { settings: 0, schedules: 0, prompts: 0, projects: 0, sessions: 0 });
  assert.ok(text.startsWith('/w/old "one"\nis now\n/w/new \u{1F6A2}\n\nThis goes along: its place in the list. Switchboard cannot take this back.\n\n'), text);
  assert.match(text, /stay listed under it, and open only when there is a folder there\./);
});
