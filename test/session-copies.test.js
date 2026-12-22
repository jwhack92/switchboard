'use strict';
// The files behind "Keep a copy" (session-copies.js), on a real disk.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { createSessionCopies } = require('../session-copies');

const ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function disk(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-copies-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const projectsDir = path.join(root, 'projects'), copiesDir = path.join(root, 'copies');
  const copies = createSessionCopies({ projectsDir, copiesDir });
  const inProject = (...rel) => path.join(projectsDir, '-w', ...rel), inCopy = (...rel) => path.join(copiesDir, ID, ...rel);
  const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
  write(inProject(`${ID}.jsonl`), 'one\n');
  write(inProject(ID, 'subagents', 'agent-1.jsonl'), 'agent\n');
  return {
    root, copiesDir, inProject, inCopy, write, read: (file) => fs.readFileSync(file, 'utf8'),
    do: async (job, limits) => { const said = []; await copies.run([{ id: ID, folder: '-w', ...job }], limits, (answer) => said.push(answer)); return said[0]; },
    lose() { fs.rmSync(inProject(`${ID}.jsonl`)); fs.rmSync(inProject(ID), { recursive: true }); },
  };
}

test('a transcript is copied with its folder, and once for a change', async (t) => {
  const d = disk(t);
  const first = await d.do({ does: 'copy', stamp: null });
  assert.deepEqual([first.state, first.bytes], ['copied', 10]);
  assert.deepEqual([d.read(d.inCopy(`${ID}.jsonl`)), d.read(d.inCopy(ID, 'subagents', 'agent-1.jsonl'))], ['one\n', 'agent\n']);
  assert.equal((await d.do({ does: 'copy', stamp: first.stamp })).state, 'same');
  d.write(d.inProject(ID, 'subagents', 'agent-2.jsonl'), 'more\n');
  const second = await d.do({ does: 'copy', stamp: first.stamp, bytes: 10 });
  assert.deepEqual([second.state, second.bytes], ['copied', 15]);
  assert.deepEqual(fs.readdirSync(d.copiesDir), [ID], 'nothing is left beside it');
});

test('a copy that is gone is made again, whatever its stamp says', async (t) => {
  const d = disk(t);
  const { stamp } = await d.do({ does: 'copy', stamp: null });
  fs.rmSync(d.inCopy(), { recursive: true });
  assert.equal((await d.do({ does: 'copy', stamp })).state, 'copied');
});

test('no copy past the limit; the old one stays, and its own size counts as free', async (t) => {
  const d = disk(t);
  const { stamp } = await d.do({ does: 'copy', stamp: null }, { usedBytes: 0, limitBytes: 10 });
  d.write(d.inProject(`${ID}.jsonl`), 'one\ntwo\n');
  assert.equal((await d.do({ does: 'copy', stamp, bytes: 10 }, { usedBytes: 10, limitBytes: 13 })).state, 'full');
  assert.equal(d.read(d.inCopy(`${ID}.jsonl`)), 'one\n');
  assert.equal((await d.do({ does: 'copy', stamp, bytes: 10 }, { usedBytes: 10, limitBytes: 14 })).state, 'copied');
});

test('a transcript that is gone or empty never takes the place of its copy, and its copy is not dropped', async (t) => {
  const d = disk(t);
  await d.do({ does: 'copy', stamp: null });
  d.write(d.inProject(`${ID}.jsonl`), '');
  assert.equal((await d.do({ does: 'copy', stamp: null })).state, 'gone');
  d.lose();
  assert.equal((await d.do({ does: 'copy', stamp: null })).state, 'gone');
  assert.equal((await d.do({ does: 'drop' })).state, 'needed');
  assert.equal(d.read(d.inCopy(`${ID}.jsonl`)), 'one\n');
  assert.equal((await d.do({ does: 'drop', sure: true })).state, 'dropped');
  assert.equal(fs.existsSync(d.inCopy()), false);
});

test('put back: everything is where it was, with the time of now, and the copy stays', async (t) => {
  const d = disk(t);
  const old = new Date(Date.now() - 40 * 86400000);
  fs.utimesSync(d.inProject(`${ID}.jsonl`), old, old);
  await d.do({ does: 'copy', stamp: null });
  d.lose();
  fs.rmSync(d.inProject(), { recursive: true }); // the whole folder of the project
  assert.equal((await d.do({ does: 'putBack' })).state, 'back');
  assert.deepEqual([d.read(d.inProject(`${ID}.jsonl`)), d.read(d.inProject(ID, 'subagents', 'agent-1.jsonl'))], ['one\n', 'agent\n']);
  assert.ok(Date.now() - fs.statSync(d.inProject(`${ID}.jsonl`)).mtimeMs < 60000, 'by its old time Claude Code would delete it at once');
  assert.deepEqual(fs.readdirSync(d.inProject()).sort(), [ID, `${ID}.jsonl`]);
  assert.ok(fs.existsSync(d.inCopy(`${ID}.jsonl`)));
});

test('put back never writes over a file', async (t) => {
  const d = disk(t);
  await d.do({ does: 'copy', stamp: null });
  d.write(d.inProject(`${ID}.jsonl`), 'another\n');
  assert.equal((await d.do({ does: 'putBack' })).state, 'there');
  assert.equal(d.read(d.inProject(`${ID}.jsonl`)), 'another\n');
  fs.rmSync(d.inProject(`${ID}.jsonl`));
  d.write(d.inProject(ID, 'subagents', 'agent-1.jsonl'), 'newer\n');
  assert.equal((await d.do({ does: 'putBack' })).state, 'back');
  assert.equal(d.read(d.inProject(ID, 'subagents', 'agent-1.jsonl')), 'newer\n');
});

test('links are not followed', { skip: process.platform === 'win32' }, async (t) => {
  const d = disk(t);
  d.write(path.join(d.root, 'secret', 'key'), 'secret');
  fs.symlinkSync(path.join(d.root, 'secret'), d.inProject(ID, 'folder'));
  fs.symlinkSync(path.join(d.root, 'secret', 'key'), d.inProject(ID, 'file'));
  assert.equal((await d.do({ does: 'copy', stamp: null })).bytes, 10);
  assert.deepEqual(fs.readdirSync(d.inCopy(ID)), ['subagents']);
});

test('a run that was cut off: a copy that had to move comes back, half ones go', async (t) => {
  const d = disk(t);
  await d.do({ does: 'copy', stamp: null });
  fs.renameSync(d.inCopy(), path.join(d.copiesDir, `.${ID}.old`));
  d.write(path.join(d.copiesDir, `.${ID}.part`, 'x'), 'half');
  d.lose();
  assert.equal((await d.do({ does: 'copy', stamp: null })).state, 'gone');
  assert.deepEqual(fs.readdirSync(d.copiesDir), [ID]);
});

test('names that lead elsewhere are refused', async (t) => {
  const d = disk(t);
  for (const wrong of [{ id: '../x' }, { id: '' }, { folder: '..' }, { folder: 'a/b' }, { folder: 'a\\b' }, { folder: 'C:' }]) {
    for (const does of ['copy', 'putBack', 'drop']) assert.equal((await d.do({ does, ...wrong })).state, 'failed', JSON.stringify([does, wrong]));
  }
  assert.equal((await d.do({ does: 'drop', id: '..', sure: true })).state, 'failed');
});

const line = (uuid, text = '') => `${JSON.stringify({ type: 'user', message: text, uuid })}\n`;

test('another conversation under the same id does not take the place of the copy, and does not let it be dropped', async (t) => {
  const d = disk(t);
  const earlier = line('a1') + line('a2');
  d.write(d.inProject(`${ID}.jsonl`), earlier);
  const { stamp, bytes } = await d.do({ does: 'copy', stamp: null });
  // The clean-up took it from a session that still runs, which goes on in a new file, longer than the old one.
  d.write(d.inProject(`${ID}.jsonl`), line('b1', 'x'.repeat(500)));
  assert.equal((await d.do({ does: 'copy', stamp, bytes })).state, 'other');
  assert.equal((await d.do({ does: 'drop' })).state, 'needed');
  assert.equal(d.read(d.inCopy(`${ID}.jsonl`)), earlier);
});

test('a transcript that was cut off does not take the place of a whole copy; one that took its last message back does', async (t) => {
  const d = disk(t);
  const whole = line('a1') + line('a2') + line('a3');
  d.write(d.inProject(`${ID}.jsonl`), whole);
  const { stamp, bytes } = await d.do({ does: 'copy', stamp: null });
  d.write(d.inProject(`${ID}.jsonl`), whole.slice(0, 60));
  assert.equal((await d.do({ does: 'copy', stamp, bytes })).state, 'other');
  assert.equal((await d.do({ does: 'drop' })).state, 'needed');
  assert.equal(d.read(d.inCopy(`${ID}.jsonl`)), whole);
  d.write(d.inProject(`${ID}.jsonl`), line('a1') + line('a2') + line('a4').trimEnd().replace('user', 'usr'));
  assert.equal((await d.do({ does: 'copy', stamp, bytes })).state, 'copied');
});

test('an empty transcript is no reason to drop the copy', async (t) => {
  const d = disk(t);
  await d.do({ does: 'copy', stamp: null });
  d.write(d.inProject(`${ID}.jsonl`), '');
  assert.equal((await d.do({ does: 'drop' })).state, 'needed');
  assert.equal(d.read(d.inCopy(`${ID}.jsonl`)), 'one\n');
});

test('what Claude Code has cleaned out of the folder of a session stays in its next copy, and counts', async (t) => {
  const d = disk(t);
  const { stamp, bytes } = await d.do({ does: 'copy', stamp: null });
  fs.rmSync(d.inProject(ID), { recursive: true });
  d.write(d.inProject(`${ID}.jsonl`), 'one\ntwo\n');
  assert.equal((await d.do({ does: 'copy', stamp, bytes }, { usedBytes: 10, limitBytes: 13 })).state, 'full');
  const next = await d.do({ does: 'copy', stamp, bytes });
  assert.deepEqual([next.state, next.bytes], ['copied', 14]);
  assert.equal(d.read(d.inCopy(ID, 'subagents', 'agent-1.jsonl')), 'agent\n');
});

test('a copy that lost a file is made again', async (t) => {
  const d = disk(t);
  const { stamp, bytes } = await d.do({ does: 'copy', stamp: null });
  fs.rmSync(d.inCopy(ID), { recursive: true });
  assert.equal((await d.do({ does: 'copy', stamp, bytes })).state, 'copied');
  assert.equal(d.read(d.inCopy(ID, 'subagents', 'agent-1.jsonl')), 'agent\n');
});

test('the bytes are those of the copy, also when the transcript grew while it was made', async (t) => {
  const d = disk(t);
  const { copyFile } = fsp;
  t.mock.method(fsp, 'copyFile', (from, ...rest) => { if (from === d.inProject(`${ID}.jsonl`)) fs.appendFileSync(from, 'more\n'); return copyFile(from, ...rest); });
  const { bytes } = await d.do({ does: 'copy', stamp: null });
  assert.equal(bytes, 15);
});

test('the transcript is on the disk before the old copy goes', async (t) => {
  const d = disk(t);
  const did = [], { open, rename } = fsp;
  t.mock.method(fsp, 'open', async (file, ...rest) => {
    const handle = await open(file, ...rest), { sync } = handle;
    handle.sync = () => { did.push('sync'); return sync.call(handle); };
    return handle;
  });
  t.mock.method(fsp, 'rename', (...args) => { did.push('rename'); return rename(...args); });
  await d.do({ does: 'copy', stamp: null });
  assert.deepEqual(did, ['sync', 'rename']);
});

test('a drop that is cut off leaves nothing that passes for a copy', async (t) => {
  const d = disk(t);
  await d.do({ does: 'copy', stamp: null });
  const { rm } = fsp;
  t.mock.method(fsp, 'rm', async (file, ...rest) => { // killed halfway: the first file is gone
    if (!fs.existsSync(path.join(file, ID))) return rm(file, ...rest);
    fs.rmSync(path.join(file, ID), { recursive: true });
    throw new Error('killed');
  });
  await d.do({ does: 'drop' });
  assert.equal(fs.existsSync(d.inCopy()), false);
});

test('a leftover that cannot be cleared away does not stop the copies', async (t) => {
  const d = disk(t);
  d.write(path.join(d.copiesDir, '.other.part', 'x'), 'held by another program');
  const { rm } = fsp;
  t.mock.method(fsp, 'rm', (file, ...rest) => (file.endsWith('.other.part') ? Promise.reject(Object.assign(new Error('EBUSY'), { code: 'EBUSY' })) : rm(file, ...rest)));
  assert.equal((await d.do({ does: 'copy', stamp: null })).state, 'copied');
});

test('put back on a disk without hard links: never half a file under the name, and nothing is written over', async (t) => {
  const d = disk(t);
  await d.do({ does: 'copy', stamp: null });
  d.lose();
  t.mock.method(fsp, 'link', () => Promise.reject(Object.assign(new Error('EPERM'), { code: 'EPERM' })));
  const { copyFile } = fsp, straight = [];
  t.mock.method(fsp, 'copyFile', (from, to, ...rest) => { if (to === d.inProject(`${ID}.jsonl`)) straight.push(to); return copyFile(from, to, ...rest); });
  assert.equal((await d.do({ does: 'putBack' })).state, 'back');
  assert.deepEqual([straight, d.read(d.inProject(`${ID}.jsonl`))], [[], 'one\n']);
  assert.deepEqual(fs.readdirSync(d.inProject()).sort(), [ID, `${ID}.jsonl`]);
});

test('what a cut put-back left in the folder of Claude Code goes with the next one', async (t) => {
  const d = disk(t);
  await d.do({ does: 'copy', stamp: null });
  d.lose();
  const { utimes } = fsp;
  let left = null;
  const cut = t.mock.method(fsp, 'utimes', (file, ...rest) => { if (path.dirname(file) === d.inProject()) left = file; return utimes(file, ...rest); });
  await d.do({ does: 'putBack' });
  cut.mock.restore();
  fs.rmSync(d.inProject(`${ID}.jsonl`));
  d.write(left, 'half');
  assert.equal((await d.do({ does: 'putBack' })).state, 'back');
  assert.deepEqual(fs.readdirSync(d.inProject()).sort(), [ID, `${ID}.jsonl`]);
});
