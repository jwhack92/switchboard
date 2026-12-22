'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createSharedRead } = require('../shared-read');

const turn = () => new Promise(setImmediate);

/** A read that answers when it is told to. */
function slowRead() {
  const started = [];
  const read = createSharedRead((key) => new Promise((resolve, reject) => { started.push({ key, resolve, reject }); }));
  return { started, read };
}

test('shared read: asked a hundred times while it reads, it reads twice', async () => {
  const { started, read } = slowRead();
  const first = read('p1');
  const others = Array.from({ length: 100 }, () => read('p1'));
  assert.equal(started.length, 1);
  started[0].resolve('old');
  assert.equal(await first, 'old');
  await turn();
  assert.equal(started.length, 2, 'one more for all of them');
  started[1].resolve('new');
  assert.deepEqual(new Set(await Promise.all(others)), new Set(['new']), 'read after they asked');
  await turn();
  read('p1');
  assert.equal(started.length, 3, 'later it is read again');
});

test('shared read: who asks while the second one runs gets a third', async () => {
  const { started, read } = slowRead();
  read('p1');
  read('p1');
  started[0].resolve();
  await turn();
  const late = read('p1');
  started[1].resolve('too old');
  await turn();
  assert.equal(started.length, 3);
  started[2].resolve('fresh');
  assert.equal(await late, 'fresh');
});

test('shared read: another project does not wait', () => {
  const { started, read } = slowRead();
  read('p1');
  read('p2');
  assert.deepEqual(started.map((s) => s.key), ['p1', 'p2']);
});

test('shared read: a failure is told to those who asked for it, and the next one is read', async () => {
  const { started, read } = slowRead();
  const first = read('p1');
  const second = read('p1');
  started[0].reject(new Error('no git'));
  await assert.rejects(first, /no git/);
  await turn();
  started[1].resolve('there');
  assert.equal(await second, 'there');
  const thrown = createSharedRead(() => { throw new Error('at once'); });
  await assert.rejects(thrown('p1'), /at once/);
  await assert.rejects(thrown('p1'), /at once/);
});

test('shared read: the Git tab of a project is read through it', () => {
  const projects = fs.readFileSync(path.join(__dirname, '..', 'projects.js'), 'utf8');
  assert.match(projects, /const projectGitInfo = require\('\.\/shared-read'\)\.createSharedRead\(/);
});
