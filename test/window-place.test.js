'use strict';
// Where a new window goes (window-place.js), and that session-move.js and
// main.js ask it.

const test = require('node:test');
const assert = require('node:assert/strict');

const place = require('../window-place');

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
