'use strict';
// public/away-answer.js: the button for the whole answer, and what it does when the session goes on meanwhile.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { load } = require('../test-support/source-cut');

/** As much of an element as the file uses. */
function element(tag, className, text = '') {
  const attributes = new Map();
  return {
    tag, className, textContent: text, hidden: false, kids: [], listeners: {},
    setAttribute: (name, value) => attributes.set(name, value), getAttribute: (name) => attributes.get(name), hasAttribute: (name) => attributes.has(name), removeAttribute: (name) => attributes.delete(name),
    scrollIntoView() { this.brought = (this.brought || 0) + 1; },
    addEventListener(name, fn) { this.listeners[name] = fn; }, append(...kids) { this.kids.push(...kids); }, replaceChildren() { this.kids = []; this.html = ''; },
    hasChildNodes() { return !!(this.html || this.kids.length); }, set innerHTML(html) { this.html = html; }, querySelectorAll: () => [],
  };
}

function boot() {
  const document = { activeElement: null, addEventListener: (name, fn) => { at.slid = fn; } };
  const at = { document, opened: 0, replies: [], short: element('div') };
  const window = {};
  load(fs.readFileSync(path.join(__dirname, '../public/away-answer.js'), 'utf8'), { file: 'public/away-answer.js', globals: { window, document, AbortSignal, makeEl: element, needEditor: async () => '', renderJsonlText: (text) => `<p>${text}</p>` } });
  const view = window.AwayAnswer.create({ short: at.short, read: () => new Promise((resolve) => at.replies.push(resolve)), opened: () => { at.opened++; } });
  view.offer(true, 'Gate');
  return Object.assign(at, view, { press: () => view.button.listeners.click(), stands: () => [view.button.textContent, view.whole.hidden, at.short.hidden, view.button.hidden] });
}

test('it is read once, and Less and back need no second reading', async () => {
  const at = boot();
  const pressed = at.press();
  at.replies[0]({ text: 'all', isCut: true });
  await pressed;
  assert.deepEqual([at.stands(), at.whole.html, at.whole.kids.length, at.opened], [['Less', false, true, false], '<p>all</p>', 1, 1]);
  await at.press();
  assert.deepEqual(at.stands(), ['Whole answer', true, false, false]);
  assert.equal(at.button.brought, 1, 'the button is in view after Less');
  at.slid();
  assert.equal(at.button.brought, 1, 'the keyboard is somewhere else');
  at.document.activeElement = at.button;
  at.slid();
  assert.equal(at.button.brought, 2, 'and once more when the page still slid on');
  await at.press();
  assert.deepEqual([at.stands()[0], at.replies.length], ['Less', 1]);
});

test('an answer that is open stays when the session goes on, and the next one is read anew after Less', async () => {
  const at = boot();
  const pressed = at.press();
  at.replies[0]({ text: 'old' });
  await pressed;
  at.offer(true, 'Gate');
  assert.deepEqual([at.stands()[0], at.whole.html], ['Less', '<p>old</p>']);
  await at.press();
  assert.equal(at.whole.hasChildNodes(), false);
  const again = at.press();
  at.replies[1]({ text: 'new' });
  await again;
  assert.equal(at.whole.html, '<p>new</p>');
  at.offer(false, 'Gate');
  await at.press();
  assert.equal(at.button.hidden, true, 'the new one has no more than its first lines');
});

test('a reply that comes after a second press or after other lines shows nothing', async () => {
  for (const leave of [(at) => at.press(), (at) => at.offer(true, 'Gate')]) {
    const at = boot();
    const pressed = at.press();
    leave(at);
    at.replies[0]({ text: 'late' });
    await pressed;
    assert.deepEqual([at.stands(), at.opened, at.button.hasAttribute('aria-busy')], [['Whole answer', true, false, false], 0, false]);
  }
});

test('one that cannot be read says so and is not taken for read', async () => {
  const at = boot();
  const pressed = at.press();
  at.replies[0]({ error: 'it is locked' });
  await pressed;
  assert.deepEqual([at.short.textContent, at.opened, at.whole.hidden], ['The answer cannot be read: it is locked', 0, true]);
});
