'use strict';
// Every field of a form with two columns has the label beside it as its name.
// public/field-names.js as it ships, in a small page.

const test = require('node:test');
const assert = require('node:assert/strict');

const { nameFields } = require('../public/field-names');
const { keyPage } = require('../test-support/key-page');

function row(page, form, text) {
  const el = page.make('div', { parent: form, className: 'settings-field' });
  const label = page.make('span', { parent: el, className: 'settings-label', text });
  const about = page.make('div', { parent: el, className: 'settings-description', text: `About ${text}` });
  return { el, label, about };
}

test('a field, and the check box of a switch without a word of its own, get the label and the description', () => {
  const page = keyPage();
  const form = page.make('form');
  const theme = row(page, form, 'Theme');
  const select = page.make('select', { parent: theme.el });
  const chrome = row(page, form, 'Chrome');
  const box = page.make('input', { parent: page.make('label', { parent: chrome.el }) });
  nameFields(form);
  for (const [el, { label, about }] of [[select, theme], [box, chrome]]) {
    assert.ok(label.id);
    assert.equal(el.getAttribute('aria-labelledby'), label.id);
    assert.equal(el.getAttribute('aria-describedby'), about.id);
  }
  assert.notEqual(theme.label.id, chrome.label.id);
});

test('a name of its own stays, and "Use global default" says of which field', () => {
  const page = keyPage();
  const form = page.make('form');
  const { el, label } = row(page, form, 'Chrome');
  const named = page.make('input', { parent: el, attrs: { 'aria-label': 'Port' } });
  const timed = page.make('input', { parent: page.make('label', { parent: el, text: 'at' }) });
  const global = page.make('input', { parent: page.make('label', { parent: el, text: 'Use global default' }), className: 'use-global-cb' });
  nameFields(form);
  assert.equal(named.getAttribute('aria-labelledby'), null);
  assert.deepEqual([timed.getAttribute('aria-labelledby'), timed.getAttribute('aria-describedby')], [null, null]);
  assert.deepEqual([global.getAttribute('aria-labelledby'), global.getAttribute('aria-describedby')], [null, label.id]);
});
