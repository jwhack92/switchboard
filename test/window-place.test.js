'use strict';
// Where a new window goes (window-place.js), and that session-move.js and
// main.js ask it.

const test = require('node:test');
const assert = require('node:assert/strict');

const place = require('../window-place');
const { cut, load } = require('../test-support/source-cut');

const inside = (b, wa) => b.x >= wa.x && b.y >= wa.y && b.x + b.width <= wa.x + wa.width && b.y + b.height <= wa.y + wa.height;

test('a torn-off window lies inside the work area, also when that is smaller than the window', () => {
  const areas = [
    { x: 0, y: 0, width: 1280, height: 680 },   // 1920x1080 at 150 %
    { x: 0, y: 0, width: 1366, height: 728 },
    { x: 0, y: 0, width: 1097, height: 577 },   // 1920x1080 at 175 %
    { x: 0, y: 0, width: 1920, height: 1040 },
    { x: -1280, y: 200, width: 1280, height: 680 }, // a second screen, left of the first
    { x: 1920, y: -300, width: 1000, height: 600 },
  ];
  for (const wa of areas) {
    for (const [fx, fy] of [[0, 0], [0.5, 0.1], [0.5, 0.6], [1, 1]]) {
      const point = { x: wa.x + Math.round(wa.width * fx), y: wa.y + Math.round(wa.height * fy) };
      const b = place.boundsAtDrop(point, wa);
      assert.ok(inside(b, wa), `${JSON.stringify(b)} in ${JSON.stringify(wa)}`);
      assert.equal(b.width, Math.min(1100, wa.width));
      assert.equal(b.height, Math.min(760, wa.height));
    }
  }
});

test('with room around it, a torn-off window has its title bar under the cursor', () => {
  const b = place.boundsAtDrop({ x: 1000, y: 200 }, { x: 0, y: 0, width: 2560, height: 1400 });
  assert.deepEqual(b, { x: 450, y: 160, width: 1100, height: 760 });
});

// --- A window without a drop point (main.js nextWindowBounds) ---

const SCREEN = { x: 0, y: 0, width: 1920, height: 1040 };

function windowsOf(...bounds) {
  return bounds.map((b, i) => ({
    id: i + 1, minimized: false, bounds: b,
    isFocused: () => false,
    isMinimized() { return this.minimized; },
    getBounds() { return this.minimized ? { x: -32000, y: -32000, width: 160, height: 28 } : this.bounds; },
    getNormalBounds() { return this.bounds; },
  }));
}

/** main.js's own layout code on fake windows. h.open is the list, in Electron's order. */
function boot(open, layout) {
  const h = { open, layout };
  const context = load(
    cut('main.js', 'let layoutTimer = null;', '// The record of the open sessions, for the next start')
      + cut('main.js', 'function isOnSomeDisplay(x, y) {', '/**\n * Create an app window.'),
    { file: 'main.js', globals: {
      windowPlace: place,
      registry: { allWindows: () => h.open, windowCount: () => h.open.length },
      mergeSetting: (_key, value) => { h.layout = value.windowLayout; },
      getSetting: () => ({ windowLayout: h.layout }),
      screen: { getAllDisplays: () => [{ bounds: SCREEN, workArea: SCREEN }], getPrimaryDisplay: () => ({ workArea: SCREEN }), getDisplayNearestPoint: () => ({ workArea: SCREEN }) },
      setTimeout, clearTimeout,
    } });
  h.next = () => ({ ...context.nextWindowBounds() });
  h.flush = context.flushWindowLayout;
  return h;
}

const A = { x: 100, y: 80, width: 1200, height: 800 };
const B = { x: 500, y: 150, width: 1000, height: 700 };

test('after one of two windows is closed, a new window does not cover the one that is left', () => {
  for (const newestFirst of [false, true]) {
    for (const closed of [0, 1]) {
      const both = windowsOf(A, B);
      const h = boot(newestFirst ? [...both].reverse() : both, []);
      h.flush(); // the 'close' handler, while both are still there
      h.open = h.open.filter((w) => w !== both[closed]);
      const left = both[1 - closed].bounds;
      const next = h.next();
      assert.ok(next.x !== left.x || next.y !== left.y, `newestFirst ${newestFirst}, closed ${closed}: ${JSON.stringify(next)}`);
      assert.ok(inside(next, { x: 0, y: 0, width: 4000, height: 4000 }));
    }
  }
});

test('a saved place that is free is still used: the second window comes back where it was', () => {
  const h = boot(windowsOf(A), [A, B]);
  assert.deepEqual(h.next(), B);
});

test('the place of a minimized window counts as taken, and is what the next one steps away from', () => {
  const [a] = windowsOf(A);
  a.minimized = true;
  assert.deepEqual(boot([a], [A, A]).next(), { x: 140, y: 120, width: 1200, height: 800 });
});

test('a new window steps on until it finds a place no window has', () => {
  const step = (n) => ({ ...A, x: A.x + 40 * n, y: A.y + 40 * n });
  const open = [A, step(1), step(2)];
  assert.deepEqual(place.cascade(A, SCREEN, open), step(3));
});

test('from the lower right corner, where every step ends in the same place, it starts again at the top left', () => {
  const corner = { x: SCREEN.width - 900, y: SCREEN.height - 600, width: 900, height: 600 };
  const next = place.cascade(corner, SCREEN, [corner]);
  assert.equal(place.isTaken(next, [corner]), false);
  assert.ok(next.x >= 0 && next.y >= 0);
});

test('on a work area smaller than the room a cascade keeps, the title bar stays on it', () => {
  const small = { x: 0, y: 0, width: 800, height: 560 };
  const next = place.cascade({ x: 0, y: 0, width: 800, height: 560 }, small, [{ x: 0, y: 0, width: 800, height: 560 }]);
  assert.ok(next.x >= 0 && next.y >= 0, JSON.stringify(next));
});
