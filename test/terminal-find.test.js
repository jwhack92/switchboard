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

// --- After the terminal got narrower: a line keeps what is behind the edge ---

const { Terminal } = require('@xterm/xterm');
const { SearchAddon } = require('@xterm/addon-search');

test('what is behind the edge of a terminal that got narrower is not found, and all else is, in its place', async (t) => {
  const terminal = new Terminal({ cols: 40, rows: 6, allowProposedApi: true, windowsPty: { backend: 'winpty', buildNumber: 26200 } });
  t.after(() => terminal.dispose());
  // Without a page xterm selects nothing.
  let at = null;
  terminal.select = (x, y, width) => { at = { start: { x, y }, end: { x: x + width, y } }; };
  terminal.clearSelection = () => { at = null; };
  terminal.getSelectionPosition = () => at;
  const search = new SearchAddon();
  terminal.loadAddon(find.searchOnScreen(search));
  await new Promise((done) => terminal.write(`boat ${'x'.repeat(30)}boat\r\n${'x'.repeat(18)}boat\r\n${'y'.repeat(40)}yboat\r\nlast boat`, done));
  const counts = [];
  search.onDidChangeResults(({ resultCount }) => counts.push(resultCount));
  const rows = () => {
    const found = [];
    for (let i = 0; i < counts.at(-1); i++) {
      search.findNext('boat', { decorations });
      const { start, end } = terminal.getSelectionPosition();
      found.push(`${start.y}:${start.x}-${end.x}`);
    }
    return found.sort();
  };
  const decorations = { matchOverviewRuler: '#515C6A', activeMatchColorOverviewRuler: '#EAA549' };
  search.findNext('boat', { decorations });
  assert.deepEqual(rows(), ['0:0-4', '0:35-39', '1:18-22', '3:1-5', '4:5-9']);
  search.clearDecorations();
  terminal.resize(20, 6);
  search.findNext('boat', { decorations });
  assert.deepEqual(rows(), ['0:0-4', '3:1-5', '4:5-9'], 'one is cut by the edge, one is behind it');
  search.clearDecorations();
  terminal.resize(40, 6);
  search.findNext('boat', { decorations });
  assert.equal(counts.at(-1), 5, 'wider again, it is all there');
});
