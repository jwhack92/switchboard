// Flash a window's taskbar button until the user comes to the window.

const flashing = new WeakSet();

/** Starts the flash unless the window is focused already. Never throws: it is called from the PTY output callback. */
function flashUntilFocused(win) {
  try {
    if (!win || win.isDestroyed() || win.isFocused()) return false;
    if (!flashing.has(win)) {
      flashing.add(win);
      win.once('focus', () => {
        flashing.delete(win);
        try { win.flashFrame(false); } catch {}
      });
    }
    win.flashFrame(true);
    return true;
  } catch {
    return false;
  }
}

module.exports = { flashUntilFocused };
