'use strict';
// public/typed-kept.js: a field that opens with a text from before says so, and an Enter that
// comes with it sends nothing. And keepFields of dialogs.js, which knows what was changed since.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { cut } = require('../test-support/source-cut');
const { keyPage } = require('../test-support/key-page');
const { typedDrafts } = require('../test-support/typed-drafts');

function boot(drafts = typedDrafts()) {
  const page = keyPage();
  let ms = 1000;
  const context = vm.createContext({ ...page.globals, performance: { now: () => ms } });
  context.window.TypedDrafts = drafts;
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/typed-kept.js'), 'utf8') + cut('public/dialogs.js', 'function keepFields(', 'const LEAVE_START'), context);
  const box = page.document.createElement('div');
  const field = page.document.createElement('textarea');
  box.append(field);
  page.document.body.append(box);
  const sent = [];
  field.addEventListener('keydown', (e) => { if (e.key === 'Enter') sent.push(field.value); });
  return { context, field, box, sent, wait: (by) => { ms += by; }, enter: () => page.dispatch(field, { type: 'keydown', key: 'Enter' }), input: () => page.dispatch(field, { type: 'input' }), line: () => box.querySelector('.typed-kept')?.textContent };
}

test('the line stands there until the first key, and an empty field has none', () => {
  const h = boot();
  h.context.window.KeptText.mark(h.field);
  assert.equal(h.line(), undefined);
  h.field.value = 'mend the wall';
  h.context.window.KeptText.mark(h.field);
  assert.equal(h.line(), 'You typed this before and did not send it.');
  assert.match(h.field.getAttribute('aria-describedby'), /^typed-kept-/);
  h.input();
  assert.equal(h.line(), undefined);
});

test('an Enter within a moment sends nothing, a later one does', () => {
  const h = boot();
  h.field.value = 'mend the wall';
  h.context.window.KeptText.mark(h.field);
  h.wait(100);
  h.enter();
  assert.deepEqual(h.sent, []);
  h.wait(600);
  h.enter();
  assert.deepEqual(h.sent, ['mend the wall']);
});

test('a dialog says when what is saved was changed since the text was typed, also after a second look', () => {
  const drafts = typedDrafts();
  const open = (saved) => {
    const h = boot(drafts);
    h.field.value = saved;
    h.kept = h.context.keepFields(h.box, 'prompt:7', { texts: () => ({ text: h.field.value }), put: (kept) => { h.field.value = kept.text; }, field: h.field, isSaved: true, isThere: true });
    return h;
  };
  const first = open('go');
  first.field.value = 'go on';
  drafts.keep('prompt:7', { text: 'go on', was: 1 }); // of another text than 'go'
  assert.match(open('go').line(), /What is saved has changed since/);
  first.input();
  const same = open('go');
  assert.equal(same.line(), 'You typed this before and did not save it.');
  assert.equal(same.field.value, 'go on');
  assert.match(open('stop').line(), /has changed since/);
});
