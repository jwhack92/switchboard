'use strict';
// The plans of the Notes page (plan-list.js), on real files.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createPlanList } = require('../plan-list');

function setup(t) {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-plans-')), 'plans');
  t.after(() => fs.rmSync(path.dirname(dir), { recursive: true, force: true }));
  const h = { dir, synced: [], fails: false };
  h.write = (name, text, at) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
    if (at) fs.utimesSync(path.join(dir, name), at, at);
  };
  h.list = createPlanList({ dir, sync: (rows) => { if (h.fails) throw new Error('busy'); h.synced.push(rows); }, log: { warn() {}, error() {} } });
  return h;
}

test('newest first, with the title of the text or the name of the file, and where it is', (t) => {
  const h = setup(t);
  assert.deepEqual(h.list(), [], 'no folder is no plan');
  h.write('calm-red-boat.md', '\n# Build a pier\ntext', new Date('2026-01-01T00:00:00Z'));
  h.write('old-blue-tide.md', 'no heading', new Date('2026-01-02T00:00:00Z'));
  h.write('notes.txt', '# no plan');
  assert.deepEqual(h.list(), [
    { filename: 'old-blue-tide.md', path: path.join(h.dir, 'old-blue-tide.md'), title: 'old-blue-tide', modified: '2026-01-02T00:00:00.000Z' },
    { filename: 'calm-red-boat.md', path: path.join(h.dir, 'calm-red-boat.md'), title: 'Build a pier', modified: '2026-01-01T00:00:00.000Z' },
  ]);
  assert.deepEqual(h.synced.at(-1).map((row) => [row.id, row.type, row.title, row.body]).sort(), [
    ['calm-red-boat.md', 'plan', 'Build a pier', '\n# Build a pier\ntext'], ['old-blue-tide.md', 'plan', 'old-blue-tide', 'no heading']]);
});

test('nothing is read or written again while no plan changed', (t) => {
  const h = setup(t);
  h.write('a.md', '# One', new Date('2026-01-01T00:00:00Z'));
  h.write('b.md', '# Two', new Date('2026-01-01T00:00:00Z'));
  h.list();
  const read = t.mock.method(fs, 'readFileSync');
  assert.deepEqual(h.list().map((plan) => plan.title).sort(), ['One', 'Two']);
  assert.deepEqual([read.mock.callCount(), h.synced.length], [0, 1]);
  read.mock.restore();
  h.write('a.md', '# Other', new Date('2026-01-03T00:00:00Z'));
  assert.equal(h.list()[0].title, 'Other');
  fs.rmSync(path.join(h.dir, 'b.md'));
  assert.deepEqual(h.list().map((plan) => plan.title), ['Other']);
  assert.deepEqual(h.synced.map((rows) => rows.length), [2, 2, 1]);
});

test('search rows that could not be written are written at the next look', (t) => {
  const h = setup(t);
  h.write('a.md', '# One');
  h.fails = true;
  assert.equal(h.list().length, 1);
  h.fails = false;
  h.list();
  assert.equal(h.synced.length, 1);
});
