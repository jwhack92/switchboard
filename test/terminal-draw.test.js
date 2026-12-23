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

  const webgl = { renderRows() {} };
  const { renderRows } = webgl;
  render.setRenderer(webgl);
  assert.equal(webgl.renderRows, renderRows, 'the one with WebGL measures nothing');
});

test('in the usual drawing the first terminal of a frame asks for all, before one of them has changed the page', (t) => {
  t.after(() => { delete globalThis.document; });
  const clock = globalThis.document = { timeline: { currentTime: 1 } };
  const said = [];
  const make = (name) => {
    const one = terminal();
    one.isHidden = false;
    one.element = { isConnected: true, checkVisibility: () => { said.push(`${name} asked`); return !one.isHidden; } };
    const renderer = { _widthCache: {}, renderRows() { said.push(`${name} drawn`); } };
    Object.assign(one._core._renderService, { _renderer: { value: renderer }, setRenderer() {}, _renderRows(...rows) { renderer.renderRows(...rows); } });
    attach(one);
    return one;
  };
  const [a, b] = [make('a'), make('b')];
  const frame = (at) => {
    said.length = 0;
    clock.timeline.currentTime = at;
    for (const one of [a, b]) one._core._renderService._renderRows(0, 5);
    return said.join(', ');
  };
  frame(2);
  assert.equal(frame(3), 'a asked, b asked, a drawn, b drawn');
  b.isHidden = true; // xterm does not know it yet
  b.calls.length = 0;
  assert.equal(frame(4), 'a asked, b asked, a drawn');
  assert.deepEqual(b.calls, [['rows', 0, 23]], 'it is drawn when it is seen again');
  b.isHidden = false;
  assert.equal(frame(5), 'a asked, b asked, a drawn, b drawn');
  b.element.isConnected = false; // closed: it is not kept
  said.length = 0;
  clock.timeline.currentTime = 6;
  a._core._renderService._renderRows(0, 5);
  assert.deepEqual(said, ['a asked', 'a drawn']);
});

// --- Output between the two marks of mode 2026, read by the real xterm ---

const { Terminal } = require('@xterm/xterm');

/** xterm without a page: its parser asks the stand-in for rows, which keeps them between the marks as xterm's own does. */
function reading({ rows = 24 } = {}) {
  const terminal = new Terminal({ cols: 40, rows, allowProposedApi: true });
  const asked = [];
  let held = null;
  const isBetween = () => terminal._core.coreService.decPrivateModes.synchronizedOutput;
  const kept = { flush() { const was = held; held = null; return was || undefined; } };
  terminal._core._selectionService = { refresh() {}, _model: { finalSelectionStart: undefined, finalSelectionEnd: undefined } };
  terminal._core._renderService = {
    _selectionState: { start: undefined, end: undefined }, _syncOutputHandler: kept, dispose() {},
    refreshRows(start, end) {
      if (isBetween()) { held = held ? { start: Math.min(held.start, start), end: Math.max(held.end, end) } : { start, end }; return; }
      const was = kept.flush();
      asked.push(was ? [Math.min(was.start, start), Math.max(was.end, end)] : [start, end]);
    },
  };
  return { terminal, asked, isBetween, write: (text) => new Promise((resolve) => terminal.write(text, resolve)) };
}
const [BEGIN, END] = ['\x1b[?2026h', '\x1b[?2026l'];
const LINES = Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\r\n');
const STATUS = '\r\x1b[2A\x1b[Jworking\r\n---\r\n>';
const rowsOf = (asked) => [Math.min(...asked.map(([start]) => start)), Math.max(...asked.map(([, end]) => end))];

test('a status line between the marks asks for its own lines, not for the screen', async () => {
  const t = reading();
  assert.equal(attach(t.terminal), true);
  await t.write(LINES);
  t.asked.length = 0;
  await t.write(BEGIN + STATUS + END);
  assert.deepEqual(rowsOf(t.asked), [17, 23], 'erased down to the end, as the text says');
  assert.equal(t.isBetween(), false);
});

test('without attach() it is the screen: when xterm does better by itself, this part can go', async () => {
  const t = reading();
  await t.write(LINES);
  t.asked.length = 0;
  await t.write(BEGIN + STATUS + END);
  assert.deepEqual(rowsOf(t.asked), [0, 23]);
});

test('what came in pieces is asked for at the second mark, and nothing before', async () => {
  const t = reading();
  attach(t.terminal);
  await t.write(LINES);
  t.asked.length = 0;
  await t.write(`${BEGIN}\x1b[3;1Hhigher up`);
  await t.write('\x1b[18;1Hfurther down');
  assert.deepEqual(t.asked, []);
  await t.write(END);
  assert.deepEqual(rowsOf(t.asked), [2, 19], 'also the line the cursor has left');
});

test('text that moves the screen up asks for all of it', async () => {
  const t = reading();
  attach(t.terminal);
  await t.write(`${LINES}\r\n\r\n\r\n\r\n`);
  t.asked.length = 0;
  await t.write(`${BEGIN}one more\r\n${END}`);
  assert.deepEqual(rowsOf(t.asked), [0, 23]);
});

test('for a reader who has scrolled up a line that is changed and then leaves the screen is drawn too', async () => {
  const t = reading();
  attach(t.terminal);
  await t.write(Array.from({ length: 60 }, (_, i) => `line ${i}`).join('\r\n'));
  t.terminal.scrollLines(-3);
  t.asked.length = 0;
  await t.write(`${BEGIN}\x1b[1;1Hchanged\x1b[24;1H\r\n\x1b[24;1Hnew${END}`);
  const { active } = t.terminal.buffer;
  const row = Array.from({ length: 24 }, (_, y) => active.getLine(active.viewportY + y).translateToString(true)).findIndex((text) => text.startsWith('changed'));
  assert.equal(row, 3);
  const [first, last] = rowsOf(t.asked);
  assert.ok(first <= row && last >= row, `asked for ${first} to ${last}`);
});

test('it still counts after a reset, and other modes and several in one are left to xterm', async () => {
  const t = reading();
  attach(t.terminal);
  t.terminal._core.coreService.reset(); // gives it new modes
  await t.write(LINES);
  t.asked.length = 0;
  await t.write(BEGIN + STATUS + END);
  assert.deepEqual([rowsOf(t.asked), t.isBetween()], [[17, 23], false]);
  await t.write('\x1b[?2004h\x1b[?2004l');
  assert.equal(t.terminal.modes.bracketedPasteMode, false);
  await t.write(`${BEGIN}\x1b[?2004h`);
  t.asked.length = 0;
  await t.write('\x1b[?2004;2026l');
  assert.deepEqual([t.terminal.modes.bracketedPasteMode, t.isBetween(), rowsOf(t.asked)], [false, false, [0, 23]]);
});

test('a terminal that is closed is let go of, also when nothing is drawn after it', (t) => {
  t.after(() => { delete globalThis.document; });
  globalThis.document = { timeline: { currentTime: 1000 } };
  let addon;
  const one = Object.assign(terminal(), { loadAddon: (given) => { addon = given; } });
  let asked = 0;
  one.element = { isConnected: true, checkVisibility: () => { asked++; return true; } };
  const renderer = { _widthCache: {}, renderRows() {} };
  Object.assign(one._core._renderService, { _renderer: { value: renderer }, setRenderer() {}, _renderRows(...rows) { renderer.renderRows(...rows); } });
  attach(one);
  one._core._renderService._renderRows(0, 5);
  one._core._renderService._renderRows(0, 5);
  assert.equal(asked, 1, 'it is on the list of this frame');
  addon.dispose();
  one._core._renderService._renderRows(0, 5);
  assert.equal(asked, 2, 'and is not any more');
});
