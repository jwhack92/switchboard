'use strict';
// Zoom, hit testing, the arrow keys and the labels of the notes graph (public/note-graph-geometry.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { zoomAt, panBy, dotSize, fitView, dotAt, nextDot, showPoint, placeLabels } = require('../public/note-graph-geometry');

const dots = (...list) => ({ x: list.map((d) => d[0]), y: list.map((d) => d[1]), radii: list.map((d) => d[2] || 5) });
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} and ${b}`);

test('zoom: what is under the pointer stays there, and back is where it was', () => {
  const view = { x: 30, y: -20, k: 0.7 };
  const next = zoomAt(view, 200, 100, 1.5);
  close((200 - next.x) / next.k, (200 - view.x) / view.k);
  close((100 - next.y) / next.k, (100 - view.y) / view.k);
  const back = zoomAt(next, 200, 100, 1 / 1.5);
  for (const part of ['x', 'y', 'k']) close(back[part], view[part]);
});

test('zoom ends at a smallest and a largest size, and does not move there', () => {
  let view = { x: 0, y: 0, k: 1 };
  for (let i = 0; i < 50; i++) view = zoomAt(view, 10, 10, 2);
  assert.deepEqual(zoomAt(view, 300, 10, 2), view);
  for (let i = 0; i < 50; i++) view = zoomAt(view, 10, 10, 0.5);
  assert.ok(view.k > 0);
});

test('fit: every dot is inside, with room around, in any window', () => {
  const all = dots([-500, 0, 14], [900, 40], [0, -3000], [20, 100]);
  for (const [width, height] of [[460, 650], [2200, 1300], [200, 160]]) {
    const view = fitView(all, width, height);
    all.x.forEach((x, i) => {
      const [sx, sy] = [x * view.k + view.x, all.y[i] * view.k + view.y];
      const r = all.radii[i] * view.k;
      assert.ok(sx - r >= 0 && sx + r <= width && sy - r >= 0 && sy + r <= height, `${width}: ${sx} ${sy}`);
    });
  }
  assert.deepEqual(fitView(dots(), 100, 50), { x: 50, y: 25, k: 1 });
  assert.equal(fitView(dots([7, 7]), 800, 600).k, 2, 'one dot does not fill the window');
});

test('hit: the dot under the pointer, the nearer of two, and a small one from beside it', () => {
  const all = dots([0, 0], [20, 0], [100, 100, 10]);
  const view = { x: 50, y: 50, k: 1 };
  assert.equal(dotAt(all, view, 52, 51), 0);
  assert.equal(dotAt(all, view, 61, 50), 1);
  assert.equal(dotAt(all, view, 150, 163), 2);
  assert.equal(dotAt(all, view, 150, 170), -1);
  assert.equal(dotAt(all, { x: 0, y: 0, k: 0.05 }, 5, 11), 2, 'far away it is larger than its share');
  assert.equal(dotAt(dots(), view, 0, 0), -1);
});

test('an arrow key goes to the nearest dot that way', () => {
  const all = dots([0, 0], [30, 5], [80, 0], [0, -40], [25, 60]);
  assert.equal(nextDot(all, 0, 'ArrowRight'), 1);
  assert.equal(nextDot(all, 1, 'ArrowRight'), 2);
  assert.equal(nextDot(all, 0, 'ArrowUp'), 3);
  assert.equal(nextDot(all, 0, 'ArrowDown'), 4);
  assert.equal(nextDot(all, 0, 'ArrowLeft'), -1);
});

test('a dot outside is brought inside, one that is inside moves nothing', () => {
  const view = { x: 0, y: 0, k: 2 };
  assert.deepEqual(showPoint(view, 100, 100, 800, 600), view);
  const next = showPoint(view, 1000, -50, 800, 600, 60);
  assert.deepEqual([1000 * 2 + next.x, -50 * 2 + next.y], [740, 60]);
  assert.deepEqual(panBy(view, 1, 2), { x: 1, y: 2, k: 2 });
});

test('labels cover no other label and no dot, and stay inside', () => {
  const list = Array.from({ length: 120 }, (_, i) => ({ i, x: (i * 53) % 400, y: (i * 97) % 300, r: 4, w: 60 }));
  const placed = placeLabels(list, list, 400, 300);
  assert.ok(placed.length > 10);
  const boxes = placed.map(({ i, x, y }) => ({ i, l: x - 30, r: x + 30, t: y - 7, b: y + 7 }));
  const meet = (a, b) => a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t;
  boxes.forEach((a, n) => {
    assert.ok(a.l >= 0 && a.r <= 400 && a.t >= 0 && a.b <= 300);
    for (const b of boxes.slice(0, n)) assert.ok(!meet(a, b));
    for (const d of list) if (d.i !== a.i) assert.ok(!meet(a, { l: d.x - 4, r: d.x + 4, t: d.y - 4, b: d.y + 4 }));
  });
  assert.deepEqual(placeLabels([{ i: 7, x: 100, y: 100, r: 4, w: 60 }], [], 400, 300), [{ i: 7, x: 100, y: 114 }]);
  assert.deepEqual(placeLabels([list[0]], [], 400, 300), [], 'none that is cut off at the edge');
  const dense = Array.from({ length: 400 }, (_, i) => ({ i: i + 1, x: (i % 20) * 10, y: Math.floor(i / 20) * 10, r: 4 }));
  const open = { i: 0, x: 100, y: 100, r: 4, w: 60 };
  assert.equal(placeLabels([open], dense, 400, 300).length, 0);
  assert.equal(placeLabels([{ ...open, isSure: true }], dense, 400, 300).length, 1, 'the open note always has its name');
});

test('a dot never gets too small to be seen', () => {
  assert.ok(dotSize(4, 0.02) > 1.5);
  assert.ok(dotSize(4, 4) < 16, 'and grows more slowly than the picture');
});
