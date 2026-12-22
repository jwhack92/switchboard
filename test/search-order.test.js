'use strict';
// public/search-order.js: the list while a search is on.

const test = require('node:test');
const assert = require('node:assert/strict');
globalThis.WORKTREE_PATH = require('../public/worktree-groups').WORKTREE_PATH;
const order = require('../public/search-order');
const { cut } = require('../test-support/source-cut');

const of = (...ids) => ids.map((sessionId) => ({ sessionId }));

test('sessions and folders stand where the search put them; a worktree takes its project with it', () => {
  order.set(['tide', 'b', 'part', 'a'], (id) => (id === 'part' ? 'row' : id));
  assert.deepEqual(order.sessions(of('a', 'row', 'unknown', 'b')).map((s) => s.sessionId), ['b', 'row', 'a', 'unknown']);
  const sessions = { '/w/one': of('a'), '/w/two': of('b'), '/w/none': [], '/w/three': [], '/w/three/.claude/worktrees/x': of('tide') };
  assert.deepEqual(order.folders(['/w/none', '/w/one', '/w/two', '/w/three', '/w/three/.claude/worktrees/x'], (path) => sessions[path]),
    ['/w/three', '/w/three/.claude/worktrees/x', '/w/two', '/w/one', '/w/none']);
  assert.equal(order.isOn(), true);
  order.set(null);
  assert.equal(order.isOn(), false);
});

test('the list goes by it only while a search is on', () => {
  assert.match(cut('public/sidebar.js', 'function renderProjects(', 'const newSortedOrder'), /SearchOrder\?\.isOn\(\) \? window\.SearchOrder\.folders/);
  assert.match(cut('public/list-views.js', 'function sorted(', 'const rows ='), /SearchOrder\?\.isOn\(\)/);
});
