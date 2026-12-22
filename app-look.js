'use strict';
// app-look.js: whether the app is dark, light or as the system is.
//
// Electron is told once (nativeTheme), and from there it reaches everything: the
// title bars, the menus and dialogs of the system, and prefers-color-scheme in
// every page, where colors.css has the colors for both. Nothing is sent to the
// windows, and none has to load again.
//
// The one thing left is the ground of the window itself, which shows until a
// page has drawn, at the start and after a crash.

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

module.exports = { createAppLook, LOOKS, GROUND };
