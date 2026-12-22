'use strict';
// What the app says outside its own windows: the notifications
// (session-notify.js), tied to the sessions, the windows, the settings and the
// pages. The taskbar button is taskbar.js.

const { createSessionNotify, isOfPull } = require('./session-notify');

// checks, merged: of a pull request (pull-checks.js). Checks that failed need somebody, a merge is the end of something.
const SETTING_OF = { question: 'notifyNeedsYou', finished: 'notifyFinished', checks: 'notifyNeedsYou', merged: 'notifyFinished' };
const SETTINGS = [...new Set(Object.values(SETTING_OF)), 'taskbarCount'];

/**
 * findSession(id)   { id, session } under the id it has now; session is null when it has ended
 * waitingIds()      the sessions that wait for an answer (session-signals.js)
 * isAside(id)       the user set it aside (session-aside.js)
 * settings()        the global settings with the defaults filled in
 */
function createSessionOutside({
  electron: { app, ipcMain, Notification }, registry, findSession, waitingIds, isAside = () => false, settings, log,
  platform = process.platform, ...timers
}) {
  // Asked at every change of a session, so it is not read from the database each time.
  let current = null;
  const setting = (key) => {
    if (!current) current = settings();
    return current[key] === true;
  };

  function comeToFront(win) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }

  function open(id) {
    if (registry.focusSession(id)) return;
    // No window shows it: the one in front opens it, else the first.
    const windows = registry.allWindows();
    const win = windows.find((w) => w.isFocused()) || windows[0];
    if (!win) return;
    comeToFront(win);
    registry.sendTo(win.id, 'show-session', id);
  }

  const notify = createSessionNotify({
    Notification, log, platform, open, ...timers,
    liveId: (id) => findSession(id).id,
    ownerOf: (id) => registry.ownerId(id),
    holds(kind, id) {
      if (isOfPull(kind)) return !isAside(id); // also when the session has ended
      const { session } = findSession(id);
      if (!session || session.exited || isAside(id)) return false;
      const asks = !!session.sig?.needsYou;
      return kind === 'question' ? asks : !asks && !session._cliBusy;
    },
    enabled: (kind) => setting(SETTING_OF[kind]),
  });

  // Main sends a question to the window that shows the session. With no such
  // window one of the others is asked to tell it.
  let waiting = new Set();
  function tellUnshown() {
    const before = waiting;
    waiting = new Set(waitingIds());
    for (const id of waiting) {
      if (before.has(id) || registry.ownerWindow(id)) continue;
      const asked = [...(findSession(id).session?._asked || [])].at(-1);
      const [win] = registry.allWindows();
      if (win) registry.sendTo(win.id, 'unshown-session-asks', id, asked || '');
    }
  }

  /** A page speaks for the sessions it shows, and for those that no window shows. */
  const maySpeak = (event, id) => {
    const from = registry.windowIdOf(event);
    const owner = registry.ownerId(findSession(id).id);
    return from !== null && (owner === null || owner === from);
  };

  ipcMain.on('session-alert', (event, alert) => {
    if (!alert || typeof alert.sessionId !== 'string' || !Object.hasOwn(SETTING_OF, alert.kind)) return;
    if (maySpeak(event, alert.sessionId)) notify.alert(alert);
  });
  ipcMain.on('session-alert-seen', (event, id) => {
    if (typeof id === 'string' && maySpeak(event, id)) notify.seen(id);
  });
  ipcMain.handle('notify-allowed', () => notify.allowed());
  ipcMain.handle('notify-example', (event) => {
    const id = registry.windowIdOf(event);
    return notify.example(() => {
      const win = registry.windowById(id);
      if (win) comeToFront(win);
    });
  });
  app.on('before-quit', (event) => { if (!event?.defaultPrevented) notify.shutdown(); });
  registry.onOwnersChanged(() => notify.changed());

  return {
    /** Brings the session on screen, in its window or in the one in front. */
    open,
    /** A session's signals changed: that it waits for an answer is one of them. */
    changed() { tellUnshown(); notify.changed(); },
    /** Some global settings were saved; patch has the ones that were. */
    settingsSaved(patch) {
      if (!SETTINGS.some((key) => key in patch)) return;
      current = null;
      notify.changed();
    },
    /** One of these settings, without a read of the database each time. */
    isOn: setting,
  };
}

module.exports = { createSessionOutside };
