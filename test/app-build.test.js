'use strict';
// app-build.js: the title that says which Switchboard this is, and the notice that
// the program on disk is another one by now. Real files in a temporary folder, a
// stand-in for Electron's app and for the windows.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { createAppBuild, readCommit, installedProgram } = require('../app-build');

/** fs.promises that knows how many of its calls are under way. */
let underWay = 0;
const countedFs = new Proxy(fs.promises, { get: (real, name) => (typeof real[name] !== 'function' ? real[name] : async (...args) => {
  underWay++;
  try { return await real[name](...args); } finally { underWay--; }
}) });
/** Until the app asks the disk for nothing more: it has no other reason to wait. */
const settle = async () => { for (let calm = 0; calm < 5; calm = underWay ? 0 : calm + 1) await new Promise((resolve) => setImmediate(resolve)); };
const ID = '0123456789abcdef0123456789abcdef01234567';
const OLD = new Date(Date.now() - 3600000);

function folder(t) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'app-build-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return dir;
}

function put(root, files) {
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
    fs.utimesSync(path.join(root, name), OLD, OLD);
  }
}

/** A copy of the app in root: from source, or installed there. */
function boot(root, { packaged = false, settings = {}, updater = null, env = {}, running = 0, exe = path.join(root, 'switchboard'), dataDir = null } = {}) {
  const app = Object.assign(new EventEmitter(), {
    isPackaged: packaged, getVersion: () => '1.2.3', getPath: () => exe, getAppPath: () => path.join(root, 'app.asar'),
    setAboutPanelOptions: (options) => { h.about = options; },
    quit: () => { h.did.push('quit'); if (!h.kept) app.emit('will-quit'); },
    relaunch: (options) => h.did.push(['relaunch', options]),
  });
  // The files of these tests are new: the clock is an hour ahead, so that nobody is still writing them.
  const h = { app, did: [], settings, kept: false, clock: Date.now() + 3600000, windows: new Map() };
  h.build = createAppBuild({
    app, log: { info() {}, warn: (...args) => h.did.push(args.join(' ')) }, root, updater, env, args: ['x', '--a'], platform: 'linux',
    now: () => h.clock, getSetting: (key) => settings[key] ?? null, setSetting: (key, value) => { settings[key] = value; h.did.push('saved'); },
    loaded: () => [path.join(root, 'db.js'), path.join(root, 'node_modules', 'ws', 'index.js'), '/elsewhere/x.js'],
    running: () => running, windowOf: (id) => h.windows.get(id) || null, fs: countedFs, statProgram: countedFs.stat,
    dataDir, installsUpdates: () => settings.on,
  });
  h.window = (id) => {
    const win = Object.assign(new EventEmitter(), {
      id, title: 'Switchboard', isDestroyed: () => false, setTitle: (text) => { win.title = text; }, webContents: { send: (what) => h.did.push(`${what} ${id}`) },
    });
    h.windows.set(id, win);
    app.emit('browser-window-created', {}, win);
    win.emit('page-title-updated', { preventDefault() {} }, 'Switchboard');
    return win;
  };
  h.focus = async (id) => { app.emit('browser-window-focus', {}, h.windows.get(id)); await settle(); };
  h.start = async (options) => { await h.build.start(options); await settle(); h.did.length = 0; };
  return h;
}

const source = (t) => {
  const root = path.join(folder(t), 'board');
  put(root, { 'main.js': 'main', 'preload.js': 'preload', 'package.json': '{}', 'db.js': 'db', 'node_modules/ws/index.js': 'ws', '.git/HEAD': `${ID}\n` });
  return root;
};
const installed = (t) => {
  const root = path.join(folder(t), 'Switchboard');
  put(root, { switchboard: 'exe', 'app.asar': 'asar' });
  return root;
};

test('app-build: the commit is read from a branch, a packed branch, a worktree and a bare commit', async (t) => {
  const dir = folder(t);
  put(dir, {
    'a/.git/HEAD': 'ref: refs/heads/one/two\n', 'a/.git/refs/heads/one/two': `${ID}\n`,
    'b/.git/HEAD': 'ref: refs/heads/main\n', 'b/.git/packed-refs': `# pack-refs\nffff${ID.slice(4)} refs/heads/other-main\n${ID} refs/heads/main\n`,
    'c/.git': 'gitdir: ../b/.git/worktrees/c\n', 'b/.git/worktrees/c/HEAD': 'ref: refs/heads/main\n', 'b/.git/worktrees/c/commondir': '../..\n',
    'd/.git/HEAD': `${ID}\n`, 'e/.git/HEAD': 'nonsense', 'f/x': '',
  });
  for (const [name, commit] of [['a', '0123456'], ['b', '0123456'], ['c', '0123456'], ['d', '0123456'], ['e', ''], ['f', '']]) {
    assert.equal(await readCommit(path.join(dir, name)), commit, name);
  }
});

test('app-build: one installed copy is just Switchboard, a copy from source says so', async (t) => {
  const one = boot(installed(t), { packaged: true });
  const win = one.window(1);
  await one.start();
  assert.equal(win.title, 'Switchboard');

  const root = source(t);
  const two = boot(root);
  const before = two.window(1);
  await two.start();
  assert.equal(before.title, 'Switchboard \u2013 source in board, 0123456');
  assert.equal(two.window(2).title, before.title);
  assert.equal(two.about.applicationVersion, `1.2.3\nRuns from source in ${root}, commit 0123456.`);
});

test('app-build: the session a window shows stands before the name, also when the name comes later', async (t) => {
  const h = boot(source(t));
  const win = h.window(1);
  win.emit('page-title-updated', { preventDefault() {} }, 'Mend the gate \u2013 Switchboard');
  await h.start();
  assert.equal(win.title, 'Mend the gate \u2013 Switchboard \u2013 source in board, 0123456');
});

test('app-build: a second copy with a data folder of its own is Switchboard (2)', async (t) => {
  const usual = path.join(os.homedir(), '.switchboard');
  for (const [dir, name] of [['/tmp/own data', 'Switchboard (2)'], [usual, 'Switchboard'], [undefined, 'Switchboard']]) {
    const h = boot(installed(t), { packaged: true, env: dir ? { SWITCHBOARD_DATA_DIR: dir } : {} });
    const win = h.window(1);
    await h.start();
    assert.equal(win.title, name);
    win.emit('page-title-updated', { preventDefault() {} }, 'Harbor \u2013 Switchboard');
    assert.equal(win.title, `Harbor \u2013 ${name}`);
  }
  const fromSource = boot(source(t), { env: { SWITCHBOARD_DATA_DIR: '/tmp/own' } });
  const win = fromSource.window(1);
  await fromSource.start();
  assert.equal(win.title, 'Switchboard (2) \u2013 source in board, 0123456');
  assert.match(fromSource.build.state(1).where, /It has data of its own\. While both run, only one of them starts scheduled tasks/);
});

test('app-build: the drag ghost keeps its title', (t) => {
  const h = boot(source(t));
  const ghost = Object.assign(new EventEmitter(), { setTitle: () => assert.fail('renamed') });
  h.app.emit('browser-window-created', {}, ghost);
  ghost.emit('page-title-updated', { preventDefault: () => assert.fail('held back') }, 'Switchboard drag');
});

test('app-build: an installed copy says which it is while another one is there', async (t) => {
  const [a, b] = [installed(t), installed(t)];
  const settings = {};
  await boot(a, { packaged: true, settings }).start();
  const h = boot(b, { packaged: true, settings });
  const win = h.window(1);
  await h.start();
  assert.equal(win.title, `Switchboard \u2013 1.2.3 in ${b}`);
  assert.match(h.build.state(1).where, /^Installed in .*\. Another copy is on this computer\.$/);

  // The same ones again: nothing is written.
  const again = boot(b, { packaged: true, settings });
  await again.build.start();
  assert.ok(!again.did.includes('saved'));

  fs.rmSync(a, { recursive: true, maxRetries: 10, retryDelay: 200 });
  const alone = boot(b, { packaged: true, settings });
  const last = alone.window(1);
  await alone.start();
  assert.equal(last.title, 'Switchboard');
  assert.deepEqual(settings.programCopies, [path.join(b, 'switchboard')]);
});

test('app-build: an AppImage is the file, not the place its content is shown at', () => {
  const env = { APPIMAGE: '/apps/S.AppImage', APPDIR: '/tmp/.mount_S' };
  assert.equal(installedProgram({ exe: path.join('/tmp/.mount_S', 'switchboard'), env }), '/apps/S.AppImage');
  // Another app, started from a terminal in the AppImage.
  assert.equal(installedProgram({ exe: '/opt/Switchboard/switchboard', env }), '/opt/Switchboard/switchboard');
});

test('app-build: a changed program is told to one window, once, when it comes to the front', async (t) => {
  const root = installed(t);
  const h = boot(root, { packaged: true, running: 2 });
  h.window(1);
  h.window(2);
  await h.start();
  await h.focus(1);
  assert.deepEqual(h.did, []);

  fs.writeFileSync(path.join(root, 'app.asar'), 'another asar');
  await h.focus(1);
  assert.deepEqual(h.did, [], 'looked at less than a minute ago');
  h.clock += 61000;
  await h.focus(2);
  assert.deepEqual(h.did, ['program-changed 2']);
  assert.equal(h.build.state(1).notice, false);
  assert.deepEqual([h.build.state(2).notice, h.build.state(2).changed, h.build.state(2).running], [true, true, 2]);
  h.clock += 61000;
  await h.focus(1);
  assert.equal(h.did.length, 1);

  // That window is closed without an answer: the next one tells it.
  h.windows.delete(2);
  h.clock += 61000;
  await h.focus(1);
  assert.deepEqual(h.did, ['program-changed 2', 'program-changed 1']);
  h.build.later();
  h.windows.delete(1);
  h.window(3);
  h.clock += 61000;
  await h.focus(3);
  assert.equal(h.did.length, 2);
  assert.deepEqual([h.build.state(3).notice, h.build.state(3).changed], [false, true]);
});

test('app-build: a file that is still being written, or is gone for the moment, is looked at again', async (t) => {
  const root = installed(t);
  const h = boot(root, { packaged: true });
  h.window(1);
  await h.start();
  const file = path.join(root, 'app.asar');
  fs.rmSync(file);
  await h.focus(1);
  fs.writeFileSync(file, 'half');
  const later = h.clock;
  h.clock = Date.now();
  await h.focus(1);
  assert.deepEqual(h.did, []);
  h.clock = later;
  await h.focus(1);
  assert.deepEqual(h.did, ['program-changed 1']);
});

test('app-build: from source only another text counts, and only of the files the app has loaded', async (t) => {
  const root = source(t);
  const h = boot(root);
  h.window(1);
  await h.start();
  put(root, { 'node_modules/ws/index.js': 'newer', 'public/app.js': 'new' });
  fs.writeFileSync(path.join(root, 'db.js'), 'db'); // the same text, written now
  await h.focus(1);
  assert.deepEqual(h.did, []);
  fs.writeFileSync(path.join(root, 'db.js'), 'dc');
  h.clock += 61000;
  await h.focus(1);
  assert.deepEqual(h.did, ['program-changed 1']);
});

test('app-build: with hot reload nothing is looked at', async (t) => {
  const root = source(t);
  const h = boot(root);
  h.window(1);
  await h.start({ watch: false });
  fs.writeFileSync(path.join(root, 'db.js'), 'other');
  await h.focus(1);
  assert.deepEqual(h.did, []);
});

test('app-build: a restart comes with the end of the app, and not after a quit that was called off', async (t) => {
  const h = boot(installed(t), { packaged: true });
  h.app.emit('will-quit');
  assert.deepEqual(h.did, [], 'an ordinary quit');
  h.build.restart();
  h.app.emit('will-quit'); // it is held once for the terminals, and comes again
  assert.deepEqual(h.did, ['quit', ['relaunch', undefined]]);

  h.did.length = 0;
  h.kept = true;
  h.build.restart();
  h.clock += 10 * 60000;
  h.app.emit('will-quit');
  assert.deepEqual(h.did, ['quit']);
});

test('app-build: an AppImage starts its file again', (t) => {
  const root = installed(t);
  const image = path.join(root, 'S.AppImage');
  const h = boot(root, { packaged: true, env: { APPIMAGE: image, APPDIR: root } });
  h.build.restart();
  assert.deepEqual(h.did, ['quit', ['relaunch', { execPath: image, args: ['--a'] }]]);
});

test('app-build: a downloaded update is installed by its own restart', (t) => {
  const updater = Object.assign(new EventEmitter(), { quitAndInstall: () => h.did.push('install') });
  const h = boot(installed(t), { packaged: true, updater });
  updater.emit('update-downloaded', {});
  h.build.restart();
  assert.deepEqual(h.did, ['install']);
});

// ---- what the start did (scripts/update-at-start.js) ----

const NEXT = 'f'.repeat(40);
/** A copy from source, on ID, with a data folder that has this note. */
function withNote(t, note, more = {}) {
  const [root, dataDir] = [source(t), folder(t)];
  const file = path.join(dataDir, 'update-note.json');
  if (note) fs.writeFileSync(file, typeof note === 'string' ? note : JSON.stringify({ from: ID, to: NEXT, detail: '', atMs: 1, ...note }));
  return { root, dataDir, file, h: boot(root, { dataDir, settings: {}, ...more }) };
}

test('app-build: the note of the start goes to one page, once, and is gone then', async (t) => {
  const { h, root, file } = withNote(t, { kind: 'updated', from: NEXT, to: ID });
  await h.build.start({ watch: false });
  assert.ok(fs.existsSync(file), 'nobody has shown it yet');
  assert.deepEqual(await Promise.all([h.build.takeUpdateNote(), h.build.takeUpdateNote()]), [{ kind: 'updated', detail: '', folder: root }, null]);
  assert.equal(fs.existsSync(file), false);
  assert.equal(await h.build.takeUpdateNote(), null, 'the page was loaded again');
});

test('app-build: the same trouble with the same version is told once, and again when it is another', async (t) => {
  const note = { kind: 'changed', detail: 'a.js was changed here' };
  const { h, root, dataDir, file } = withNote(t, note);
  assert.equal((await h.build.takeUpdateNote()).kind, 'changed');
  const again = async (more) => {
    fs.writeFileSync(file, JSON.stringify({ from: ID, to: NEXT, atMs: 2, ...note, ...more }));
    const told = await boot(root, { dataDir, settings: h.settings }).build.takeUpdateNote();
    assert.equal(fs.existsSync(file), false);
    return told && told.detail;
  };
  assert.equal(await again({}), null);
  assert.equal(await again({ detail: 'b.js was changed here' }), 'b.js was changed here');
  assert.equal(await again({ detail: 'b.js was changed here', to: 'e'.repeat(40) }), 'b.js was changed here');
  assert.equal(await again({ detail: 'b.js was changed here', to: 'e'.repeat(40) }), null);
});

test('app-build: a note about another version than the one that runs, or one that is broken, is not shown', async (t) => {
  for (const note of [{ kind: 'updated' }, { kind: 'packages', from: NEXT, to: ID }, { kind: 'other' }, { kind: 'changed', detail: 7 }, '{ broken', 'null']) {
    const { h, file } = withNote(t, note);
    assert.equal(await h.build.takeUpdateNote(), null, JSON.stringify(note));
    assert.equal(fs.existsSync(file), false);
  }
  assert.equal(await withNote(t, null).h.build.takeUpdateNote(), null);
});

test('app-build: the setting is written where the start reads it, at each start of a source folder and when it changes', async (t) => {
  const { h, root, dataDir } = withNote(t, null, { settings: { on: true } });
  const { isTurnedOff } = require('../scripts/update-at-start');
  assert.equal(h.build.state(1).updatesAtStart, true);
  await h.build.start({ watch: false });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dataDir, 'update-at-start.json'), 'utf8')), { on: true, root });
  assert.equal(isTurnedOff(dataDir), false);
  h.settings.on = false;
  h.build.keepUpdateSetting();
  assert.equal(isTurnedOff(dataDir), true);

  fs.writeFileSync(path.join(dataDir, 'update-at-start.json'), '{ "on": false }'); // by hand, as the app did not open
  const later = boot(root, { dataDir });
  later.settings.global = { cardTexts: false };
  await later.start({ watch: false });
  assert.deepEqual(later.settings.global, { cardTexts: false, updateAtStart: false });

  const elsewhere = folder(t);
  const other = boot(installed(t), { packaged: true, dataDir: elsewhere });
  await other.build.start({ watch: false });
  assert.deepEqual([other.build.state(1).updatesAtStart, fs.readdirSync(elsewhere)], [false, []], 'an installed app has its own updates');
  const tree = path.join(folder(t), 'tree');
  put(tree, { 'main.js': 'x', '.git': 'gitdir: elsewhere' });
  assert.equal(boot(tree, { dataDir: elsewhere }).build.state(1).updatesAtStart, false, 'nor does a worktree look');
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8'), /'updateAtStart' in now\) appBuild\.keepUpdateSetting\(\)/);
});
