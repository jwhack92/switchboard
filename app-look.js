'use strict';
// app-look.js: whether the app is dark, light or as the system is.
//
// Electron is told once (nativeTheme), and from there it reaches everything: the
// title bars, the menus and dialogs of the system, and prefers-color-scheme in
// every page, where colors.css has the colors for both. Nothing is sent to the
// windows, and none has to load again.
//
// The one thing left is the ground of the window itself, which shows until a
// page has drawn, at the start and after a crash. Before Chromium has drawn even
// that, a window is white, whatever the look is: so it is shown only then.
// Not at ready-to-show, which also waits for the scripts of the page: a second.

const LOOKS = ['dark', 'light', 'system'];
const GROUND = { dark: '#111118', light: '#fbfbfd' }; // --c-ground in public/colors.css

/** windows: the open ones. settings: the global ones as they are stored. */
function createAppLook({ nativeTheme, settings, windows }) {
  const ground = () => (nativeTheme.shouldUseDarkColors ? GROUND.dark : GROUND.light);
  /** A value that is damaged or from another version counts as the default. */
  const apply = (look) => {
    const known = LOOKS.includes(look) ? look : 'dark';
    if (nativeTheme.themeSource !== known) nativeTheme.themeSource = known;
  };
  apply(settings()?.look);
  // Also when the system changes, and the app goes with it.
  nativeTheme.on('updated', () => { for (const win of windows()) if (!win.isDestroyed()) win.setBackgroundColor(ground()); });
  return {
    ground,
    /** What was just saved for all windows. */
    settingsSaved(saved) { if ('look' in saved) apply(saved.look); },
  };
}

const SHOW_MS = 3000;

/**
 * isBehind: another window of the start is the one to work in, and gets the keyboard whichever has drawn first.
 * For a window made with show: false. One whose page crashes or takes too long comes anyway: nobody could close it.
 */
function showWhenDrawn(win, { isBehind = false, focused = () => null } = {}) {
  const show = () => {
    clearTimeout(late);
    if (!win.isDestroyed() && !win.isVisible()) { // it may have been called for since
      if (!isBehind) { win.show(); return; }
      win.showInactive();
      focused()?.moveTop(); // a new window comes above the others
    }
  };
  const late = setTimeout(show, SHOW_MS);
  win.webContents.ipc.once('page-drawn', show);
  win.webContents.once('render-process-gone', show);
  win.once('closed', () => clearTimeout(late));
}

module.exports = { createAppLook, showWhenDrawn, GROUND };
