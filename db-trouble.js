'use strict';
// db-trouble.js: a start on which the database cannot be used. Says what is
// wrong, waits until it is over, or asks how to go on, and starts the app again.
// main.js loads this file after its reloader line: a change here needs an app restart.

const store = require('./db-store');

const LOOK_EVERY_MS = 1000;

const WAITS = {
  busy: ['Another program is using Switchboard\'s database.', 'It may be a backup, a virus scanner or a sync program. Switchboard starts by itself as soon as the database is free. Nothing is lost.'],
  full: ['The disk is full, so Switchboard cannot open its database.', 'Free some space. Switchboard starts by itself then. Nothing is lost.'],
  closed: ['Switchboard cannot read and write its database.', 'Check that this folder is there, is not read-only, and that your account may write to it. Switchboard starts by itself then.'],
};

const FAULTS = {
  busy: 'Another program is using the database, so a change was not saved. Make it again in a moment.',
  full: 'The disk is full, so a change was not saved. Free some space and make it again.',
  closed: 'The database could not be read or written, so a change may not be saved. Check that its folder is there and not read-only.',
  damaged: 'The database is damaged. Close Switchboard and start it again: it then repairs the database, or asks to restore a copy.',
};

/** The sentence for a database call that failed while the app runs. */
function faultText(meaning, err) {
  return `${FAULTS[meaning]} (${err.code}, ${store.DATA_DIR})`;
}

/**
 * Called before db.js is loaded. True: the database cannot be used, this start
 * is taken over, and main.js must not go on.
 */
function takeOver({ app, dialog, log, mainFaults, dir = store.DATA_DIR, lookEveryMs = LOOK_EVERY_MS }) {
  let found = store.check(dir);
  if (found.state === 'ok') return false;

  // From here on a fault is no longer one of loading main.js.
  mainFaults.noteMainLoaded();
  // The app that runs already has the database, and comes to the front.
  if (!app.requestSingleInstanceLock()) {
    mainFaults.noteExitPath('second-instance');
    app.exit(0);
    return true;
  }

  const startAgain = () => {
    // An AppImage runs from a folder that goes with this process.
    app.relaunch(process.env.APPIMAGE ? { execPath: process.env.APPIMAGE } : undefined);
    app.exit(0);
  };

  /** Shows what is wrong until it is over. False: the user quits. */
  async function waitForIt() {
    const state = found.state;
    const [message, what] = WAITS[state];
    const over = new AbortController();
    let quit = false;
    const box = dialog.showMessageBox({
      type: 'warning', title: 'Switchboard', message, detail: `${what}\n\n${dir} (${found.code})`, buttons: ['Quit'], noLink: true, signal: over.signal,
    }).then(() => { quit = true; });
    while (!quit && found.state === state) {
      await new Promise((resolve) => setTimeout(resolve, lookEveryMs));
      if (!quit) found = store.check(dir, { waitMs: 0 });
    }
    if (quit) return false;
    over.abort();
    await box;
    return true;
  }

  /** Asks before anything of the user's is given up. False: the user quits. */
  async function putRight() {
    if (found.state === 'damaged' && store.userTablesWhole(dir)) {
      log.warn('[db] only the index was damaged, it is made again. The damaged file is kept as', store.rebuild(dir));
      return true;
    }
    const copy = store.newestGoodCopy(dir);
    const kept = found.state === 'damaged' ? ' The damaged file is kept beside the new one.' : '';
    const { response } = await dialog.showMessageBox({
      type: 'warning', title: 'Switchboard', noLink: true, defaultId: 0,
      message: found.state === 'lost' ? 'Switchboard\'s database is gone or empty.' : 'Switchboard\'s database is damaged.',
      detail: (copy
        ? `There is a copy from ${new Date(copy.madeAt).toLocaleString()}. Names, stars, settings, projects and schedules come from it where the database cannot be read any more.`
        : 'There is no copy of it. Names, stars, settings, projects and schedules are kept as far as they can still be read.')
        + ` Your conversations are not in it and are not touched.${kept}\n\n${dir}`,
      buttons: [copy ? 'Restore the copy' : 'Keep what can be read', 'Start empty', 'Quit'], cancelId: 2,
    });
    if (response !== 0 && response !== 1) return false;
    const aside = response === 0 ? store.rebuild(dir) : store.startEmpty(dir);
    log.warn(`[db] ${response === 0 ? 'put together again' : 'started empty'}. What was there is kept as`, aside);
    return true;
  }

  async function run() {
    while (found.state !== 'ok') {
      log.error(`[db] the database cannot be used: ${found.state} (${found.code || 'no file'}) in ${dir}`);
      try {
        if (!await (WAITS[found.state] ? waitForIt() : putRight())) { app.exit(0); return; }
        if (found.state !== 'ok') found = store.check(dir);
      } catch (err) {
        const state = store.meaningOf(err);
        if (!WAITS[state]) throw err;
        found = { state, code: err.code };
      }
    }
    startAgain();
  }

  app.whenReady().then(run).catch((err) => {
    log.error('[db] the database could not be put right', err);
    dialog.showErrorBox('Switchboard cannot open its database', `${err.message}\n\nNothing was deleted. The files are in ${dir}`);
    app.exit(1);
  });
  return true;
}

module.exports = { takeOver, faultText };
