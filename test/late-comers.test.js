'use strict';
// What comes late takes no place from what is there (public/late-comers.css). In the real
// app: scripts/smoke/late-comers.js. Here is what the page and the sheets say.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', 'public', file), 'utf8').replace(/\r/g, '');

test('in the status bar what is always there stands before the gap, and what comes and goes behind it', () => {
  const bar = /<div id="status-bar"[\s\S]*?<\/div>/.exec(read('index.html'))[0];
  const at = (id) => { const found = bar.indexOf(`id="${id}"`); assert.ok(found > 0, id); return found; };
  const gap = at('status-bar-gap');
  for (const id of ['saved-prompts-btn', 'help-btn', 'process-view-btn']) assert.ok(at(id) < gap, id);
  for (const id of ['status-bar-info', 'bar-notices', 'waiting-count-btn', 'status-bar-stop', 'status-bar-quota']) assert.ok(at(id) > gap, id);
  assert.ok(at('keep-awake-btn') > at('process-view-btn'), 'it comes and goes too, and stands behind those that stay');
  assert.match(read('late-comers.css'), /#status-bar-gap \{ display: block; flex: 1 1 0; \}/);
});

test('a list waits only while the pointer is on it, and is drawn when that leaves', () => {
  const [source] = /function waitsForPointer\(list\) \{[\s\S]*?\n\}/.exec(read('projects-view.js'));
  const drawn = [];
  const waits = new Function('refreshProjectViews', `${source}; return waitsForPointer;`)((how) => drawn.push(how));
  const list = { over: false, matches() { return this.over; }, onmouseleave: null };
  assert.equal(waits(null), false);
  assert.equal(waits(list), false);
  assert.equal(list.onmouseleave, null);
  list.over = true;
  assert.equal(waits(list), true);
  assert.deepEqual(drawn, []);
  list.onmouseleave();
  assert.deepEqual(drawn, [{ reason: 'sessions' }]);
  assert.equal(list.onmouseleave, null, 'once');
});

test('the line for who else works in the folder is there with the box for a commit, and not in a folder without changes', () => {
  // Weighed as the page does: what late-comers.css shows must not win over what calm-projects.css takes away.
  assert.match(read('late-comers.css'), /\.gd-commit:not\(\.gd-commit--rest\) \.gd-commit-sessions\[hidden\] \{ display: block; \}/);
  assert.match(read('calm-projects.css'), /\.gd-commit--rest > :not\(\.gd-commit-amend\) \{ display: none; \}/);
});
