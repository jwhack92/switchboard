'use strict';
// A scroll without a selection asks for the usual drawing, not for one of its
// own (public/terminal-draw.js). xterm has these services only in a page, so
// here is a stand-in with the same names. That the real one has them is checked
// in the smoke run (scripts/smoke/more.js).

const test = require('node:test');
const assert = require('node:assert/strict');

const { attach } = require('../public/terminal-draw');

function terminal({ rows = 24 } = {}) {
  const calls = [];
  const model = { finalSelectionStart: undefined, finalSelectionEnd: undefined };
  const drawn = { start: undefined, end: undefined, columnSelectMode: false };
  const own = { refresh(...args) { calls.push(['selection', this === own, ...args]); }, _model: model };
  return {
    rows, calls, model, drawn,
    _core: { _selectionService: own, _renderService: { _selectionState: drawn, refreshRows: (from, to) => calls.push(['rows', from, to]) } },
    scroll() { this._core._selectionService.refresh(); },
  };
}

test('without a selection all rows are asked for in the usual way', () => {
  const t = terminal();
  assert.equal(attach(t), true);
  t.scroll();
  t.rows = 10;
  t.scroll();
  assert.deepEqual(t.calls, [['rows', 0, 23], ['rows', 0, 9]]);
});

test('a selection is drawn by xterm, and so is taking it away', () => {
  const t = terminal();
  attach(t);
  t.model.finalSelectionStart = [2, 3];
  t.model.finalSelectionEnd = [5, 3];
  t._core._selectionService.refresh(true);
  t.drawn.start = [2, 3]; // drawn since
  t.drawn.end = [5, 3];
  t.model.finalSelectionStart = t.model.finalSelectionEnd = undefined;
  t.scroll();
  assert.deepEqual(t.calls, [['selection', true, true], ['selection', true]], 'the mark on the screen would stay otherwise');
  t.drawn.start = t.drawn.end = undefined;
  t.scroll();
  assert.deepEqual(t.calls.at(-1), ['rows', 0, 23]);
});

test('a click that began a selection counts as one', () => {
  const t = terminal();
  attach(t);
  t.model.finalSelectionStart = [2, 3];
  t.scroll();
  assert.equal(t.calls[0][0], 'selection');
});

test('an xterm that looks other than expected is left as it is', () => {
  for (const spoil of [
    (t) => { delete t._core; },
    (t) => { delete t._core._selectionService; },
    (t) => { delete t._core._selectionService._model; },
    (t) => { delete t._core._renderService._selectionState; },
    (t) => { delete t._core._renderService.refreshRows; },
    (t) => { delete t.model.finalSelectionEnd; },
  ]) {
    const t = terminal();
    const refresh = t._core._selectionService?.refresh;
    spoil(t);
    assert.equal(attach(t), false);
    assert.equal(t._core?._selectionService?.refresh, t._core?._selectionService && refresh);
  }
});

test('a terminal that nobody sees is drawn when it is seen, also with a renderer it gets later', () => {
  const t = terminal();
  const drawn = [];
  const dom = () => ({ _widthCache: {}, renderRows(...rows) { drawn.push([this === t.now, ...rows]); } });
  const render = Object.assign(t._core._renderService, { _renderer: { value: dom() }, setRenderer(next) { this._renderer.value = next; }, _renderRows(...rows) { this._renderer.value.renderRows(...rows); } });
  let seen = false;
  t.element = { checkVisibility: () => seen };
  attach(t);
  render._renderer.value.renderRows(0, 23);
  assert.deepEqual([drawn, t.calls], [[], [['rows', 0, 23]]], 'the usual drawing waits by itself');
  render.setRenderer(t.now = dom());
  render._renderer.value.renderRows(0, 23);
  assert.equal(drawn.length, 0);
  seen = true;
  render._renderer.value.renderRows(3, 5);
  assert.deepEqual(drawn, [[true, 3, 5]]);

  // The usual drawing waits by itself while nobody sees the terminal: it asks for no layout.
  let asked = 0;
  t.element.checkVisibility = () => { asked++; return true; };
  render._renderRows(1, 2);
  assert.deepEqual([drawn.at(-1), asked], [[true, 1, 2], 0]);
  render._renderer.value.renderRows(0, 1);
  assert.equal(asked, 1, 'all else does');

  const webgl = { renderRows() {} };
  const { renderRows } = webgl;
  render.setRenderer(webgl);
  assert.equal(webgl.renderRows, renderRows, 'the one with WebGL measures nothing');
});
