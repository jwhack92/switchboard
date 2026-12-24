'use strict';
// The computer does not go to sleep while a session works. The screen may.
//
// Off until the user turns it on (keepAwake in the global settings). Nothing
// polls: changed() is called whenever the signals of a session changed. The hold
// belongs to this process, so the system drops it when the app is gone, however
// it went.

const { turnOf } = require('./public/session-state');

const LINGER_MS = 60 * 1000;

/** A turn that waits for the user does not work. What the session started in the background goes on meanwhile. */
const works = (entry) => entry.live && !entry.isTerminal
  && (entry.workflows?.count > 0 || entry.work?.agents > 0 || turnOf(entry).by === 'transcript' || (!entry.needsYou && turnOf(entry).running));

/**
 * signals()    session-signals.js snapshot()
 * settings()   the global settings with the defaults filled in
 */
function createKeepAwake({
  electron: { app, ipcMain, powerSaveBlocker }, registry, signals, settings, log,
  setTimer = setTimeout, clearTimer = clearTimeout,
}) {
  let enabled = null; // asked at every change of a session, so it is not read from the database each time
  let hold = null;    // the id of the blocker
  let timer = null;
  let over = false;

  function tell() { registry.broadcast('keep-awake', hold !== null); }

  function begin() {
    try { hold = powerSaveBlocker.start('prevent-app-suspension'); } catch (err) {
      log.warn('[keep-awake] start:', err.message);
      return;
    }
    log.info('[keep-awake] on');
    tell();
  }

  function end() {
    clearTimer(timer);
    timer = null;
    if (hold === null) return;
    const id = hold;
    hold = null;
    try { powerSaveBlocker.stop(id); } catch (err) { log.warn('[keep-awake] stop:', err.message); }
    log.info('[keep-awake] off');
    tell();
  }

  function changed() {
    if (over) return;
    if (enabled === null) enabled = settings().keepAwake === true;
    if (!enabled) { end(); return; }
    if (Object.values(signals()).some(works)) {
      clearTimer(timer);
      timer = null;
      if (hold === null) begin();
    } else if (hold !== null && timer === null) timer = setTimer(end, LINGER_MS);
  }

  ipcMain.handle('get-keep-awake', () => hold !== null);
  // Not before-quit: that one can still be called off.
  app.on('will-quit', () => { over = true; end(); });

  return {
    changed,
    /** Some global settings were saved; patch has the ones that were. */
    settingsSaved(patch) {
      if (!('keepAwake' in patch)) return;
      enabled = null;
      changed();
    },
  };
}

module.exports = { createKeepAwake, works, LINGER_MS };
