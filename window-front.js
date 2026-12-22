'use strict';

/** The window in front of all others, also one that was minimized or hidden. */
function bringToFront(win) {
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

module.exports = { bringToFront };
