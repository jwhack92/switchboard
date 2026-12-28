'use strict';
// The rows of the Notes page that the arrow keys go through (public/plans-memory-view.js). A row
// out of view is not laid out, so asking each whether it is seen made a layout for each.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');

test('which rows there are is answered without a layout, for any number of them', () => {
  const asked = [];
  const row = () => new Proxy({ dataset: {} }, { get: (target, name) => { asked.push(name); return target[name]; } });
  const rows = Array.from({ length: 300 }, row);
  const page = load(cut('public/plans-memory-view.js', 'const memoryRows', 'function focusMemoryRow') + '\nthis.memoryRows = memoryRows;', {
    file: 'public/plans-memory-view.js',
    globals: { memoryContent: { querySelectorAll: (selector) => { assert.match(selector, /^\[data-row\]:not\(.*\.collapsed .*\)$/); return rows; } } },
  });
  assert.equal(page.memoryRows().length, 300);
  assert.deepEqual(asked, []);
});
