'use strict';
// app-build.js: which Switchboard this is, and whether the one on disk is another by now.
//
// Several can be on one computer: an installed one, a second installation, copies
// that run from a source folder. They look the same and share their data, and a
// second start only brings the window of the first to the front. So the title of
// the windows, About and Settings say which one is running. The title does so
// only where there is a doubt: from source, or when a second copy is known.
//
// Each copy leaves its place in the settings when it starts; that is how the
// others know. One that has never run is not known, nor one with a data folder
// of its own.
//
// An update, or a pull in the source folder, replaces files under the running
// app. It then goes on with the old program and reads new files beside it. That
// is looked for when a window comes to the front, not in between, and one window
// says so once. Nothing restarts by itself.

const fsp = require('fs').promises;
const os = require('os');
const path = require('path');
const { createHash } = require('crypto');

const COPIES_KEY = 'programCopies';
const LOOK_EVERY_MS = 60 * 1000;
const SETTLED_MS = 10 * 1000; // a file that changed later than this may still be being written
const RESTART_WITHIN_MS = 2 * 60 * 1000;

/** A copy with a data folder of its own runs beside the usual one (SWITCHBOARD_DATA_DIR, main.js). */
const isSecondCopy = (env = process.env, home = os.homedir()) =>
  !!env.SWITCHBOARD_DATA_DIR && path.resolve(env.SWITCHBOARD_DATA_DIR) !== path.join(home, '.switchboard');
const nameOf = (isSecond) => (isSecond ? 'Switchboard (2)' : 'Switchboard');

/** The commit a source folder is on, seven letters, or ''. Read from its files: git is not started for this. */
async function readCommit(root, fs = fsp) {
  const read = async (...parts) => (await fs.readFile(path.join(...parts), 'utf8')).trim();
  try {
    let dir = path.join(root, '.git');
    if ((await fs.stat(dir)).isFile()) dir = path.resolve(root, (await read(dir)).replace(/^gitdir:\s*/, '')); // a worktree
    const head = await read(dir, 'HEAD');
    const ref = /^ref:\s*(refs\/\S+)$/.exec(head)?.[1];
    let id = head;
    if (ref) {
      const common = path.resolve(dir, await read(dir, 'commondir').catch(() => '.'));
      id = await read(common, ref).catch(async () => (await read(common, 'packed-refs')).split('\n')
        .find((line) => line.endsWith(` ${ref}`)) || '');
    }
    return /^[0-9a-f]{40}/.exec(id)?.[0].slice(0, 7) || '';
  } catch {
    return '';
  }
}

/** The program file of an installed app. An AppImage shows its content at a place that is another one at each start. */
function installedProgram({ exe, env }) {
  const inImage = env.APPIMAGE && env.APPDIR && !path.relative(env.APPDIR, exe).startsWith('..');
  return inImage ? env.APPIMAGE : exe;
}

/**
 * createAppBuild({ app, log, root, getSetting, setSetting, updater, ... })
 *   root     the folder of main.js
 *   updater  electron-updater's, or null
 *   loaded   () => the files the main process has loaded, for a copy that runs from source
 *   running  () => how many sessions a restart would end
 *   env, home  where SWITCHBOARD_DATA_DIR and the usual data folder are read from
 *   windowOf (id) => a window of the app that is still open, or null
 */
function createAppBuild({
  app, log, root, getSetting, setSetting, updater = null, loaded, running, windowOf,
  env = process.env, args = process.argv, now = Date.now, platform = process.platform, home = os.homedir(),
  fs = fsp, statProgram = require('original-fs').promises.stat, // fs shows app.asar as a folder
}) {
  const fromSource = !app.isPackaged;
  const program = fromSource ? path.join(root, 'main.js') : installedProgram({ exe: app.getPath('exe'), env });
  const isImage = !fromSource && program === env.APPIMAGE;
  const place = fromSource ? root : isImage ? program : path.dirname(program);
  const version = app.getVersion();
  let commit = '';
  let others = 0;

  // ---- which one ----

  const isSecond = isSecondCopy(env, home);
  const name = nameOf(isSecond);

  function title() {
    if (fromSource) return `${name} \u2013 source in ${path.basename(root)}${commit && `, ${commit}`}`;
    return others ? `${name} \u2013 ${version} in ${place}` : name;
  }

  /** One line for About and Settings. */
  const where = () => (fromSource ? `Runs from source in ${root}${commit && `, commit ${commit}`}` : `Installed in ${place}`)
    + `.${others ? ` ${others === 1 ? 'Another copy is' : `${others} other copies are`} on this computer.` : ''}`
    + (isSecond ? ' It has data of its own. While both run, only one of them starts scheduled tasks and has the key that works everywhere; the stop for scheduled tasks is for both.' : '');

  const windows = new Map(); // window -> what stands before the name: its session (window-title.js)
  const nameWindow = (win) => { if (!win.isDestroyed()) win.setTitle(windows.get(win) + title()); };

  app.on('browser-window-created', (_event, win) => {
    // The page brings a title of its own each time it loads. The drag ghost has another one.
    win.on('page-title-updated', (event, pageTitle) => {
      if (!pageTitle.endsWith('Switchboard')) return;
      event.preventDefault();
      windows.set(win, pageTitle.slice(0, -'Switchboard'.length));
      nameWindow(win);
    });
    win.on('closed', () => windows.delete(win));
  });

  /** The other copies that are still there. This one adds itself. */
  async function noteCopy() {
    const same = (file) => (platform === 'win32' ? file.toLowerCase() : file);
    const saved = getSetting(COPIES_KEY);
    const known = Array.isArray(saved) ? saved.filter((file) => typeof file === 'string') : [];
    const there = await Promise.all(known.map((file) => fs.access(file).then(() => true, () => false)));
    const left = known.filter((file, i) => there[i] && same(file) !== same(program));
    others = left.length;
    const next = [...left, program].sort();
    if (JSON.stringify(next) !== JSON.stringify(known)) setSetting(COPIES_KEY, next);
  }

  // ---- is it still the one on disk ----

  let before = null; // Map file -> { mtimeMs, size, hash }
  let changed = false;
  let answered = false;
  let shownIn = null;
  let lookedAt = -Infinity;
  let looking = false;

  // Of an installed app everything is in app.asar, except in an AppImage, which is one file.
  const files = () => (fromSource
    ? [...new Set([program, path.join(root, 'preload.js'), path.join(root, 'package.json'), ...loaded()])]
      .filter((file) => file.startsWith(root + path.sep) && !file.includes(`${path.sep}node_modules${path.sep}`))
    : [isImage ? program : app.getAppPath()]);
  const stat = (file) => (fromSource ? fs.stat(file) : statProgram(file));
  // Going to another branch and back writes the same text again.
  const hashOf = async (file) => (fromSource ? createHash('sha1').update(await fs.readFile(file)).digest('hex') : null);

  async function rememberFiles() {
    const seen = new Map();
    for (const file of files()) {
      const { mtimeMs, size } = await stat(file);
      seen.set(file, { mtimeMs, size, hash: await hashOf(file) });
    }
    before = seen;
  }

  /** 'same', 'changed', or 'busy' when somebody is still writing. */
  async function compare() {
    let answer = 'same';
    for (const [file, was] of before) {
      let is;
      try { is = await stat(file); } catch { return 'busy'; }
      if (is.mtimeMs === was.mtimeMs && is.size === was.size) continue;
      if (now() - is.ctimeMs < SETTLED_MS) return 'busy';
      if (!fromSource || await hashOf(file) !== was.hash) answer = 'changed';
    }
    return answer;
  }

  async function look(win) {
    if (!before || looking || answered || (shownIn !== null && windowOf(shownIn))) return;
    if (!windowOf(win.id) || now() - lookedAt < LOOK_EVERY_MS) return;
    looking = true;
    try {
      const answer = await compare();
      changed = answer === 'changed';
      if (answer !== 'busy') lookedAt = now();
      if (!changed || !windowOf(win.id)) return;
      log.info('[build] the program on disk is another one than the one that runs');
      shownIn = win.id;
      win.webContents.send('program-changed');
    } catch (err) {
      log.warn('[build] could not look at the program on disk:', err.message);
    } finally {
      looking = false;
    }
  }

  // ---- the restart ----

  let updateReady = false;
  let restartAskedAt = -Infinity;
  if (updater) updater.on('update-downloaded', () => { updateReady = true; });

  // Only now it is sure that the app ends: something may have kept a window open.
  app.on('will-quit', () => {
    if (now() - restartAskedAt > RESTART_WITHIN_MS) return;
    restartAskedAt = -Infinity;
    // The content of an AppImage goes away with this process.
    app.relaunch(isImage ? { execPath: program, args: args.slice(1) } : undefined);
  });

  function restart() {
    // Ending the app installs that update, and it starts the app itself.
    if (updateReady) { updater.quitAndInstall(); return; }
    restartAskedAt = now();
    app.quit();
  }

  /** After the app is ready. watch false: something else restarts it when a file changes. */
  async function start({ watch = true } = {}) {
    if (watch) {
      app.on('browser-window-focus', (_event, win) => look(win));
      rememberFiles().catch((err) => log.warn('[build] could not read the program on disk:', err.message));
    }
    try {
      if (fromSource) commit = await readCommit(root, fs);
      await noteCopy();
    } catch (err) {
      log.warn('[build] could not find out about other copies:', err.message);
    }
    log.info(`[build] ${version}. ${where()}`);
    app.setAboutPanelOptions({ applicationName: 'Switchboard', applicationVersion: `${version}\n${where()}`, version: '' });
    for (const win of windows.keys()) nameWindow(win);
  }

  return {
    title, start, look, restart,
    /** For a page. notice: this window is the one that shows it, also after a reload. */
    state: (windowId) => ({ version, where: where(), changed, notice: changed && !answered && shownIn === windowId, running: running() }),
    later() { answered = true; },
  };
}

module.exports = { isSecondCopy, nameOf, createAppBuild, readCommit, installedProgram };
