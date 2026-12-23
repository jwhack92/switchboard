'use strict';
// How often a character is measured (public/terminal-widths.js). Each time the browser lays
// out the page, so the layouts are counted here, not the milliseconds. xterm's own list
// exists only in a page: the stand-in does what its WidthCache does.

const test = require('node:test');
const assert = require('node:assert/strict');

const FILE = require.resolve('../public/terminal-widths');

/** A page that notes when it had to lay out: at the first question after a change. */
function page() {
  const at = { layouts: 0, isDirty: true, shown: true, widthOf: (text) => (text[0] === 'W' ? 9 : 7) };
  class Element {
    constructor(kind) { this.kind = kind; this.children = []; this.text = ''; }
    set textContent(text) { this.text = text; at.isDirty = true; }
    get offsetWidth() {
      if (at.isDirty) { at.layouts++; at.isDirty = false; }
      return at.shown ? at.widthOf(this.text, this.kind) * this.text.length : 0;
    }
    cloneNode() { return new Element(this.kind); }
    appendChild(el) { el.parentNode = this; this.children.push(el); at.isDirty = true; }
    remove() { this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1); }
  }
  class WidthCache {
    constructor({ font = 'mono', size = 12 } = {}) {
      Object.assign(this, { _font: font, _fontSize: size, _weight: 'normal', _weightBold: 'bold' });
      this.helpers = new Element();
      this._container = new Element();
      this.helpers.appendChild(this._container);
      this._measureElements = [0, 1, 2, 3].map((kind) => new Element(kind));
    }
    _measure(c, variant) {
      const el = this._measureElements[variant];
      el.textContent = c.repeat(32);
      return el.offsetWidth / 32;
    }
  }
  delete require.cache[FILE]; // its lists belong to one page
  return { at, WidthCache, share: require(FILE).share };
}

const TEXT = [...'const boat = harbor(42); // ─│╭╮ é ✓'].filter((c) => c !== ' ');

test('the usual characters take two layouts, whatever the number of terminals', () => {
  const { at, WidthCache, share } = page();
  for (let i = 0; i < 14; i++) {
    const cache = new WidthCache();
    assert.equal(share(cache), true);
    for (const c of TEXT) for (const variant of [0, 1]) assert.equal(cache._measure(c, variant), 7);
  }
  // é in bold is not among the usual ones.
  assert.equal(at.layouts, 3);
});

test('a width is the one xterm would have measured, for each variant', () => {
  const { at, WidthCache, share } = page();
  at.widthOf = (text, kind) => text.codePointAt(0) + kind / 4;
  const own = Object.fromEntries(['a', 'W', '─', '日'].flatMap((c) => [0, 1, 2, 3].map((v) => [c + v, new WidthCache()._measure(c, v)])));
  const cache = new WidthCache();
  share(cache);
  for (const [key, width] of Object.entries(own)) assert.equal(cache._measure(key.slice(0, -1), Number(key.at(-1))), width, key);
});

test('another font, size or scaling has widths of its own', () => {
  const { at, WidthCache, share } = page();
  share(new WidthCache());
  assert.equal(new WidthCache()._measure('a', 0), 7);
  at.widthOf = () => 11;
  assert.equal(new WidthCache()._measure('a', 0), 7);
  assert.equal(new WidthCache({ size: 14 })._measure('a', 0), 11);
  assert.equal(new WidthCache({ font: 'other' })._measure('a', 0), 11);
  const before = globalThis.devicePixelRatio;
  try {
    globalThis.devicePixelRatio = 1.5;
    assert.equal(new WidthCache()._measure('a', 0), 11);
  } finally { if (before === undefined) delete globalThis.devicePixelRatio; else globalThis.devicePixelRatio = before; }
});

test('a font that comes later than its name: the widths of the one before are not kept', () => {
  const { at, WidthCache, share } = page();
  const before = new WidthCache();
  share(before);
  for (const c of 'Wab') assert.equal(before._measure(c, 0), c === 'W' ? 9 : 7);
  at.widthOf = (text) => (text[0] === 'W' ? 12 : 10);
  // As xterm does for each list it begins: W is the first one it asks for.
  const after = new WidthCache();
  for (const c of 'Wab') assert.equal(after._measure(c, 0), c === 'W' ? 12 : 10);
  assert.equal(after._measure('a', 1), 10);
  at.shown = false;
  at.isDirty = true;
  assert.equal(new WidthCache()._measure('W', 0), 12, 'without a place on the page it is the one that is known');
});

test('a width of 0, of a terminal that has no place on the page, is not kept', () => {
  const { at, WidthCache, share } = page();
  const cache = new WidthCache();
  share(cache);
  at.shown = false;
  assert.equal(cache._measure('a', 0), 0);
  at.shown = true;
  at.isDirty = true;
  assert.equal(cache._measure('a', 0), 7);
  assert.deepEqual(cache.helpers.children, [cache._container], 'nothing is left in the page');
});

test('an xterm that looks other than expected is left as it is', () => {
  const { share } = page();
  class Other { measure() {} }
  class NoPlace { _measure() { return 5; } }
  const { _measure } = NoPlace.prototype;
  for (const cache of [undefined, null, {}, new Other(), new NoPlace()]) assert.equal(share(cache), false);
  assert.equal(NoPlace.prototype._measure, _measure);
});
