'use strict';
// Where the dots of the notes graph go (public/note-graph-layout.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { createGraphLayout } = require('../public/note-graph-layout');

const run = (options) => {
  const layout = createGraphLayout({ links: [], radii: new Array(options.count).fill(5), ...options });
  for (let i = 0; i < 1000 && !layout.isSettled(); i++) layout.step();
  return layout;
};
const far = ({ x, y }, a, b) => Math.hypot(x[a] - x[b], y[a] - y[b]);
/** `groups` rings of `size` dots, each with a link to the next ring. */
function rings(groups, size) {
  const links = [];
  for (let g = 0; g < groups; g++) {
    for (let i = 0; i < size; i++) links.push(g * size + i, g * size + (i + 1) % size);
    if (g) links.push(g * size, (g - 1) * size);
  }
  return { count: groups * size, links };
}

test('the same notes give the same picture, to the last digit', () => {
  const a = run(rings(8, 12));
  const b = run(rings(8, 12));
  assert.deepEqual([...a.x], [...b.x]);
  assert.deepEqual([...a.y], [...b.y]);
});

test('it settles, and then stands still', () => {
  const layout = run(rings(4, 10));
  assert.ok(layout.isSettled());
  const [before, steps] = [[...layout.x], layout.steps()];
  layout.step();
  assert.deepEqual([[...layout.x], layout.steps()], [before, steps]);
});

test('no dots overlap, large ones either, and every place is a number', () => {
  const { count, links } = rings(30, 10);
  const radii = Array.from({ length: count }, (_, i) => 4 + i % 11);
  const layout = run({ count, links, radii });
  for (let a = 0; a < count; a++) {
    assert.ok(Number.isFinite(layout.x[a]) && Number.isFinite(layout.y[a]));
    for (let b = 0; b < a; b++) assert.ok(far(layout, a, b) >= radii[a] + radii[b], `${a} and ${b}`);
  }
});

test('linked dots are nearer than others', () => {
  const { count, links } = rings(6, 8);
  const layout = run({ count, links });
  let near = 0;
  for (let l = 0; l < links.length; l += 2) near += far(layout, links[l], links[l + 1]) / (links.length / 2);
  let all = 0;
  for (let a = 0; a < count; a++) for (let b = 0; b < a; b++) all += far(layout, a, b) / (count * (count - 1) / 2);
  assert.ok(near < all / 2, `${near} and ${all}`);
});

test('dots without links stay near', () => {
  const layout = run({ count: 100 });
  for (let i = 0; i < 100; i++) assert.ok(Math.hypot(layout.x[i], layout.y[i]) < 1000);
});

test('the open note is held in the middle', () => {
  const layout = run({ ...rings(2, 6), center: 7 });
  assert.deepEqual([layout.x[7], layout.y[7]], [0, 0]);
});

test('no dot, one dot, two dots', () => {
  assert.ok(run({ count: 0 }).isSettled());
  assert.ok(Number.isFinite(run({ count: 1 }).x[0]));
  const two = run({ count: 2, links: [0, 1], spacing: 40 });
  assert.ok(Math.abs(far(two, 0, 1) - 50) < 25, String(far(two, 0, 1)));
});

test('dots in one place part, and the tree does not divide forever', () => {
  const layout = createGraphLayout({ count: 40, links: [], radii: new Array(40).fill(5) });
  layout.x.fill(3);
  layout.y.fill(3);
  while (!layout.isSettled()) layout.step();
  for (let a = 0; a < 40; a++) for (let b = 0; b < a; b++) assert.ok(far(layout, a, b) > 9);
});
