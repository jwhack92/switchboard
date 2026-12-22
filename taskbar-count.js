'use strict';
// How many sessions need the user, on the app's taskbar button: a small picture
// over the icon on Windows, the number of the dock or launcher elsewhere.
//
// On Windows every window has a button of its own, and each shows the count of
// all windows. The pictures are public/taskbar-count/*.png, made by
// scripts/generate-taskbar-count.js.

const path = require('path');

const PICTURES = path.join(__dirname, 'public', 'taskbar-count');

/**
 * count()     how many sessions need the user
 * enabled()   the setting
 * windows()   the app's windows
 */
function createTaskbarCount({ app, nativeImage, windows, count, enabled, log, platform = process.platform }) {
  let shown = 0;
  const pictures = new Map();

  function pictureOf(n) {
    const name = n > 9 ? '9plus' : String(n);
    if (!pictures.has(name)) pictures.set(name, nativeImage.createFromPath(path.join(PICTURES, `${name}.png`)));
    return pictures.get(name);
  }

  function put(win) {
    try {
      if (win.isDestroyed()) return;
      // The words are what a screen reader says for the button.
      if (shown) win.setOverlayIcon(pictureOf(shown), shown === 1 ? '1 session needs you' : `${shown} sessions need you`);
      else win.setOverlayIcon(null, '');
    } catch (err) { log.warn('[taskbar-count]', err.message); }
  }

  return {
    update() {
      const now = enabled() ? count() : 0;
      if (now === shown) return;
      shown = now;
      if (platform === 'win32') for (const win of windows()) put(win);
      else app.setBadgeCount(shown);
    },
    /** A window has its button now, and a new one has no count on it. */
    windowLoaded(win) {
      if (platform === 'win32' && shown) put(win);
    },
  };
}

module.exports = { createTaskbarCount };
