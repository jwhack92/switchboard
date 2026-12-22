'use strict';
// The keyboard in the Sessions list (public/sidebar-keys.js). What needs a page is
// a check of the smoke run ("the keyboard goes through the list").

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { placeFor } = require('../public/sidebar-keys');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', 'public', file), 'utf8');

test('Up, Down, Home and End stay inside the list; another key is nobody\'s', () => {
  const to = (key, at, n = 3) => placeFor({ key }, at, n);
  assert.deepEqual([to('ArrowDown', 0), to('ArrowDown', 2), to('ArrowUp', 2), to('ArrowUp', 0), to('Home', 2), to('End', 0)], [1, 2, 1, 0, 0, 2]);
  assert.equal(to('ArrowDown', -1), 0);
  assert.equal(to('x', 1), null);
  assert.equal(to('Home', -1, 0), null, 'an empty list');
});

test('the list keeps the keyboard over a redraw: asked before morphdom, given back after it, ahead of the terminal', () => {
  const js = read('sidebar.js');
  const at = ['SidebarKeys.remember()', 'SidebarKeys.dress(newSidebar)', 'morphdom(sidebarContent', 'if (keepKeyboard()) return;', '// Restore terminal focus'].map((s) => js.indexOf(s));
  assert.ok(at.every((n) => n > 0), String(at));
  assert.deepEqual(at, [...at].sort((a, b) => a - b));
});
