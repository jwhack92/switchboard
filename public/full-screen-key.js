// full-screen-key.js: full screen, also while the keyboard is in a terminal. The menu of the
// window had this key before, and a program in a terminal took it first. Without a key
// (Settings, Keys) the program gets F11.
//
// Before every other listener: it also works over a dialog. The terminal leaves the key alone
// because it is one of the app (terminal-manager.js).

/** Is it the key for it? AppKeys: app-keys.js. */
function isFullScreenKey(e) {
  return AppKeys.actionOf(e) === 'full-screen';
}

if (typeof window !== 'undefined') window.addEventListener('keydown', (e) => {
  if (!isFullScreenKey(e)) return;
  e.preventDefault();
  if (!e.repeat) window.api.toggleFullScreen();
}, true);

if (typeof module !== 'undefined' && module.exports) module.exports = { isFullScreenKey };
