'use strict';
// The find bar of a terminal: what it says about the matches, and the mark of
// the one Next went to.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');

const MANAGER = 'public/terminal-manager.js';
const find = load(cut(MANAGER, 'const MAX_MATCHES = ', '// Create an xterm instance, wire up IPC,'), { file: MANAGER });

test('it says which match of how many, and that there is none', () => {
  assert.equal(find.matchCountText('boat', 1, 30), '2 of 30');
  assert.equal(find.matchCountText('boat', -1, 0), 'No matches');
  assert.equal(find.matchCountText('boat', -1, 5), '5');
  assert.equal(find.matchCountText('boat', -1, 1000), '1000+');
  assert.equal(find.matchCountText('', -1, 0), '');
});

/** A terminal of 10 columns with this selected, in cells from 0; end is behind the last one. */
function withSelection(start, end) {
  const marks = [];
  const order = [];
  const terminal = {
    cols: 10,
    buffer: { active: { baseY: 100, cursorY: 5 } },
    getSelectionPosition: () => start && { start, end },
    registerMarker: (offset) => ({ line: 105 + offset, dispose: () => order.push('marker') }),
    registerDecoration({ marker, x, width, layer }) { marks.push([marker.line, x, width, layer]); return { dispose: () => order.push('decoration') }; },
  };
  return { terminal, marks, order };
}

test('the current match is coloured above the selection, on every row it is on', () => {
  const one = withSelection({ x: 2, y: 40 }, { x: 8, y: 40 });
  find.markCurrentMatch(one.terminal)();
  assert.deepEqual(one.marks, [[40, 2, 6, 'top']]);
  // xterm cannot find a decoration to take away once its marker is gone.
  assert.deepEqual(one.order, ['decoration', 'marker']);
  const wrapped = withSelection({ x: 7, y: 40 }, { x: 4, y: 42 });
  find.markCurrentMatch(wrapped.terminal);
  assert.deepEqual(wrapped.marks, [[40, 7, 3, 'top'], [41, 0, 10, 'top'], [42, 0, 4, 'top']]);
  const toTheEdge = withSelection({ x: 4, y: 40 }, { x: 0, y: 41 });
  find.markCurrentMatch(toTheEdge.terminal);
  assert.deepEqual(toTheEdge.marks, [[40, 4, 6, 'top']]);
  const none = withSelection(null);
  find.markCurrentMatch(none.terminal)();
  assert.deepEqual(none.marks, []);
});
