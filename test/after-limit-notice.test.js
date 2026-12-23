'use strict';
// The keyboard around the notice after a limit (public/after-limit.js), in a page of a few elements.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function setup() {
  const h = { document: null, show: null };
  class El {
    constructor(text = '') { Object.assign(this, { textContent: text, hidden: false, children: [], heard: {}, isConnected: true }); }
    append(...list) { this.children.push(...list); }
    setAttribute() {}
    addEventListener(type, fn) { this.heard[type] = fn; }
    contains(el) { return el === this || this.children.some((one) => one.contains(el)); }
    /** from: what had the keyboard; null when it comes from another window. */
    focus(from = h.document.activeElement) {
      h.document.activeElement = this;
      if (h.region().contains(this)) h.region().heard.focusin({ target: this, relatedTarget: from });
    }
  }
  const body = new El();
  h.region = () => body.children[0];
  h.document = { body, activeElement: body, addEventListener() {}, getElementById: (id) => (id === 'bar-notices' ? body : null) };
  const window = { api: { onAfterLimit: (fn) => { h.show = fn; }, afterLimit: () => Promise.resolve(null) } };
  const ctx = { window, document: h.document, console, makeEl: (_tag, _name, text) => new El(text), sessionSignals: new Map(), sessionMap: new Map() };
  const file = path.join(__dirname, '..', 'public', 'after-limit.js');
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), ctx, { filename: file });
  h.terminal = new El();
  h.terminal.focus();
  h.buttons = () => h.region().children.slice(1);
  return h;
}

test('the keyboard goes back to the terminal when the notice goes, also after a look at another window', () => {
  const h = setup();
  h.show({ kind: 'over', count: 2 });
  h.buttons()[0].focus();
  h.buttons()[1].focus();
  h.buttons()[1].focus(null); // the user was in another window, and is back
  h.show(null);
  assert.equal(h.document.activeElement, h.terminal);
});

test('a notice that comes, changes and goes takes the keyboard from nobody', () => {
  const h = setup();
  for (const notice of [{ kind: 'over', count: 2 }, { kind: 'over', count: 1 }, { kind: 'again', untilMs: null, count: 1, goOn: 0 }, null]) {
    h.show(notice);
    assert.equal(h.document.activeElement, h.terminal);
  }
});
