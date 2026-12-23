'use strict';
// A terminal has the same columns with a WebGL context and without (public/same-cell.js).
// The parts of xterm are fakes that compute as xterm 6 does; both formulas are its own.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createSameCell } = require('../public/same-cell');
const { cut, load } = require('../test-support/source-cut');

const WIDTH = 1023;

/** A terminal with one of the two drawings. font: the width of its letters. */
function terminal({ font = 6.6, dpr = 1, webgl = false, cols = 80 } = {}) {
  const letters = { width: font, height: 14 };
  const browser = { dpr };
  const cell = { width: 0, height: 14 };
  const size = {
    width: 0, height: 0, changes: 0,
    _measureStrategy: { measure: () => letters },
    measure() {
      const { width, height } = this._measureStrategy.measure();
      if (width === this.width && height === this.height) return;
      Object.assign(this, { width, height });
      this.changes++;
      draw();
    },
  };
  const one = { cols, _core: { _charSizeService: size, _coreBrowserService: browser, _renderService: { dimensions: { css: { cell } } } } };
  function draw() {
    cell.width = webgl ? Math.floor(size.width * browser.dpr) / browser.dpr : Math.round(size.width * browser.dpr * one.cols / browser.dpr) / one.cols;
  }
  const fitAddon = { proposeDimensions: () => ({ cols: Math.floor((one.width || WIDTH) / cell.width), rows: 40 }) };
  size.measure();
  return {
    terminal: one, fitAddon, size, cell, letters,
    fit() { one.cols = fitAddon.proposeDimensions().cols; draw(); return one.cols; },
    draw(isWebgl) { webgl = isWebgl; draw(); },
    scale(to) { browser.dpr = to; size.measure(); draw(); },
  };
}

function boot(entries) {
  const refitted = [];
  const same = createSameCell({ entries: () => entries, refit: (entry) => refitted.push(entry) });
  for (const { terminal: one, fitAddon } of entries) assert.equal(same.attach(one, fitAddon), true);
  return { same, refitted };
}

test('a terminal has the same columns with a context and without, at each scaling and width of the pane', () => {
  for (const dpr of [1, 1.1, 1.25, 1.5, 1.75, 2, 3]) {
    for (const font of [6.6, 7.03125, 7.7, 8.4375, 9.35]) {
      const plain = terminal({ font, dpr });
      const webgl = terminal({ font, dpr, webgl: true });
      const untouched = terminal({ font, dpr, webgl: true });
      boot([plain, webgl]).same.start();
      for (let width = 300; width < 2600; width += 7) {
        for (const one of [plain, webgl, untouched]) one.terminal.width = width;
        const wanted = untouched.fit();
        assert.deepEqual([plain.fit(), webgl.fit()], [wanted, wanted], `${font} px at ${dpr}, a pane of ${width} px`);
      }
      assert.equal(webgl.cell.width, untouched.cell.width, 'the WebGL drawing is as it was');
    }
  }
});

test('without WebGL nothing changes', () => {
  const one = terminal();
  const before = [one.cell.width, one.fit()];
  boot([one]);
  one.size.measure();
  assert.deepEqual([one.cell.width, one.fit(), one.size.changes], [...before, 1]);
});

test('a context that goes and comes, another scaling and another font: no other columns by that', () => {
  const one = terminal({ webgl: true });
  const { same } = boot([one]);
  same.start();
  const cols = one.fit();
  for (const webgl of [false, true, false]) { one.draw(webgl); assert.equal(one.fit(), cols); }
  const other = terminal({ webgl: true });
  for (const [dpr, font] of [[1.25, 6.6], [1.25, 7.15], [1, 7.15], [1.5, 6.6]]) {
    for (const each of [one, other]) { each.letters.width = font; each.scale(dpr); }
    assert.equal(one.fit(), other.fit(), `${font} px at ${dpr}`);
  }
});

test('only the first context starts it; those that had a size are fitted again, and one that comes later has it at once', () => {
  const shown = Object.assign(terminal(), { fitted: true });
  const waiting = terminal();
  const { same, refitted } = boot([shown, waiting]);
  same.start();
  same.start();
  assert.deepEqual(refitted, [shown]);
  assert.deepEqual([shown.size.changes, waiting.size.changes], [2, 2]);
  const late = terminal();
  same.attach(late.terminal, late.fitAddon);
  assert.equal(late.fit(), 170);
});

test('the console of a session starts with the columns it keeps, also that of the first one, which brings the first context', () => {
  const [first, second] = [terminal(), terminal()].map((one, i) => Object.assign(one, { session: { sessionId: `s${i}` } }));
  const { same, refitted } = boot([first, second]);
  const file = 'public/terminal-manager.js';
  const { sizeToStartWith } = load(cut(file, 'function safeFit(', '/** What safeFit() reads') + cut(file, 'function sizeToStartWith(', '/** Its console has started'), { file, globals: {
    openSessions: new Map([['s0', first], ['s1', second]]), isPaneShown: () => true, terminalFont: null,
    webglPool: { reveal(entry) { if (entry === first) entry.draw(true); same.start(); } }, // no context is left for the second
    measureFit: ({ fitAddon }) => fitAddon.proposeDimensions(),
    applyFit: (entry) => { entry.fit(); entry.fitted = true; },
  } });
  for (const entry of [first, second]) {
    assert.equal(sizeToStartWith(entry).cols, 170);
    for (const webgl of [true, false]) { entry.draw(webgl); assert.equal(entry.fit(), 170, 'no second size by a context that comes or goes'); }
  }
  assert.deepEqual(refitted, []);
});

test('the drawing keeps the cell it has, and a cell with more room between the letters is left alone', () => {
  const one = terminal({ dpr: 1.25, cols: 159 });
  boot([one]).same.start();
  const drawn = one.cell.width;
  one.fitAddon.proposeDimensions();
  assert.equal(one.cell.width, drawn);
  one.cell.width += 1; // letterSpacing
  assert.equal(one.fitAddon.proposeDimensions().cols, Math.floor(WIDTH / one.cell.width));
});

test('another xterm is left as it is', () => {
  const measure = () => ({ width: 6.6, height: 14 });
  const { same } = boot([]);
  for (const core of [undefined, {}, { _charSizeService: { measure } }, { _charSizeService: { measure, _measureStrategy: { measure } } }]) {
    const fitAddon = { proposeDimensions: measure };
    assert.equal(same.attach({ _core: core }, fitAddon), false);
    assert.equal(fitAddon.proposeDimensions, measure);
    if (core?._charSizeService?._measureStrategy) assert.equal(core._charSizeService._measureStrategy.measure, measure);
  }
  same.start();
});
