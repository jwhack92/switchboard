'use strict';
// Where a new window goes. Plain numbers in and out: the screen and the open
// windows are looked up by the caller (session-move.js, main.js).

// The size of a torn-off window.
const WIDTH = 1100;
const HEIGHT = 760;

/** Centred on the drop point, title bar under the cursor, inside the work area. */
function boundsAtDrop(point, workArea) {
  // The size first. A place worked out for the full height lies above the top of
  // a lower screen, and the title bar with it: the window can't be moved or closed.
  const width = Math.min(WIDTH, workArea.width);
  const height = Math.min(HEIGHT, workArea.height);
  const within = (at, from, room) => Math.max(from, Math.min(Math.round(at), from + room));
  return {
    x: within(point.x - width / 2, workArea.x, workArea.width - width),
    y: within(point.y - 40, workArea.y, workArea.height - height),
    width,
    height,
  };
}

module.exports = { WIDTH, HEIGHT, boundsAtDrop };
