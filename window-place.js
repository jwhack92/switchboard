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

// The size of the first window, where the screen has room for it.
const FIRST = { width: 1400, height: 900 };

/** A size, or as much of it as the screen has. Its place is left to Electron: the middle. */
const sizeOn = ({ width, height }, workArea) => ({ width: Math.min(width, workArea.width), height: Math.min(height, workArea.height) });

const FRAME = 20; // Windows gives a maximized window as this much larger than its screen, at most

/** A saved place whose screen is smaller by now. With two screens it stays: a window may reach over both. */
function savedOn(bounds, workAreas) {
  const [area] = workAreas;
  if (workAreas.length !== 1 || (bounds.width <= area.width + FRAME && bounds.height <= area.height + FRAME)) return bounds;
  const { width, height } = sizeOn(bounds, area);
  const within = (at, from, room) => Math.max(from, Math.min(at, from + room));
  return { x: within(bounds.x, area.x, area.width - width), y: within(bounds.y, area.y, area.height - height), width, height };
}

const STEP = 40;
const SAME = 20;

/** Would a window at this place cover one of the open ones? */
function isTaken(place, open) {
  return open.some((b) => Math.abs(b.x - place.x) <= SAME && Math.abs(b.y - place.y) <= SAME);
}

/** The next free place down and right of `anchor`, in its size where that fits. `open`: the bounds of every open window. */
function cascade(anchor, workArea, open) {
  // Made smaller rather than moved back: moved, it could cover the anchor again.
  const at = (x, y) => ({
    x, y,
    width: Math.min(anchor.width, workArea.x + workArea.width - x),
    height: Math.min(anchor.height, workArea.y + workArea.height - y),
  });
  const right = Math.max(workArea.x, workArea.x + workArea.width - 900);
  const low = Math.max(workArea.y, workArea.y + workArea.height - 600);
  for (let n = 1; n <= open.length + 1; n++) {
    const place = at(Math.max(workArea.x, Math.min(anchor.x + STEP * n, right)), Math.max(workArea.y, Math.min(anchor.y + STEP * n, low)));
    if (!isTaken(place, open)) return place;
  }
  // In the lower right corner every step ends in the same place.
  for (let n = 1; ; n++) {
    const place = at(workArea.x + STEP * n, workArea.y + STEP * n);
    if (!isTaken(place, open)) return place;
  }
}

module.exports = { WIDTH, HEIGHT, FIRST, boundsAtDrop, sizeOn, savedOn, isTaken, cascade };
