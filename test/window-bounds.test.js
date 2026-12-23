'use strict';
// nextWindowBounds of main.js: where a new window without a given place opens.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');

const BLOCK = cut('main.js', 'function isOnSomeDisplay(x, y) {', '/**\n * Create an app window.');
const WORK_AREA = { x: 0, y: 0, width: 1920, height: 1040 };
const LEFT = { x: 0, y: 0, width: 900, height: 1000 };
const RIGHT = { x: 950, y: 0, width: 900, height: 1000 };

const win = (bounds, { minimized = false } = {}) => ({
  isFocused: () => true,
  isMinimized: () => minimized,
  getBounds: () => (minimized ? { x: -32000, y: -32000, width: 160, height: 28 } : bounds),
  getNormalBounds: () => bounds,
});

function next(windowLayout, windows, workArea = WORK_AREA) {
  const context = load(BLOCK, {
    file: 'main.js',
    globals: {
      windowPlace: require('../window-place'),
      getSetting: () => ({ windowLayout }),
      registry: { windowCount: () => windows.length, allWindows: () => windows },
      screen: { getAllDisplays: () => [{ bounds: workArea, workArea }], getPrimaryDisplay: () => ({ workArea }), getDisplayNearestPoint: () => ({ workArea }) },
    },
  });
  return { ...context.nextWindowBounds() };
}

test('a saved place that is free is used', () => {
  assert.deepEqual(next([LEFT, RIGHT], []), LEFT);
  assert.deepEqual(next([LEFT, RIGHT], [win(LEFT)]), RIGHT);
});

test('a saved place that an open window covers is not used: the new window goes beside it', () => {
  for (const [dx, dy] of [[0, 0], [20, -20]]) {
    const open = { ...RIGHT, x: RIGHT.x + dx, y: RIGHT.y + dy };
    const got = next([LEFT, RIGHT], [win(open)]);
    assert.deepEqual([got.x, got.y], [open.x + 40, open.y + 40]);
  }
  assert.deepEqual(next([LEFT, RIGHT], [win({ ...RIGHT, x: RIGHT.x - 21 })]), RIGHT, '21 px away is another place');
});

test('a minimized window counts at the place it restores to', () => {
  const got = next([LEFT, RIGHT], [win(RIGHT, { minimized: true })]);
  assert.deepEqual([got.x, got.y], [RIGHT.x + 40, RIGHT.y + 40]);
});

test('a window beside another stays inside the work area', () => {
  const second = { x: 1920, y: 40, width: 1280, height: 700 };
  for (const area of [WORK_AREA, second, { x: 0, y: 0, width: 800, height: 560 }]) {
    for (const open of [
      { x: area.x, y: area.y, width: area.width, height: area.height },
      { x: area.x + area.width - 300, y: area.y + area.height - 200, width: 1400, height: 900 },
      { x: area.x - 500, y: area.y - 300, width: 1000, height: 700 },
    ]) {
      const got = next([], [win(open)], area);
      const where = JSON.stringify({ area, open, got });
      assert.ok(got.x >= area.x && got.y >= area.y, where);
      assert.ok(got.x + got.width <= area.x + area.width, where);
      assert.ok(got.y + got.height <= area.y + area.height, where);
    }
  }
});

const SMALL = { x: 0, y: 0, width: 1024, height: 728 };

test('on a small screen the first window is as large as the screen, and on a large one 1400 by 900', () => {
  assert.deepEqual(next([], [], SMALL), { width: 1024, height: 728 });
  assert.deepEqual(next([], []), { width: 1400, height: 900 });
});

test('a saved place that is larger than the only screen is made to fit, one that has room is kept', () => {
  assert.deepEqual(next([{ x: 300, y: 100, width: 1300, height: 700 }], [], SMALL), { x: 0, y: 28, width: 1024, height: 700 });
  assert.deepEqual(next([{ x: 400, y: 300, width: 900, height: 600 }], [], SMALL), { x: 400, y: 300, width: 900, height: 600 });
  assert.deepEqual(next([{ x: 5000, y: 100, width: 1300, height: 900 }], [], SMALL), { width: 1024, height: 728 });
});

test('a maximized window, which Windows says is a little larger than its screen, keeps its place', () => {
  const whole = { x: -8, y: -8, width: 1040, height: 744 };
  assert.deepEqual(next([whole], [], SMALL), whole);
});

test('a window over two screens stays as wide as it was', () => {
  const wide = { x: 0, y: 0, width: 2000, height: 700 };
  assert.deepEqual(require('../window-place').savedOn(wide, [SMALL, { ...SMALL, x: 1024 }]), wide);
});
