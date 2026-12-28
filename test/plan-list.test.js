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
  const h = { dir, rows: new Map(), written: [], errors: [], fails: null };
  h.write = (name, text, at) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
    if (at) fs.utimesSync(path.join(dir, name), at, at);
  };
  const plans = createPlanList({
    dir, log: { warn: (text) => h.errors.push(text), error: (...text) => h.errors.push(text.join(' ')) },
    entryIds: () => [...h.rows.keys()], deleteRows: async (ids) => { await h.whileDeleting?.(); for (const id of ids) h.rows.delete(id); },
    writeRow: async (row) => { if (row.id === h.fails) throw new Error('busy'); h.rows.set(row.id, row); h.written.push(row.id); },
  });
  h.plans = plans;
  h.list = async () => { h.written = []; const all = await plans.list(); await plans.write(); return all; };
  h.titles = async () => (await h.list()).map((plan) => plan.title).sort();
  return h;
}

/** The disk refuses to read this one file. */
function lock(t, name) {
  const real = fs.promises.readFile;
  const mock = t.mock.method(fs.promises, 'readFile', async (file, ...rest) => {
    if (path.basename(file) === name) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
    return real.call(fs.promises, file, ...rest);
  });
  return () => mock.mock.restore();
}

test('newest first, with the title of the text or the name of the file, and where it is', async (t) => {
  const h = setup(t);
  assert.deepEqual(await h.list(), [], 'no folder is no plan');
  h.write('calm-red-boat.md', '\n# Build a pier\ntext', new Date('2026-01-01T00:00:00Z'));
  h.write('old-blue-tide.md', 'no heading', new Date('2026-01-02T00:00:00Z'));
  h.write('notes.txt', '# no plan');
  assert.deepEqual(await h.list(), [
    { filename: 'old-blue-tide.md', path: path.join(h.dir, 'old-blue-tide.md'), title: 'old-blue-tide', modified: '2026-01-02T00:00:00.000Z' },
    { filename: 'calm-red-boat.md', path: path.join(h.dir, 'calm-red-boat.md'), title: 'Build a pier', modified: '2026-01-01T00:00:00.000Z' },
  ]);
  assert.deepEqual([...h.rows.values()].map((row) => [row.id, row.type, row.title, row.body]).sort(), [
    ['calm-red-boat.md', 'plan', 'Build a pier', '\n# Build a pier\ntext'], ['old-blue-tide.md', 'plan', 'old-blue-tide', 'no heading']]);
});

test('only what changed is read and written again, and the rows of those that went are gone', async (t) => {
  const h = setup(t);
  h.rows.set('of-the-last-run.md', {});
  h.write('a.md', '# One');
  h.write('b.md', '# Two');
  assert.deepEqual(await h.titles(), ['One', 'Two']);
  assert.deepEqual([...h.rows.keys()].sort(), ['a.md', 'b.md']);
  const read = t.mock.method(fs.promises, 'readFile');
  assert.deepEqual(await h.titles(), ['One', 'Two']);
  assert.deepEqual([read.mock.callCount(), h.written], [0, []]);
  read.mock.restore();
  h.write('a.md', '# Other', new Date('2036-01-03T00:00:00Z'));
  assert.equal((await h.list())[0].title, 'Other');
  assert.deepEqual(h.written, ['a.md']);
  fs.rmSync(path.join(h.dir, 'b.md'));
  assert.deepEqual(await h.titles(), ['Other']);
  assert.deepEqual([...h.rows.keys()], ['a.md']);
});

test('a plan that another program holds keeps its title and its row, holds up no other, and is read later', async (t) => {
  const h = setup(t);
  h.write('a.md', '# One');
  h.write('b.md', '# Two');
  await h.list();
  h.write('a.md', '# One, changed');
  h.write('b.md', '# Two, changed');
  h.write('new.md', '# New');
  const open = lock(t, 'a.md');
  assert.deepEqual(await h.titles(), ['New', 'One', 'Two, changed']);
  assert.deepEqual([h.written.sort(), h.rows.get('a.md').title], [['b.md', 'new.md'], 'One']);
  open();
  assert.deepEqual(await h.titles(), ['New', 'One, changed', 'Two, changed']);
  assert.deepEqual(h.written, ['a.md']);
});

test('one that was never read is listed by the name of its file', async (t) => {
  const h = setup(t);
  h.write('calm-red-boat.md', '# One');
  lock(t, 'calm-red-boat.md');
  assert.deepEqual(await h.titles(), ['calm-red-boat']);
});

test('a folder that cannot be read is an error and not an empty list, and nothing is forgotten', async (t) => {
  const h = setup(t);
  h.write('a.md', '# One');
  await h.list();
  const real = fs.promises.readdir;
  const readdir = t.mock.method(fs.promises, 'readdir', async () => { throw Object.assign(new Error('no'), { code: 'EPERM' }); });
  await assert.rejects(h.list(), { code: 'EPERM' });
  assert.equal(h.rows.size, 1);
  readdir.mock.restore();
  assert.equal(fs.promises.readdir, real);
  assert.deepEqual([await h.titles(), h.written], [['One'], []]);
});

test('a plan that goes while the row of another is being deleted loses its row too', async (t) => {
  const h = setup(t);
  for (const name of ['a.md', 'b.md', 'c.md']) h.write(name, '# ' + name);
  await h.list();
  fs.rmSync(path.join(h.dir, 'a.md'));
  let isSecond = false;
  h.whileDeleting = async () => {
    if (isSecond) return;
    isSecond = true;
    fs.rmSync(path.join(h.dir, 'b.md'));
    await h.plans.list();
  };
  await h.list();
  await h.plans.write();
  assert.deepEqual([...h.rows.keys()], ['c.md']);
});

test('rows that could not be deleted are deleted at the next look', async (t) => {
  const h = setup(t);
  h.write('a.md', '# One');
  h.write('b.md', '# Two');
  await h.list();
  fs.rmSync(path.join(h.dir, 'a.md'));
  h.whileDeleting = async () => { throw new Error('busy'); };
  await h.list();
  assert.equal(h.rows.size, 2);
  h.whileDeleting = null;
  await h.list();
  assert.deepEqual([...h.rows.keys()], ['b.md']);
});

test('write() answers whether the search has all of them', async (t) => {
  const h = setup(t);
  h.write('a.md', '# One');
  await h.plans.list();
  h.fails = 'a.md';
  assert.equal(await h.plans.write(), false);
  h.fails = null;
  assert.equal(await h.plans.write(), true);
});

test('search rows that could not be written are written at the next look, and hold up no other', async (t) => {
  const h = setup(t);
  h.write('a.md', '# One');
  h.write('b.md', '# Two');
  h.fails = 'a.md';
  assert.equal((await h.list()).length, 2);
  assert.deepEqual([h.written, h.errors.length], [['b.md'], 1]);
  h.fails = null;
  await h.list();
  assert.deepEqual(h.written, ['a.md']);
});
