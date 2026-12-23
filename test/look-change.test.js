'use strict';
// The terminals get the colors of another look (public/look-change.js): the one on screen
// at once, others on screen in a turn of their own, and a hidden one when it is shown.

const test = require('node:test');
const assert = require('node:assert/strict');
const { recolorTerminals } = require('../public/look-change');

const LIGHT = { background: '#fff', contrast: 4.5 };
const DARK = { background: '#000' };

function terminals(count, shown = () => true) {
  const all = Array.from({ length: count }, (_, i) => ({ terminal: { options: { theme: null, minimumContrastRatio: 1 } }, element: { style: {}, getClientRects: () => (shown(i) ? [1] : []) } }));
  const turns = [];
  const hidden = new Map(); // element: what runs when it is shown
  const how = { later: (run) => turns.push(run), whenShown: (elements, run) => { for (const element of elements) hidden.set(element, () => run(element)); return () => hidden.clear(); } };
  return { all, turns, hidden, how, dressed: (theme) => all.filter((one) => one.terminal.options.theme === theme).length };
}

test('the terminal on screen has the new colors at once, and each other one of the grid in a turn of its own', () => {
  const { all, turns, how, dressed } = terminals(14);
  recolorTerminals(() => all, LIGHT, all[5], how);
  assert.equal(all[5].terminal.options.theme, LIGHT);
  assert.equal(all[5].terminal.options.minimumContrastRatio, 4.5);
  for (let n = 1; n < 14; n++) {
    assert.equal(dressed(LIGHT), n);
    turns.shift()();
  }
  assert.equal(dressed(LIGHT), 14);
  assert.equal(turns.length, 0, 'nothing runs when all have them');
});

test('a hidden terminal is left alone until it is shown', () => {
  const { all, turns, hidden, how, dressed } = terminals(14, (i) => i === 0);
  recolorTerminals(() => all, LIGHT, all[0], how);
  while (turns.length) turns.shift()();
  assert.equal(dressed(LIGHT), 1);
  assert.ok(all.every((one) => one.element.style.backgroundColor === '#fff'));
  hidden.get(all[7].element)();
  assert.equal(all[7].terminal.options.theme, LIGHT);
  assert.equal(dressed(LIGHT), 2);
});

test('a newer look takes the place of the one before, and a terminal that has closed is left alone', () => {
  const { all, turns, hidden, how, dressed } = terminals(6, (i) => i < 4);
  let open = all;
  recolorTerminals(() => open, LIGHT, null, how);
  recolorTerminals(() => open, DARK, null, how);
  open = all.filter((_, i) => i !== 3 && i !== 5);
  while (turns.length) turns.shift()();
  for (const run of hidden.values()) run();
  assert.equal(dressed(DARK), 4);
  assert.equal(dressed(LIGHT), 0);
  assert.equal(all[3].terminal.options.theme, null);
  assert.equal(all[5].terminal.options.theme, null);
});
