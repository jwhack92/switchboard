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

const STEP = 40;
const SAME = 10;

/** Would a window at this place cover one of the open ones? */
function isTaken(place, open) {
  return open.some((b) => Math.abs(b.x - place.x) < SAME && Math.abs(b.y - place.y) < SAME);
}

/** The next free place down and right of `anchor`, in its size. `open`: the bounds of every open window. */
function cascade(anchor, workArea, open) {
  const size = { width: anchor.width, height: anchor.height };
  const right = Math.max(workArea.x, workArea.x + workArea.width - 900);
  const low = Math.max(workArea.y, workArea.y + workArea.height - 600);
  for (let n = 1; n <= open.length + 1; n++) {
    const place = { x: Math.min(anchor.x + STEP * n, right), y: Math.min(anchor.y + STEP * n, low), ...size };
    if (!isTaken(place, open)) return place;
  }
  // In the lower right corner every step ends in the same place.
  for (let n = 1; ; n++) {
    const place = { x: workArea.x + STEP * n, y: workArea.y + STEP * n, ...size };
    if (!isTaken(place, open)) return place;
  }
}

module.exports = { WIDTH, HEIGHT, boundsAtDrop, isTaken, cascade };
